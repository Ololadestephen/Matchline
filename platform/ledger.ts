import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Address, Contract, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { invoice, sac } from '../invoices.mjs';
import { merchantTransfer, type Checked } from '../reconciliation/domain.ts';
import { confirmedTransfers, ledgerHash, testnetHead, type Read } from '../reconciliation/sync.ts';
import { rpc } from '../rpc.mjs';
import { Platform, Problem, draftVersion, requireValue, type Input, type Merchant } from './store.ts';

// Optimized output of `stellar contract build --locked --package matchline-settlement`.
export const settlementHash = '4ee973cbaabc8f7df9ae5e9261cd2e730ebf5a1363fea2019c8b95b3ed27bba5';

async function verifyInstance(read: Read, workspace: string, receiver: string, owner: string, tip: number) {
  const key = new Contract(receiver).getFootprint().toXdr('base64');
  const response = await read('getLedgerEntries', { keys: [key] }) as {
    latestLedger: number; entries: { xdr: string; key: string }[];
  };
  assert.ok(response.latestLedger >= tip && response.entries.length === 1);
  const entry = response.entries[0];
  assert.equal(entry.key, key);
  const data = xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
  assert.ok(data.type === 'contractData' && data.contractData.key.type === 'scvLedgerKeyContractInstance');
  assert.equal(Address.fromScAddress(data.contractData.contract).toString(), receiver);
  const val = data.contractData.val;
  assert.ok(val.type === 'scvContractInstance');
  const { executable, storage } = val.instance;
  assert.ok(executable.type === 'contractExecutableWasm' && storage);
  assert.equal(Buffer.from(executable.wasmHash.value).toString('hex'), settlementHash);
  const bindings = new Map(storage.map(({ key, val }) => [scValToNative(key), scValToNative(val)]));
  assert.equal(bindings.get('owner'), owner);
  assert.equal(bindings.get('asset'), sac);
  assert.equal(Buffer.from(bindings.get('workspace')).toString('hex'), workspace);
}

export class Ledger {
  readonly store: Platform;
  readonly read: Read;
  private pending = new Map<string, Promise<void>>();
  private checkoutChecks = new Map<string, number>();

  constructor(store: Platform, read: Read = rpc) {
    this.store = store;
    this.read = read;
  }

  async connect(id: string, input: Input) {
    const { receiver, owner } = input;
    requireValue(typeof receiver === 'string' && StrKey.isValidContract(receiver) &&
      typeof owner === 'string' && StrKey.isValidEd25519PublicKey(owner), 'Enter a valid contract and payout account.');
    requireValue(!this.store.merchant(id).receiver, 'Settlement is already configured.', 409);
    let tip: number, hash: string;
    try {
      tip = (await testnetHead(this.read)).latestLedger;
      hash = await ledgerHash(this.read, tip);
      await verifyInstance(this.read, id, receiver, owner, tip);
      assert.equal(await ledgerHash(this.read, tip), hash);
    } catch {
      throw new Problem(422, 'Could not verify the receiver on testnet. Check the build, workspace, owner and network.');
    }
    const saved = this.store.db.prepare(`UPDATE OR IGNORE merchants SET receiver=?,owner=?,ledger=?,hash=?,
      checked=?,revision=revision+1 WHERE id=? AND receiver IS NULL`)
      .run(receiver, owner, tip, hash, new Date().toISOString(), id);
    requireValue(saved.changes, 'Receiver already linked.', 409);
  }

  async issue(id: string, key: string, version: unknown) {
    const draft = this.store.bills(id).find(b => b.key === key && !b.issued);
    requireValue(draft, 'Draft not found.', 404);
    requireValue(draftVersion(draft) === version, 'Draft changed. Reload and review it again.', 409);
    requireValue(this.store.merchant(id).receiver, 'Connect settlement before issuing an invoice.', 409);
    await this.refresh(id);
    return this.store.atomic(() => {
      const merchant = this.store.merchant(id);
      requireValue(merchant.receiver && merchant.ledger && !merchant.stale, 'Refresh testnet before issuing.', 503);
      const current = this.store.bills(id).find(b => b.key === key);
      requireValue(current && draftVersion(current) === version, 'Draft changed. Reload and review it again.', 409);
      const route = invoice(merchant.receiver);
      const token = randomBytes(24).toString('hex');
      this.store.db.prepare(`UPDATE bills SET id=?,destination=?,afterLedger=?,issued=?,token=?
        WHERE merchant=? AND key=? AND issued IS NULL`)
        .run(route.id, route.destination, merchant.ledger, new Date().toISOString(), token, id, key);
      this.store.db.prepare('UPDATE merchants SET revision=revision+1 WHERE id=?').run(id);
      return { token };
    });
  }

  refresh(id: string): Promise<void> {
    const active = this.pending.get(id);
    if (active) return active;
    const work = this.scan(this.store.merchant(id)).finally(() => this.pending.delete(id));
    this.pending.set(id, work);
    return work;
  }

  async refreshCheckout(token: string) {
    const bill = this.store.db.prepare('SELECT merchant FROM bills WHERE token=? AND issued IS NOT NULL').get(token);
    requireValue(bill, 'Invoice not found.', 404);
    const id = String(bill.merchant);
    // Public requests share one rate limit per receiver, regardless of invoice count.
    if (this.pending.has(id)) return this.pending.get(id);
    if (Date.now() - (this.checkoutChecks.get(id) ?? 0) < 3000) return;
    this.checkoutChecks.set(id, Date.now());
    await this.refresh(id);
  }

  private async scan(merchant: Merchant) {
    const { receiver, owner, ledger, hash, id, revision } = merchant;
    if (!receiver || !owner || !ledger || !hash) return;
    try {
      const { latestLedger: tip, oldestLedger } = await testnetHead(this.read);
      assert.ok(tip >= ledger && ledger >= oldestLedger, 'Reset or history gap');
      assert.equal(await ledgerHash(this.read, ledger), hash);
      const anchor = await ledgerHash(this.read, tip);
      await verifyInstance(this.read, id, receiver, owner, tip);
      const transfers = await confirmedTransfers(this.read, receiver, ledger + 1, tip, owner);
      assert.equal(await ledgerHash(this.read, tip), anchor);
      this.store.atomic(() => {
        const updated = this.store.db.prepare(`UPDATE merchants SET ledger=?,hash=?,checked=?,stale=0,
          revision=revision+1 WHERE id=? AND revision=?`).run(tip, anchor, new Date().toISOString(), id, revision);
        assert.equal(updated.changes, 1, 'Concurrent scan');
        this.allocate(id, receiver, owner, transfers);
      });
    } catch {
      this.store.db.prepare('UPDATE merchants SET stale=1 WHERE id=? AND revision=?').run(id, revision);
      throw new Problem(503, 'Cannot confirm testnet history. Last verified totals are preserved.');
    }
  }

  private allocate(merchant: string, receiver: string, owner: string, transfers: Checked[]) {
    if (!transfers.length) return;
    const issued = this.store.bills(merchant).flatMap(bill =>
      bill.id && bill.afterLedger ? [{ ...bill, id: bill.id, afterLedger: bill.afterLedger }] : []);
    const db = this.store.db;
    const add = db.prepare(`INSERT INTO transfers(eventId,merchant,bill,amount,reason,raw,ledger,txHash,time,payer)
      VALUES(?,?,?,?,?,?,?,?,?,?)`);
    const update = db.prepare('UPDATE bills SET receivedStroops=? WHERE merchant=? AND key=?');
    for (const checked of transfers) {
      const { event } = checked;
      const result = merchantTransfer(receiver, owner, issued, checked);
      const raw = JSON.stringify(event);
      const prior = db.prepare('SELECT raw,merchant FROM transfers WHERE eventId=?').get(event.id);
      if (prior) {
        assert.equal(prior.merchant, merchant);
        assert.deepEqual(JSON.parse(String(prior.raw)), event);
        continue;
      }
      const fields = [raw, event.ledger, event.txHash, event.ledgerClosedAt];
      if (typeof result === 'string') {
        add.run(event.id, merchant, null, null, result, ...fields, null);
        continue;
      }
      if (result.kind === 'payout') {
        add.run(event.id, merchant, null, result.amount.toString(), null, ...fields, result.from);
        continue;
      }
      const bill = issued.find(row => row.id === result.id);
      assert.ok(bill);
      add.run(event.id, merchant, bill.key, result.amount.toString(), null, ...fields, result.from);
      bill.receivedStroops = (BigInt(bill.receivedStroops) + result.amount).toString();
      update.run(bill.receivedStroops, merchant, bill.key);
    }
  }
}
