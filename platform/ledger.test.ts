import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Address, Contract, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { sac } from '../invoices.mjs';
import type { Transfer } from '../reconciliation/domain.ts';
import type { Read } from '../reconciliation/sync.ts';
import { Ledger, settlementHash } from './ledger.ts';
import { Platform } from './store.ts';

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const account = (n: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

function instance(receiver: string, owner: string, workspace: string, wasm = settlementHash) {
  const key = new Contract(receiver).getFootprint();
  const storage = nativeToScVal({
    asset: new Address(sac), owner: new Address(owner), workspace: Buffer.from(workspace, 'hex'),
  }, { type: { asset: ['symbol', undefined], workspace: ['symbol', undefined], owner: ['symbol', undefined] } });
  assert.ok(storage.type === 'scvMap' && key.type === 'contractData');
  const executable = xdr.ContractExecutable.contractExecutableWasm(new xdr.Hash(Buffer.from(wasm, 'hex')));
  const val = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: storage.map }));
  const entry = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
    ...key.contractData, ext: xdr.ExtensionPoint.v0(), val,
  }));
  return { xdr: entry.toXdr('base64'), key: key.toXdr('base64') };
}

test('offline: verify receiver bindings and allocate independent payments only to issued tenant invoices', async t => {
  const store = new Platform(':memory:');
  t.after(() => store.db.close());
  const receiver = contract(1), owner = account(2);
  const signup = async (login: string) => store.identify(await store.authenticate({
    login, name: login, password: randomUUID(),
  }, true));
  const first = await signup('first');
  const other = await signup('other');
  let code = hash('different build');
  let latestLedger = 100, oldestLedger = 90;
  let status = 'SUCCESS';
  let events: Transfer[] = [];
  const read: Read = async (method, params = {}) => {
    switch (method) {
      case 'getNetwork': return { passphrase: Networks.TESTNET, protocolVersion: 30 };
      case 'getHealth': return { status: 'healthy', latestLedger, oldestLedger };
      case 'getLedgers': return { ledgers: [{ sequence: params.startLedger, hash: hash(String(params.startLedger)) }] };
      case 'getLedgerEntries': return { latestLedger, entries: [instance(receiver, owner, first, code)] };
      case 'getEvents': return {
        events, latestLedger, oldestLedger,
        cursor: `${((BigInt(latestLedger + 1) << 32n) - 1n).toString().padStart(19, '0')}-4294967295`,
      };
      case 'getTransaction': return { status, txHash: params.hash, ledger: latestLedger };
      default: throw Error(method);
    }
  };
  const ledger = new Ledger(store, read);
  const client = store.saveClient(first, { name: 'Test client', email: 'private@example.test' });
  const draft = { client: client.id, dueDate: '2028-12-15', items: [{ description: 'Logo', price: '5', quantity: 1 }] };
  const a = store.saveDraft(first, draft), b = store.saveDraft(first, draft);
  const version = (key: string) => store.workspace(first).invoices.find(bill => bill.key === key)!.version;
  await assert.rejects(ledger.issue(first, b.key, version(b.key)), /Connect settlement/);
  await assert.rejects(ledger.connect(first, { receiver, owner }), /Could not verify/);
  code = settlementHash;
  await assert.rejects(ledger.connect(other, { receiver, owner }), /Could not verify/);
  await assert.rejects(ledger.connect(first, { receiver, owner: account(9) }), /Could not verify/);
  await ledger.connect(first, { receiver, owner });
  await assert.rejects(ledger.issue(other, b.key, version(b.key)), /Draft not found/);
  const original = version(b.key);
  store.saveDraft(first, { ...draft, note: 'Updated terms' }, b.key);
  await assert.rejects(ledger.issue(first, b.key, original), /Draft changed/);
  const linkA = await ledger.issue(first, a.key, version(a.key));
  const linkB = await ledger.issue(first, b.key, version(b.key));
  const id = store.checkout(linkB.token).invoice.id!;
  assert.throws(() => store.saveDraft(first, draft, b.key), /Draft not found/);
  assert.notEqual(store.checkout(linkA.token).invoice.destination, store.checkout(linkB.token).invoice.destination);
  function payment(payer: string, amount: bigint): Transfer {
    return {
      type: 'contract', contractId: sac, ledger: latestLedger, ledgerClosedAt: new Date().toISOString(),
      txHash: hash(`offline-${latestLedger}`),
      id: `${(BigInt(latestLedger) << 32n).toString().padStart(19, '0')}-0000000000`,
      topic: [nativeToScVal('transfer', { type: 'symbol' }), new Address(payer).toScVal(),
        new Address(receiver).toScVal(), nativeToScVal('native')].map(v => v.toXdr('base64')),
      value: nativeToScVal({ amount, to_muxed_id: BigInt(id) },
        { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } }).toXdr('base64'),
    };
  }
  latestLedger++;
  const event = payment(account(3), 30000000n);
  events = [event, event];
  status = 'PENDING';
  await assert.rejects(ledger.refresh(first), /Cannot confirm/);
  assert.equal(store.checkout(linkB.token).invoice.status, 'Awaiting');
  status = 'SUCCESS';
  await ledger.refresh(first);
  assert.equal(store.checkout(linkB.token).invoice.status, 'Partial');
  latestLedger++;
  events = [payment(account(4), 20000000n)];
  await assert.rejects(ledger.refreshCheckout('0'.repeat(48)), /Invoice not found/);
  await ledger.refreshCheckout(linkB.token);
  const view = store.checkout(linkB.token);
  assert.equal(view.invoice.status, 'Paid');
  assert.deepEqual(view.invoice.payments.map(e => e.payer), [account(3), account(4)]);
  assert.equal(store.checkout(linkA.token).invoice.status, 'Awaiting');
  for (const hidden of [client.email, client.id, first, linkA.token, b.key]) {
    assert.ok(!JSON.stringify(view).includes(hidden));
  }
  assert.deepEqual(store.workspace(other).invoices, []);
  const revision = store.merchant(first).revision;
  await ledger.refreshCheckout(linkA.token);
  assert.equal(store.merchant(first).revision, revision, 'checkout refresh limit applies across the same receiver');
  oldestLedger = latestLedger + 1;
  latestLedger += 10;
  await assert.rejects(ledger.refresh(first), /Cannot confirm/);
  assert.equal(store.checkout(linkB.token).merchant.stale, 1);
  assert.equal(store.checkout(linkB.token).invoice.status, 'Paid');
});

test('offline: two owners collect separately without reopening paid invoices, even after restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'matchline-payouts-'));
  const file = join(dir, 'test.sqlite');
  let store = new Platform(file);
  t.after(() => {
    store.db.close();
    rmSync(dir, { recursive: true });
  });
  const tenants = await Promise.all([1, 2].map(async n => {
    const login = `merchant-${n}`;
    const id = store.identify(await store.authenticate({ name: login, login, password: randomUUID() }, true));
    return { id, owner: account(n), receiver: contract(n), events: [] as Transfer[] };
  }));
  const [alice, bob] = tenants;
  let tip = 100;
  let status = 'SUCCESS';
  const address = (value: string) => new Address(value).toScVal().toXdr('base64');
  const read: Read = async (method, params = {}) => {
    switch (method) {
      case 'getNetwork': return { passphrase: Networks.TESTNET, protocolVersion: 30 };
      case 'getHealth': return { latestLedger: tip, oldestLedger: 1, status: 'healthy' };
      case 'getLedgers': return { ledgers: [{ sequence: params.startLedger, hash: hash(String(params.startLedger)) }] };
      case 'getLedgerEntries': return {
        latestLedger: tip,
        entries: tenants.map(m => instance(m.receiver, m.owner, m.id)).filter(e => e.key === (params.keys as string[])[0]),
      };
      case 'getTransaction': return { txHash: params.hash, ledger: tip, status };
      case 'getEvents': {
        const [{ topics }] = params.filters as { topics: string[][] }[];
        const tenant = tenants.find(m => address(m.receiver) === topics[0][2]);
        assert.ok(tenant);
        assert.deepEqual(topics[1], [topics[0][0], address(tenant.receiver), address(tenant.owner), '*']);
        return {
          latestLedger: tip, oldestLedger: 1, events: tenant.events,
          cursor: `${((BigInt(tip + 1) << 32n) - 1n).toString().padStart(19, '0')}-4294967295`,
        };
      }
      default: throw Error(method);
    }
  };
  let ledger = new Ledger(store, read);
  function event(from: string, to: string, value: xdr.ScVal, index = 0): Transfer {
    return {
      type: 'contract', contractId: sac, ledger: tip, ledgerClosedAt: new Date().toISOString(),
      txHash: hash(`offline-${tip}-${index}`),
      id: `${((BigInt(tip) << 32n) + BigInt(index)).toString().padStart(19, '0')}-0000000000`,
      topic: [nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64'), address(from), address(to),
        nativeToScVal('native').toXdr('base64')],
      value: value.toXdr('base64'),
    };
  }
  const issued = [];
  for (const tenant of tenants) {
    await ledger.connect(tenant.id, tenant);
    const draft = store.saveDraft(tenant.id, { client: '', name: 'Studio', dueDate: '2028-12-15',
      items: [{ description: 'Test work', quantity: 1, price: '5' }] });
    const { version } = store.workspace(tenant.id).invoices[0];
    const { token } = await ledger.issue(tenant.id, draft.key, version);
    issued.push({ token, invoiceId: store.checkout(token).invoice.id! });
  }
  tip++;
  for (const [index, tenant] of tenants.entries()) {
    tenant.events = [event(account(10 + index), tenant.receiver,
      nativeToScVal({ amount: 50000000n, to_muxed_id: BigInt(issued[index].invoiceId) },
        { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } }), index)];
    await ledger.refresh(tenant.id);
  }
  tip++;
  const amount = nativeToScVal(50000000n, { type: 'i128' });
  const payout = event(alice.receiver, alice.owner, amount);
  alice.events = [payout, payout];
  status = 'PENDING';
  await assert.rejects(ledger.refresh(alice.id), /Cannot confirm/);
  assert.equal(store.workspace(alice.id).payouts.length, 0);
  status = 'SUCCESS';
  await ledger.refresh(alice.id);
  assert.equal(store.workspace(bob.id).payouts.length, 0);
  store.db.close();
  store = new Platform(file);
  ledger = new Ledger(store, read);
  assert.equal(store.workspace(alice.id).payouts.length, 1);
  assert.equal(store.workspace(alice.id).payouts[0].amount, '50000000');
  assert.equal(store.workspace(alice.id).unmatched.length, 0);
  assert.ok(!JSON.stringify(store.checkout(issued[0].token)).includes(payout.txHash));

  tip++;
  bob.events = [event(bob.receiver, alice.owner, amount), event(bob.receiver, bob.owner, amount, 1)];
  await ledger.refresh(bob.id);
  assert.equal(store.workspace(bob.id).unmatched.length, 1);
  assert.deepEqual(store.workspace(bob.id).payouts.map(p => p.txHash), [bob.events[1].txHash]);
  for (const tenant of tenants) {
    const bill = store.workspace(tenant.id).invoices[0];
    assert.equal(bill.status, 'Paid');
    assert.equal(bill.receivedStroops, '50000000');
    assert.equal(bill.payments.length, 1);
  }
});
