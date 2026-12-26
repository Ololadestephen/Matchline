import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Address, Asset, Contract, Keypair, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { invoice } from '../invoices.mjs';
import { depositEvidence, merchantTransfer, type Checked } from '../reconciliation/domain.ts';
import { confirmedTransfers, ledgerHash, testnetHead, type Read } from '../reconciliation/sync.ts';
import { rpc } from '../rpc.mjs';
import { assets } from './public/assets.js';
import { Platform, Problem, assetCode, draftVersion, requireValue, type AssetCode, type Input, type Merchant } from './store.ts';

// Optimized output of `stellar contract build --locked --package matchline-settlement`.
export const settlementHash = '4ee973cbaabc8f7df9ae5e9261cd2e730ebf5a1363fea2019c8b95b3ed27bba5';

const receiverTable = (asset: AssetCode) => asset === 'USDC' ? 'usdc_receivers' : 'merchants';

async function ledgerEntry(read: Read, key: string, tip: number) {
  const response = await read('getLedgerEntries', { keys: [key] }) as {
    latestLedger: number; entries: { xdr: string; key: string }[];
  };
  assert.ok(Number.isSafeInteger(response.latestLedger) && response.latestLedger >= tip && response.entries.length === 1);
  const entry = response.entries[0];
  assert.equal(entry.key, key);
  return xdr.LedgerEntryData.fromXdr(entry.xdr, 'base64');
}

async function verifyTrustline(read: Read, owner: string, tip: number, required = 1n) {
  const key = xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({
    accountId: Keypair.fromPublicKey(owner).xdrPublicKey(),
    asset: new Asset('USDC', assets.USDC.issuer).toTrustLineXdrObject(),
  })).toXdr('base64');
  try {
    const data = await ledgerEntry(read, key, tip);
    assert.ok(data.type === 'trustline');
    const line = data.trustLine;
    assert.equal(xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine(line)).toXdr('base64'), key);
    assert.ok(line.flags & xdr.TrustLineFlags.authorizedFlag.value);
    const buying = line.ext.type === 'v1' ? line.ext.v1.liabilities.buying : 0n;
    assert.ok(line.balance >= 0n && buying >= 0n && line.limit - line.balance - buying >= required);
  } catch {
    throw new Problem(422, 'Could not verify an authorized testnet USDC trustline with enough room on the payout account.');
  }
}

async function verifyInstance(read: Read, workspace: string, receiver: string, owner: string, tip: number, asset: AssetCode) {
  const data = await ledgerEntry(read, new Contract(receiver).getFootprint().toXdr('base64'), tip);
  assert.ok(data.type === 'contractData' && data.contractData.key.type === 'scvLedgerKeyContractInstance');
  assert.equal(Address.fromScAddress(data.contractData.contract).toString(), receiver);
  const val = data.contractData.val;
  assert.ok(val.type === 'scvContractInstance');
  const { executable, storage } = val.instance;
  assert.ok(executable.type === 'contractExecutableWasm' && storage);
  assert.equal(Buffer.from(executable.wasmHash.value).toString('hex'), settlementHash);
  const bindings = new Map(storage.map(({ key, val }) => [scValToNative(key), scValToNative(val)]));
  assert.equal(bindings.get('owner'), owner);
  assert.equal(bindings.get('asset'), assets[asset].contract);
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
    const asset = assetCode(input.asset);
    requireValue(typeof receiver === 'string' && StrKey.isValidContract(receiver) &&
      typeof owner === 'string' && StrKey.isValidEd25519PublicKey(owner), 'Enter a valid contract and payout account.');
    requireValue(!this.store.merchant(id, asset).receiver, 'Settlement is already configured.', 409);
    let tip: number, hash: string;
    try {
      tip = (await testnetHead(this.read)).latestLedger;
      hash = await ledgerHash(this.read, tip);
      await verifyInstance(this.read, id, receiver, owner, tip, asset);
      if (asset === 'USDC') await verifyTrustline(this.read, owner, tip);
      assert.equal(await ledgerHash(this.read, tip), hash);
    } catch (error) {
      if (error instanceof Problem) throw error;
      throw new Problem(422, 'Could not verify the receiver on testnet. Check the build, workspace, asset, owner and network.');
    }
    const other = receiverTable(asset === 'XLM' ? 'USDC' : 'XLM');
    const saved = this.store.db.prepare(`UPDATE OR IGNORE ${receiverTable(asset)} SET receiver=?,owner=?,ledger=?,hash=?,
      checked=?,revision=revision+1 WHERE id=? AND receiver IS NULL AND NOT EXISTS (SELECT 1 FROM ${other} WHERE receiver=?)`)
      .run(receiver, owner, tip, hash, new Date().toISOString(), id, receiver);
    requireValue(saved.changes, 'Receiver already linked.', 409);
  }

  async issue(id: string, key: string, version: unknown) {
    const draft = this.store.bills(id).find(b => b.key === key && !b.issued);
    requireValue(draft, 'Draft not found.', 404);
    requireValue(draftVersion(draft) === version, 'Draft changed. Reload and review it again.', 409);
    const { asset } = draft;
    requireValue(this.store.merchant(id, asset).receiver, 'Connect settlement before issuing an invoice.', 409);
    await this.refresh(id, asset);
    const verified = this.store.merchant(id, asset);
    if (asset === 'USDC') {
      requireValue(verified.owner && verified.ledger && !verified.stale, 'Refresh testnet before issuing.', 503);
      await verifyTrustline(this.read, verified.owner, verified.ledger, BigInt(draft.dueStroops));
    }
    return this.store.atomic(() => {
      const merchant = this.store.merchant(id, asset);
      requireValue(merchant.receiver && merchant.ledger && !merchant.stale && merchant.revision === verified.revision,
        'Refresh testnet before issuing.', 503);
      const current = this.store.bills(id).find(b => b.key === key);
      requireValue(current && !current.issued && current.asset === asset && draftVersion(current) === version,
        'Draft changed. Reload and review it again.', 409);
      const route = invoice(merchant.receiver);
      const token = randomBytes(24).toString('hex');
      this.store.db.prepare(`UPDATE bills SET id=?,destination=?,afterLedger=?,issued=?,token=?
        WHERE merchant=? AND key=? AND issued IS NULL`)
        .run(route.id, route.destination, merchant.ledger, new Date().toISOString(), token, id, key);
      this.store.db.prepare(`UPDATE ${receiverTable(asset)} SET revision=revision+1 WHERE id=?`).run(id);
      return { token };
    });
  }

  refresh(id: string, asset: AssetCode = 'XLM'): Promise<void> {
    const scope = `${id}:${asset}`;
    const active = this.pending.get(scope);
    if (active) return active;
    const work = this.scan(this.store.merchant(id, asset)).finally(() => this.pending.delete(scope));
    this.pending.set(scope, work);
    return work;
  }

  async refreshCheckout(token: string) {
    const bill = this.store.db.prepare('SELECT merchant,asset FROM bills WHERE token=? AND issued IS NOT NULL').get(token);
    requireValue(bill, 'Invoice not found.', 404);
    const id = String(bill.merchant);
    const asset = assetCode(bill.asset);
    const scope = `${id}:${asset}`;
    // Public requests share one rate limit per receiver, regardless of invoice count.
    if (this.pending.has(scope)) return this.pending.get(scope);
    if (Date.now() - (this.checkoutChecks.get(scope) ?? 0) < 3000) return;
    this.checkoutChecks.set(scope, Date.now());
    await this.refresh(id, asset);
  }

  private async scan(merchant: Merchant) {
    const { receiver, owner, ledger, hash, id, revision, asset } = merchant;
    if (!receiver || !owner || !ledger || !hash) return;
    const table = receiverTable(asset);
    try {
      const { latestLedger: tip, oldestLedger } = await testnetHead(this.read);
      assert.ok(tip >= ledger && ledger >= oldestLedger, 'Reset or history gap');
      assert.equal(await ledgerHash(this.read, ledger), hash);
      const anchor = await ledgerHash(this.read, tip);
      await verifyInstance(this.read, id, receiver, owner, tip, asset);
      const transfers = await confirmedTransfers(this.read, receiver, ledger + 1, tip, owner, asset);
      assert.equal(await ledgerHash(this.read, tip), anchor);
      this.store.atomic(() => {
        const updated = this.store.db.prepare(`UPDATE ${table} SET ledger=?,hash=?,checked=?,stale=0,
          revision=revision+1 WHERE id=? AND revision=?`).run(tip, anchor, new Date().toISOString(), id, revision);
        assert.equal(updated.changes, 1, 'Concurrent scan');
        this.allocate(id, receiver, owner, transfers, asset);
      });
    } catch {
      this.store.db.prepare(`UPDATE ${table} SET stale=1 WHERE id=? AND revision=?`).run(id, revision);
      throw new Problem(503, 'Cannot confirm testnet history. Last verified totals are preserved.');
    }
  }

  private allocate(merchant: string, receiver: string, owner: string, transfers: Checked[], asset: AssetCode) {
    if (!transfers.length) return;
    const issued = this.store.bills(merchant).flatMap(bill =>
      bill.asset === asset && bill.issued && bill.id && bill.afterLedger
        ? [{ ...bill, id: bill.id, afterLedger: bill.afterLedger }] : []);
    const db = this.store.db;
    const add = db.prepare(`INSERT INTO transfers(eventId,merchant,bill,amount,reason,raw,ledger,txHash,time,asset,confirmation,payer)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
    const update = db.prepare('UPDATE bills SET receivedStroops=? WHERE merchant=? AND key=? AND asset=?');
    for (const checked of transfers) {
      const { event } = checked;
      const result = merchantTransfer(receiver, owner, issued, checked, asset);
      const raw = JSON.stringify(event);
      const prior = db.prepare('SELECT raw,merchant,asset,confirmation FROM transfers WHERE eventId=?').get(event.id);
      if (prior) {
        assert.equal(prior.merchant, merchant);
        assert.equal(prior.asset, asset);
        assert.deepEqual(JSON.parse(String(prior.raw)), event);
        if (prior.confirmation) assert.deepEqual(JSON.parse(String(prior.confirmation)), checked.tx);
        continue;
      }
      const fields = [raw, event.ledger, event.txHash, event.ledgerClosedAt, asset, JSON.stringify(checked.tx)];
      if (typeof result === 'string') {
        // Exceptions belong to the receiver's asset feed, never a different invoice or payout.
        const evidence = depositEvidence(receiver, checked);
        add.run(event.id, merchant, null, evidence?.amount ?? null, result, ...fields, evidence?.payer ?? null);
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
      assert.equal(update.run(bill.receivedStroops, merchant, bill.key, asset).changes, 1);
    }
  }
}
