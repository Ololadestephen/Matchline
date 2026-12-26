import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Address, Asset, Contract, Keypair, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { sac } from '../invoices.mjs';
import type { Transfer } from '../reconciliation/domain.ts';
import type { Read } from '../reconciliation/sync.ts';
import { rebuild } from './journal.ts';
import { Ledger, settlementHash } from './ledger.ts';
import { assets } from './public/assets.js';
import { Platform, type AssetCode } from './store.ts';

const contract = (n: number) => StrKey.encodeContract(Buffer.alloc(32, n));
const account = (n: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const address = (value: string) => new Address(value).toScVal().toXdr('base64');
const assetTopic = (code: AssetCode) => nativeToScVal(assets[code].topic).toXdr('base64');

function instance(receiver: string, owner: string, workspace: string, wasm = settlementHash, asset = sac) {
  const key = new Contract(receiver).getFootprint();
  const storage = nativeToScVal({
    asset: new Address(asset), owner: new Address(owner), workspace: Buffer.from(workspace, 'hex'),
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
  const installment = payment(account(4), 10000000n);
  const companion = { ...installment, id: installment.id.slice(0, -1) + '1' };
  events = [installment, companion, companion];
  await assert.rejects(ledger.refreshCheckout('0'.repeat(48)), /Invoice not found/);
  await ledger.refreshCheckout(linkB.token);
  const view = store.checkout(linkB.token);
  assert.equal(view.invoice.status, 'Paid');
  assert.deepEqual(view.invoice.payments.map(e => e.payer), [account(3), account(4), account(4)]);
  const rows = store.db.prepare('SELECT raw,confirmation FROM transfers WHERE merchant=?').all(first);
  const projection = rebuild({ network: Networks.TESTNET, receiver, owner }, 'XLM',
    store.workspace(first).invoices.map(bill => ({
      id: bill.id!, destination: bill.destination!, dueStroops: bill.dueStroops, afterLedger: bill.afterLedger!,
    })), rows.map(row => ({ event: JSON.parse(String(row.raw)), tx: JSON.parse(String(row.confirmation)) })));
  assert.equal(projection.journal.length, 3);
  assert.equal(projection.allocated, 50000000n);
  assert.equal(projection.outstanding, 50000000n);
  assert.throws(() => store.db.exec('DELETE FROM transfers'), /Append-only/);
  assert.throws(() => store.db.exec('UPDATE transfers SET amount=NULL'), /Append-only/);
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
        assert.deepEqual(topics[1], [topics[0][0], address(tenant.receiver), address(tenant.owner), assetTopic('XLM')]);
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

const native = { asset: 'XLM', receiver: contract(11), owner: account(12) } as const;
const usdc = { asset: 'USDC', receiver: contract(13), owner: account(14) } as const;
const due = 50_000_000n;
const transfer = nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64');

function trustline(options: { owner?: string; issuer?: string; flags?: number; buying?: bigint } = {}) {
  const { owner = usdc.owner, issuer = assets.USDC.issuer, flags = 1, buying = 0n } = options;
  const line = new xdr.TrustLineEntry({
    accountId: Keypair.fromPublicKey(owner).xdrPublicKey(),
    asset: new Asset('USDC', issuer).toTrustLineXdrObject(),
    flags, balance: 1n, limit: due + 1n,
    ext: xdr.TrustLineEntryExt.v1(new xdr.TrustLineEntryV1({
      liabilities: new xdr.Liabilities({ buying, selling: 0n }), ext: xdr.TrustLineEntryV1Ext.v0(),
    })),
  });
  return {
    key: xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine(line)).toXdr('base64'),
    xdr: xdr.LedgerEntryData.trustline(line).toXdr('base64'),
  };
}

async function dualAssetFixture(t: TestContext) {
  const store = new Platform(':memory:');
  t.after(() => store.db.close());
  const id = store.identify(await store.authenticate({ name: 'Studio', login: 'studio', password: randomUUID() }, true));
  const instances = [native, usdc].map(({ asset, receiver, owner }) =>
    instance(receiver, owner, id, settlementHash, assets[asset].contract));
  const state = {
    tip: 100, line: trustline() as ReturnType<typeof trustline> | null,
    events: [] as Transfer[], transactions: [] as unknown[], beforeLine: () => {},
  };
  const read: Read = async (method, params = {}) => {
    switch (method) {
      case 'getNetwork': return { passphrase: Networks.TESTNET, protocolVersion: 30 };
      case 'getHealth': return { latestLedger: state.tip, oldestLedger: 1, status: 'healthy' };
      case 'getLedgers': return { ledgers: [{ sequence: params.startLedger, hash: hash(String(params.startLedger)) }] };
      case 'getLedgerEntries': {
        const [key] = params.keys as string[];
        if (key === trustline().key) {
          state.beforeLine();
          return { latestLedger: state.tip, entries: state.line ? [state.line] : [] };
        }
        return { latestLedger: state.tip, entries: instances.filter(i => i.key === key) };
      }
      case 'getEvents': {
        const [first] = params.filters as { contractIds: string[] }[];
        const [target, other] = first.contractIds[0] === sac ? [native, usdc] : [usdc, native];
        const { asset, receiver, owner } = target;
        assert.deepEqual(params.filters, [
          { type: 'contract', contractIds: [assets[asset].contract], topics: [
            [transfer, '*', address(receiver), assetTopic(asset)],
            [transfer, address(receiver), address(owner), assetTopic(asset)],
          ] },
          { type: 'contract', contractIds: [assets[other.asset].contract],
            topics: [[transfer, '*', address(receiver), assetTopic(other.asset)]] },
        ]);
        // Return a superset to exercise local validation independently of RPC filtering.
        return {
          events: state.events, latestLedger: state.tip, oldestLedger: 1,
          cursor: `${((BigInt(state.tip + 1) << 32n) - 1n).toString().padStart(19, '0')}-4294967295`,
        };
      }
      case 'getTransaction':
        state.transactions.push(params.hash);
        return { txHash: params.hash, ledger: state.tip, status: 'SUCCESS' };
      default: throw Error(method);
    }
  };
  const ledger = new Ledger(store, read);
  function draft(asset: AssetCode, previous?: string) {
    const { key } = store.saveDraft(id, { asset, client: '', name: 'Client', dueDate: '2028-12-15',
      items: [{ description: 'Design', quantity: 1, price: '5' }] }, previous);
    const { version } = store.workspace(id).invoices.find(b => b.key === key)!;
    return { key, issue: () => ledger.issue(id, key, version) };
  }
  function event(asset: AssetCode, from: string, to: string, invoiceId?: string, amount = due): Transfer {
    const index = state.events.length;
    const value = invoiceId === undefined ? nativeToScVal(amount, { type: 'i128' }) :
      nativeToScVal({ amount, to_muxed_id: BigInt(invoiceId) },
        { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } });
    const receipt = {
      type: 'contract', contractId: assets[asset].contract, ledger: state.tip, ledgerClosedAt: new Date().toISOString(),
      txHash: hash(`offline-${state.tip}-${index}`),
      id: `${((BigInt(state.tip) << 32n) + BigInt(index)).toString().padStart(19, '0')}-0000000000`,
      topic: [transfer, address(from), address(to), assetTopic(asset)], value: value.toXdr('base64'),
    };
    state.events.push(receipt);
    return receipt;
  }
  return { id, ledger, store, state, draft, event };
}

test('offline: USDC requires the bound SAC and an authorized owner trustline at connect and issue', async t => {
  const { id, ledger, store, state, draft } = await dualAssetFixture(t);
  const token = new Asset('USDC', assets.USDC.issuer);
  assert.equal(token.contractId(Networks.TESTNET), assets.USDC.contract);
  assert.equal(token.toString(), assets.USDC.topic);
  assert.equal(assets.XLM.contract, sac);
  await assert.rejects(ledger.connect(id, { ...native, asset: 'USD' }), /Select XLM or USDC/);
  await assert.rejects(ledger.connect(id, { ...native, asset: 'USDC' }), /Could not verify/);
  await assert.rejects(ledger.connect(id, { ...usdc, asset: 'XLM' }), /Could not verify/);
  for (const invalid of [null, trustline({ flags: 2 }), trustline({ buying: due }),
    { ...trustline(), xdr: trustline({ issuer: account(20) }).xdr },
    { ...trustline(), xdr: trustline({ owner: account(21) }).xdr }]) {
    state.line = invalid;
    await assert.rejects(ledger.connect(id, usdc), /USDC trustline/);
    assert.equal(store.merchant(id, 'USDC').receiver, null);
  }
  state.line = trustline();
  await ledger.connect(id, usdc);
  const bill = draft('USDC');
  state.line = trustline({ buying: 1n });
  await assert.rejects(bill.issue(), /USDC trustline/);
  state.line = null;
  await assert.rejects(bill.issue(), /USDC trustline/);
  state.line = trustline();
  state.beforeLine = () => { draft('XLM', bill.key); };
  await assert.rejects(bill.issue(), /Draft changed/);
  assert.equal(store.bills(id)[0].issued, null);
  assert.equal(store.merchant(id).revision, 0);
});

test('offline: repeated partial USDC events count once and excess stays on the addressed invoice', async t => {
  const { id, ledger, store, state, draft, event } = await dualAssetFixture(t);
  await ledger.connect(id, usdc);
  const a = await draft('USDC').issue();
  const b = await draft('USDC').issue();
  const current = () => store.checkout(b.token).invoice;
  state.tip++;
  const first = event('USDC', account(22), usdc.receiver, current().id!, 30000000n);
  state.events.push(first);
  await ledger.refresh(id, 'USDC');
  assert.equal(current().status, 'Partial');
  assert.equal(current().outstandingStroops, '20000000');
  state.tip++;
  state.events = [];
  event('USDC', account(23), usdc.receiver, current().id!, 20000001n);
  await ledger.refresh(id, 'USDC');
  assert.equal(current().status, 'Overpaid');
  assert.equal(current().overpaidStroops, '1');
  assert.equal(current().payments.length, 2);
  assert.equal(store.checkout(a.token).invoice.outstandingStroops, '50000000');
});

test('offline: independent checkout scans isolate XLM and USDC payments, exceptions, payouts and stale state', async t => {
  const { id, ledger, store, state, draft, event } = await dualAssetFixture(t);
  await Promise.all([ledger.connect(id, native), ledger.connect(id, usdc)]);
  const [xlmLink, usdcLink] = await Promise.all([draft('XLM').issue(), draft('USDC').issue()]);
  const xlmBill = () => store.checkout(xlmLink.token).invoice;
  const usdcBill = () => store.checkout(usdcLink.token).invoice;
  assert.equal(store.checkout(usdcLink.token).merchant.receiver, usdc.receiver);
  state.tip++;
  const payer = account(22);
  event('XLM', payer, usdc.receiver, usdcBill().id!);
  event('USDC', payer, native.receiver, xlmBill().id!);
  event('USDC', payer, usdc.receiver, xlmBill().id!);
  event('USDC', payer, usdc.receiver, usdcBill().id!).contractId = contract(25);
  event('USDC', payer, usdc.receiver, usdcBill().id!).topic[3] = nativeToScVal(`USDC:${account(26)}`).toXdr('base64');
  const unrelated = event('USDC', account(27), contract(28), usdcBill().id!);
  await Promise.all([ledger.refreshCheckout(xlmLink.token), ledger.refreshCheckout(usdcLink.token)]);
  assert.equal(xlmBill().status, 'Awaiting');
  assert.equal(usdcBill().status, 'Awaiting');
  const exceptions = store.workspace(id).unmatched;
  assert.equal(exceptions.length, 5);
  assert.equal(exceptions.filter(e => e.asset === 'USDC').length, 4);
  assert.ok(exceptions.some(e => e.reason === 'wrong asset: XLM sent to USDC receiver'));
  assert.ok(exceptions.some(e => e.reason === 'wrong asset: USDC sent to XLM receiver'));
  const wrong = exceptions.find(e => e.reason === 'wrong asset: XLM sent to USDC receiver')!;
  assert.equal(wrong.sentAsset, 'XLM');
  assert.equal(wrong.amount, due.toString());
  assert.equal(wrong.payer, payer);
  assert.equal(exceptions.filter(e => e.amount === null).length, 2, 'untrusted issuer and contract have no verified amount');
  assert.equal(store.workspace(id).payouts.length, 0);
  assert.ok(!state.transactions.includes(unrelated.txHash));
  assert.ok(!JSON.stringify(store.checkout(usdcLink.token)).includes(payer));

  state.tip++;
  state.events = [];
  state.line = null; // Losing payout access cannot hide receipts or invalidate history.
  const paid = event('USDC', payer, usdc.receiver, usdcBill().id!);
  state.events.push(paid);
  event('XLM', account(23), native.receiver, xlmBill().id!);
  const scan = ledger.refresh(id, 'USDC');
  assert.equal(scan, ledger.refresh(id, 'USDC'));
  await Promise.all([scan, ledger.refresh(id)]);
  assert.equal(usdcBill().status, 'Paid');
  assert.equal(xlmBill().status, 'Paid');
  assert.deepEqual(usdcBill().payments.map(p => p.asset), ['USDC']);
  assert.deepEqual(xlmBill().payments.map(p => p.asset), ['XLM']);
  state.tip++;
  state.events = [];
  event('XLM', usdc.receiver, usdc.owner);
  event('USDC', usdc.receiver, native.owner);
  const payout = event('USDC', usdc.receiver, usdc.owner);
  state.events.push({ ...payout, value: nativeToScVal(1n, { type: 'i128' }).toXdr('base64') });
  await assert.rejects(ledger.refresh(id, 'USDC'), /Cannot confirm/);
  assert.equal(store.merchant(id, 'USDC').stale, 1);
  assert.equal(store.merchant(id).stale, 0);
  assert.equal(store.workspace(id).payouts.length, 0);
  state.events.pop();
  await ledger.refresh(id, 'USDC');
  assert.equal(store.merchant(id).ledger, state.tip - 1);
  assert.equal(store.merchant(id, 'USDC').ledger, state.tip);
  assert.deepEqual(store.workspace(id).payouts.map(p => [p.asset, p.txHash, p.amount]),
    [['USDC', payout.txHash, due.toString()]]);
  assert.equal(usdcBill().status, 'Paid');
  assert.ok(!JSON.stringify(store.checkout(usdcLink.token)).includes(payout.txHash));
});
