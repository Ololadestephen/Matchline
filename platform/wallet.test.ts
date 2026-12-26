import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import * as sdk from '@stellar/stellar-sdk';
import proof from '../evidence/settlement.json' with { type: 'json' };
import { assets } from './public/assets.js';
import { createWallet } from './public/wallet.js';
import {
  checkWallet, confirmation, inspectSimulation, intentFor, operation, prepare, signReviewed, verifyEnvelope,
} from './public/stellar.js';

const [first, second] = proof.merchants;
const merchant = { ...first, id: first.workspace, checked: new Date().toISOString() };
const checkout = { merchant, invoice: first.invoices[0], sac: proof.assetContract };
const payment = intentFor(sdk, checkout, first.payer);
const settlement = intentFor(sdk, { ...checkout, invoice: null }, first.owner);
const wallet = {
  getAddress: async () => ({ address: first.payer }),
  getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: sdk.Networks.TESTNET }),
};

function unsigned(intent: typeof payment) {
  return new sdk.TransactionBuilder(new sdk.Account(intent.source, '1'), {
    fee: '100', networkPassphrase: sdk.Networks.TESTNET,
  }).addOperation(operation(sdk, intent)).setTimeout(180).build();
}

test('checkout distinguishes missing Testnet accounts from unavailable or mismatched ledger data', async () => {
  const getNetwork = async () => ({ passphrase: sdk.Networks.TESTNET, protocolVersion: 30 });
  const check = (getLedgerEntries: () => Promise<unknown>) => prepare(sdk, { getNetwork, getLedgerEntries }, payment);
  await assert.rejects(check(async () => ({ entries: [] })), /Friendbot/);
  await assert.rejects(check(async () => { throw new Error('timeout'); }), /Could not reach/);
  const accountId = sdk.Keypair.fromPublicKey(second.payer).xdrPublicKey();
  await assert.rejects(check(async () => ({ entries: [{ val: { type: 'account', value: { accountId } } }] })), /verify/);
});

test('browser builds one exact unsigned native payment, including the full u64, with no memo', () => {
  const tx = unsigned(payment);
  assert.equal(tx.memo.type, 'none');
  assert.equal(tx.signatures.length, 0);
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract');
  const call = op.func.invokeContract;
  assert.equal(sdk.Address.fromScAddress(call.contractAddress).toString(), checkout.sac);
  assert.equal(call.functionName.toString(), 'transfer');
  assert.deepEqual(call.args.map(v => sdk.scValToNative(v)), [first.payer, checkout.invoice.destination, 50000000n]);
  assert.throws(() => intentFor(sdk, { ...checkout, invoice: first.invoices[1] }, first.payer), /No payable/);
  assert.throws(() => intentFor(sdk, { ...checkout, merchant: { ...merchant, stale: 1 } }, first.payer), /stale/);
  assert.throws(() => intentFor(sdk, { ...checkout, merchant: { ...merchant, receiver: second.receiver } }, first.payer), /invoice address/);
});

test('deployment pins the owner, native SAC and workspace; a different owner cannot collect', () => {
  const setup = { merchant: { id: merchant.id }, sac: checkout.sac, settlementHash: proof.settlementHash };
  const intent = intentFor(sdk, setup, first.owner);
  const op = unsigned(intent).operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeCreateContractV2');
  const { executable, constructorArgs } = op.func.createContractV2;
  assert.ok(executable.type === 'contractExecutableWasm');
  assert.equal(Buffer.from(executable.wasmHash.value).toString('hex'), proof.settlementHash);
  const args = constructorArgs.map(v => sdk.scValToNative(v));
  assert.deepEqual([args[0], args[1], Buffer.from(args[2]).toString('hex')], [first.owner, checkout.sac, merchant.id]);
  assert.throws(() => intentFor(sdk, { ...checkout, invoice: null }, second.owner), /fixed payout/);
  const collect = unsigned(settlement).operations[0];
  assert.ok(collect.type === 'invokeHostFunction' && collect.func.type === 'hostFunctionTypeInvokeContract');
  assert.equal(collect.func.invokeContract.functionName.toString(), 'settle');
  assert.deepEqual(collect.func.invokeContract.args, []);
});

test('simulation must preserve invoice routing and the exact payout account and amount', () => {
  const decode = (encoded: string) => sdk.xdr.ScVal.fromXdr(encoded, 'base64');
  function fixture(event: typeof first.payment, retval: sdk.xdr.ScVal) {
    return {
      transactionData: {}, result: { retval, auth: [{ credentials: { type: 'sorobanCredentialsSourceAccount' } }] },
      events: [{ inSuccessfulContractCall: true, event: {
        type: { name: 'contract' }, contractId: { value: sdk.StrKey.decodeContract(event.contractId) },
        body: { v0: { topics: event.topic.map(decode), data: decode(event.value) } },
      } }],
    };
  }
  const sent = fixture(first.payment, sdk.xdr.ScVal.scvVoid());
  const intent = intentFor(sdk, { ...checkout, invoice: { ...first.invoices[1], outstandingStroops: '50000000' } }, first.payer);
  assert.deepEqual(inspectSimulation(sdk, intent, sent), { amount: '50000000', receiver: first.receiver });
  assert.throws(() => inspectSimulation(sdk, payment, sent), /invoice ID/);
  assert.throws(() => inspectSimulation(sdk, { ...intent, amount: '1' }, sent), /amount/);
  const payout = fixture(first.payout, decode(first.payout.value));
  assert.deepEqual(inspectSimulation(sdk, settlement, payout), { amount: '50000000', receiver: first.receiver });
  assert.throws(() => inspectSimulation(sdk, { ...settlement, owner: second.owner }, payout), /accounts/);
  assert.throws(() => inspectSimulation(sdk, settlement, fixture(first.payout, sdk.nativeToScVal(0n, { type: 'i128' }))), /No test XLM/);
});

test('reject wrong network, changed balance, missing signature, and swapped transaction', async () => {
  await assert.rejects(checkWallet(sdk, { ...wallet, getNetwork: async () => ({ network: 'PUBLIC' }) }, first.payer), /testnet/);
  const tx = unsigned(payment);
  const review = { intent: payment, hash: Buffer.from(tx.hash()).toString('hex'), xdr: tx.toXDR(), expires: Date.now() / 1000 + 90 };
  const response = { signedTxXdr: tx.toXDR(), signerAddress: first.payer };
  assert.throws(() => verifyEnvelope(sdk, review, response), /valid account signature/);
  assert.throws(() => verifyEnvelope(sdk, review, { ...response, signedTxXdr: unsigned(settlement).toXDR() }), /changed/);
  await assert.rejects(signReviewed(sdk, wallet, review, async () => ({
    ...checkout, invoice: { ...checkout.invoice, outstandingStroops: '10000000' },
  })), /changed/);
  await assert.rejects(signReviewed(sdk, { ...wallet, signTransaction: async () => ({ error: {} }) }, review, async () => checkout), /cancelled/);
});

test('unknown submission stays pending until found or proved expired within retained history', async () => {
  const record = { hash: first.payment.txHash, kind: 'pay', expires: 2000 };
  const lookup = (result: object) => confirmation(sdk, { getTransaction: async () => result }, record);
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 1900, oldestLedgerCloseTime: 500 }), 'pending');
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 2100, oldestLedgerCloseTime: 2000 }), 'pending');
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 2100, oldestLedgerCloseTime: 500 }), 'expired');
  await assert.rejects(lookup({ status: 'SUCCESS', txHash: first.payout.txHash }), /different transaction/);
  assert.equal(await lookup({ status: 'FAILED', txHash: record.hash }), 'failed');
});

// Offline fixtures only: exercise the installed SDK, not a network or wallet.
const { xdr } = sdk;
const usdc = new sdk.Asset('USDC', assets.USDC.issuer);
const credit = {
  asset: 'USDC', sac: assets.USDC.contract, merchant: { ...merchant, asset: 'USDC' },
  invoice: { ...checkout.invoice, asset: 'USDC' },
};
const setup = { merchant: { id: merchant.id }, sac: checkout.sac, settlementHash: proof.settlementHash };
const usdcSetup = { ...setup, asset: 'USDC', sac: credit.sac };
const pay = intentFor(sdk, credit, first.payer);
const deploy = intentFor(sdk, usdcSetup, first.owner);
const collect = intentFor(sdk, { ...credit, invoice: null }, first.owner);

test('test USDC uses the pinned issuer and W address; setup keeps the existing XLM salt', async () => {
  const op = unsigned(pay).operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract');
  const call = op.func.invokeContract;
  assert.equal(sdk.Address.fromScAddress(call.contractAddress).toString(), usdc.contractId(sdk.Networks.TESTNET));
  assert.deepEqual(call.args.map(v => sdk.scValToNative(v)), [first.payer, credit.invoice.destination, 50000000n]);
  function salt(intent: typeof deploy) {
    const op = unsigned(intent).operations[0];
    assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeCreateContractV2');
    const { constructorArgs, contractIdPreimage } = op.func.createContractV2;
    assert.equal(sdk.scValToNative(constructorArgs[1]), intent.sac);
    assert.ok(contractIdPreimage.type === 'contractIdPreimageFromAddress');
    return contractIdPreimage.fromAddress.salt.value;
  }
  const native = salt(intentFor(sdk, setup, first.owner));
  assert.deepEqual(native, sdk.hash(Buffer.from(`matchline:${merchant.id}`)));
  assert.notDeepEqual(salt(deploy), native);
  assert.deepEqual(salt(deploy), salt(intentFor(sdk, usdcSetup, first.owner)));
  for (const invalid of [
    { asset: 'EUR' }, { asset: null }, { sac: checkout.sac }, { invoice: checkout.invoice },
    { merchant: { ...merchant, asset: 'XLM' } },
    { sac: new sdk.Asset('USDC', second.owner).contractId(sdk.Networks.TESTNET) },
  ]) assert.throws(() => intentFor(sdk, { ...credit, ...invalid }, first.payer), /asset|currency/);
  assert.throws(() => operation(sdk, { ...pay, sac: payment.sac }), /asset/);
  await assert.rejects(signReviewed(sdk, wallet, { intent: pay }, async () => checkout), /changed/);
});

const address = (value: string) => new sdk.Address(value).toScVal();
function simulation(intent: typeof pay) {
  const op = unsigned(intent).operations[0];
  assert.ok(op.type === 'invokeHostFunction');
  const fn = xdr.SorobanAuthorizedFunction;
  const { func } = op;
  assert.ok(func.type === 'hostFunctionTypeInvokeContract' || func.type === 'hostFunctionTypeCreateContractV2');
  const auth = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: func.type === 'hostFunctionTypeInvokeContract'
        ? fn.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract)
        : fn.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(func.createContractV2),
      subInvocations: [],
    }),
  });
  const sending = intent.kind === 'pay';
  const amount = 50000000n;
  const payout = sdk.nativeToScVal(amount, { type: 'i128' });
  const topics = [xdr.ScVal.scvSymbol('transfer'), address(sending ? first.payer : first.receiver),
    address(sending ? first.receiver : first.owner), xdr.ScVal.scvString(usdc.toString())];
  const data = sending ? sdk.nativeToScVal({ amount, to_muxed_id: BigInt(credit.invoice.id) },
    { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } }) : payout;
  const retval = intent.kind === 'deploy' ? address(first.receiver) : sending ? xdr.ScVal.scvVoid() : payout;
  return {
    _parsed: true, transactionData: new sdk.SorobanDataBuilder().setResourceFee('2345'), result: { auth: [auth], retval },
    events: intent.kind === 'deploy' ? [] : [{ inSuccessfulContractCall: true, event: {
      type: { name: 'contract' }, contractId: { value: sdk.StrKey.decodeContract(credit.sac) },
      body: { v0: { topics, data } },
    } }],
  };
}

test('USDC simulations reject a changed issuer, contract, payout account, amount or invoice ID', () => {
  for (const intent of [pay, collect]) {
    const preview = simulation(intent);
    assert.equal(inspectSimulation(sdk, intent, preview).amount, '50000000');
    const { event } = preview.events[0];
    event.body.v0.topics[3] = xdr.ScVal.scvString(`USDC:${second.owner}`);
    assert.throws(() => inspectSimulation(sdk, intent, preview), /currency/);
    event.body.v0.topics[3] = xdr.ScVal.scvString(usdc.toString());
    event.contractId.value = sdk.StrKey.decodeContract(checkout.sac);
    assert.throws(() => inspectSimulation(sdk, intent, preview), /one test USDC/);
  }
  assert.throws(() => inspectSimulation(sdk, { ...pay, id: '1' }, simulation(pay)), /invoice ID/);
  assert.throws(() => inspectSimulation(sdk, { ...pay, amount: '1' }, simulation(pay)), /amount/);
  assert.throws(() => inspectSimulation(sdk, { ...collect, owner: second.owner }, simulation(collect)), /accounts/);
});

const accountId = (address: string) => sdk.Keypair.fromPublicKey(address).xdrPublicKey();
function trustline(address: string, { balance = 0n, limit = 50000000n, flags = 1, selling = 0n, buying = 0n, token = usdc } = {}) {
  return xdr.LedgerEntryData.trustline(new xdr.TrustLineEntry({
    accountId: accountId(address), asset: token.toTrustLineXdrObject(), balance, limit, flags,
    ext: xdr.TrustLineEntryExt.v1(new xdr.TrustLineEntryV1({
      liabilities: new xdr.Liabilities({ selling, buying }), ext: xdr.TrustLineEntryV1Ext.v0(),
    })),
  }));
}
const ownerLine = trustline(first.owner);
const payerLine = trustline(first.payer, { balance: 50000000n });
function offline(intent: typeof pay, lines = [ownerLine, payerLine], balance = 15002445n) {
  const account = xdr.LedgerEntryData.account(new xdr.AccountEntry({
    accountId: accountId(intent.source), balance, seqNum: 1n, numSubEntries: 1, inflationDest: null,
    flags: 0, homeDomain: '', thresholds: new Uint8Array(4), signers: [], ext: xdr.AccountEntryExt.v0(),
  }));
  return {
    getNetwork: async () => ({ passphrase: sdk.Networks.TESTNET, protocolVersion: '30' }),
    getLatestLedger: async () => ({ headerXdr: { baseReserve: 5000000 } }),
    getLedgerEntries: async (...keys: sdk.xdr.LedgerKey[]) => {
      assert.equal(keys.length, intent.kind === 'pay' ? 3 : 2);
      for (const key of keys.slice(1)) assert.ok(key.type === 'trustline' && key.trustLine.asset.equals(usdc.toTrustLineXdrObject()));
      return { entries: [account, ...lines].map(val => ({ val })) };
    },
    simulateTransaction: async () => simulation(intent),
  };
}

test('USDC preflight checks authorized trustlines, spendable balance, payout capacity and XLM fees', async () => {
  for (const intent of [pay, deploy, collect]) {
    const plan = await prepare(sdk, offline(intent), intent);
    assert.equal(plan.fee, '2445');
    assert.equal(sdk.TransactionBuilder.fromXDR(plan.xdr, sdk.Networks.TESTNET).signatures.length, 0);
    await assert.rejects(prepare(sdk, offline(intent, [payerLine]), intent), /payout account.*trustline/);
    await assert.rejects(prepare(sdk, offline(intent, [payerLine, ownerLine], 15002444n), intent), /test XLM/);
  }
  const check = (...lines: typeof ownerLine[]) => prepare(sdk, offline(pay, lines), pay);
  await assert.rejects(check(ownerLine), /Your account.*trustline/);
  await assert.rejects(check(ownerLine, trustline(first.payer, { flags: 2 })), /authorized trustline/);
  await assert.rejects(check(ownerLine, trustline(first.payer, { token: new sdk.Asset('USDC', second.owner) })), /trustline/);
  await assert.rejects(check(ownerLine, trustline(first.payer, { balance: 50000000n, selling: 1n })), /available test USDC/);
  const full = trustline(first.owner, { buying: 1n });
  await assert.rejects(check(full, payerLine), /limit/);
  await assert.rejects(prepare(sdk, offline(collect, [full]), collect), /limit/);
  await assert.rejects(prepare(sdk, { getNetwork: async () => ({ passphrase: 'other', protocolVersion: 30 }) }, pay), /testnet/);
});
// Shared offline browser harness: wallet.js caches loaded scripts in a module-level
// map, so every panel test must share one mock driven by these mutable fixtures.
let intent = collect;
let balanceEntry: { amount: string; authorized: boolean } | undefined;
let onLookup = () => {};
let walletCalls = 0;
let walletAddress = first.owner;
const balanceCalls: unknown[] = [];
const storage = new Map<string, string>();
const originals = new Map(['localStorage', 'document', 'window'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
after(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  }
});
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: unknown) => storage.set(key, String(value)),
  removeItem: (key: string) => storage.delete(key),
} });
Object.defineProperty(globalThis, 'document', { configurable: true, value: {
  querySelector: () => null, createElement: () => ({}), head: { append: (script: { onload(): void }) => script.onload() },
} });
Object.defineProperty(globalThis, 'window', { configurable: true, value: {
  StellarSdk: { ...sdk, rpc: { ...sdk.rpc, Server: class {
    constructor() {
      Object.assign(this, offline(intent), {
        getAssetBalance: async (contract: string, token: { contractId(p: string): string }, passphrase: string) => {
          balanceCalls.push([contract, token.contractId(sdk.Networks.TESTNET), passphrase]);
          return { latestLedger: 6260444, balanceEntry };
        },
      });
    }
    async getTransaction(txHash: string) {
      onLookup();
      return { status: 'FAILED', txHash };
    }
  } } },
  freighterApi: {
    ...wallet,
    isConnected: async () => { walletCalls++; return { isConnected: true }; },
    requestAccess: async () => { walletCalls++; return { address: walletAddress }; },
    getAddress: async () => { walletCalls++; return { address: walletAddress }; },
    getNetwork: async () => { walletCalls++; return { network: 'TESTNET', networkPassphrase: sdk.Networks.TESTNET }; },
  },
} });

test('offline wallet keeps reviews, pending records and session refreshes scoped to the selected asset', async () => {
  const nativeKey = `matchline:testnet:${merchant.id}`;
  const creditKey = `matchline:testnet:USDC:${merchant.id}`;
  storage.clear();
  storage.set(nativeKey, JSON.stringify({ kind: 'settle', hash: first.payout.txHash }));
  intent = collect;
  walletAddress = first.owner;
  balanceEntry = undefined;
  onLookup = () => {};
  const session = { merchant, sac: checkout.sac, receivers: { XLM: merchant, USDC: credit.merchant } };
  const scoped = { ...credit, invoice: null };
  let view: object = scoped;
  const requests: unknown[] = [];
  const options = {
    state: () => view, visible: () => true, checkout: null, esc: String, reload() {}, render() {}, toast() {},
    xlm: (units: string, asset = 'XLM') => `${units} ${asset}`,
    api: async (path: string, data: unknown) => {
      requests.push([path, data]);
      return path === '/session' ? session : view;
    },
  };
  const panel = createWallet(options);
  assert.match(panel.panel(), /trustline/);
  assert.equal(panel.unresolved(), false);
  await panel.act('connect');
  await panel.act('prepare');
  assert.deepEqual(requests, [['/refresh', { asset: 'USDC' }], ['/session', undefined]]);
  assert.match(panel.panel(), /Estimated payout.*50000000 USDC/);
  assert.match(panel.panel(), /Maximum network fee.*2445 XLM/);
  assert.match(panel.panel(), /<summary>Signing details/);
  assert.ok(panel.panel().includes(assets.USDC.issuer));
  view = session;
  assert.ok(panel.panel().includes(first.payout.txHash));
  view = scoped;
  assert.doesNotMatch(panel.panel(), /data-wallet="sign"/);
  storage.set(creditKey, JSON.stringify({ asset: 'USDC', kind: 'settle', hash: second.payout.txHash }));
  onLookup = () => { view = session; };
  await panel.act('check');
  assert.ok(storage.has(nativeKey) && storage.has(creditKey));
  view = scoped;
  onLookup = () => {};
  await panel.act('check');
  assert.ok(storage.has(nativeKey) && !storage.has(creditKey));

  intent = pay;
  walletAddress = first.payer;
  view = credit;
  const payer = createWallet({ ...options, checkout: '/pay/offline' });
  await payer.act('connect');
  await payer.act('prepare');
  assert.match(payer.panel(), /Payment.*50000000 USDC/);
  assert.match(payer.panel(), /Maximum network fee.*2445 XLM/);
  assert.ok(payer.panel().includes(credit.invoice.destination));
});

test('merchant balance checks stay read-only and asset switches drop reviews and snapshots', async () => {
  storage.clear();
  intent = collect;
  walletAddress = first.owner;
  walletCalls = 0;
  balanceCalls.length = 0;
  balanceEntry = { amount: '42000000', authorized: true };
  onLookup = () => {};
  const healthy = { ...credit.merchant, ledger: 1, checked: new Date().toISOString() };
  const scoped = { merchant: healthy, sac: credit.sac, asset: 'USDC', invoice: null, invoices: [], payouts: [], unmatched: [] };
  let view: object = scoped;
  const requests: unknown[] = [];
  const panel = createWallet({
    state: () => view, visible: () => true, checkout: null, esc: String, reload() {}, render() {}, toast() {},
    xlm: (units: string, asset = 'XLM') => `${units} ${asset}`,
    api: async (path: string, data: unknown) => { requests.push([path, data]); return view; },
  });

  // The read-only balance check works before connecting, with no wallet or session access.
  await panel.act('balance');
  assert.equal(walletCalls, 0, 'balance never touches the wallet extension');
  assert.deepEqual(requests, [], 'balance never hits the session api');
  assert.deepEqual(balanceCalls[0], [first.receiver, credit.sac, sdk.Networks.TESTNET]);
  assert.match(panel.panel(), /42000000 USDC/);
  assert.match(panel.panel(), /Check again/);
  view = { ...scoped, unmatched: [{ asset: 'USDC', ledger: 6260445 }] };
  assert.doesNotMatch(panel.panel(), /42000000 USDC/, 'a newer unmatched deposit invalidates the snapshot');
  view = scoped;
  balanceEntry = undefined;
  await panel.act('balance');
  assert.match(panel.panel(), /No balance entry found/);
  assert.doesNotMatch(panel.panel(), />0 USDC</, 'a missing entry is not rendered as zero');

  // Connect, prepare a collection review, then switch assets and back.
  balanceEntry = { amount: '42000000', authorized: true };
  await panel.act('balance');
  assert.match(panel.panel(), /42000000 USDC/);
  await panel.act('connect');
  assert.ok(walletCalls > 0, 'connect does use the extension');
  await panel.act('prepare');
  assert.match(panel.panel(), /Review in Varial/);
  assert.match(panel.panel(), /Estimated payout/);
  assert.match(panel.panel(), /Maximum network fee/);
  const nativeView = { merchant: { ...merchant, ledger: 1 }, sac: checkout.sac, asset: 'XLM', invoice: null, invoices: [], payouts: [], unmatched: [] };
  view = nativeView;
  assert.doesNotMatch(panel.panel(), /data-wallet="sign"/, 'switching away drops the review');
  view = scoped;
  const back = panel.panel();
  assert.doesNotMatch(back, /data-wallet="sign"/, 'the review does not return when switching back');
  assert.doesNotMatch(back, /42000000 USDC/, 'the balance snapshot does not carry across assets');
  assert.match(back, /Connected account|Review collection/, 'the connected account is retained on an idle switch');

  assert.equal(panel.unresolved(), false);
});

test('stale receivers block preparation and balance checks until an explicit refresh', async () => {
  storage.clear();
  intent = collect;
  walletAddress = first.owner;
  balanceEntry = { amount: '42000000', authorized: true };
  onLookup = () => {};
  const delayed = { ...credit.merchant, ledger: 1, checked: new Date(Date.now() - 120000).toISOString() };
  const healthy = { ...credit.merchant, ledger: 1, checked: new Date().toISOString() };
  let merchantState = delayed;
  const scoped = () => ({ merchant: merchantState, sac: credit.sac, asset: 'USDC', invoice: null, invoices: [], payouts: [], unmatched: [] });
  let view: object = scoped();
  const panel = createWallet({
    state: () => view, visible: () => true, checkout: null, esc: String, reload() {
      merchantState = healthy;
      view = scoped();
    }, render() {}, toast() {},
    xlm: (units: string, asset = 'XLM') => `${units} ${asset}`,
    api: async () => view,
  });
  assert.match(panel.panel(), /Refresh payment tracking/);
  assert.doesNotMatch(panel.panel(), /data-wallet="balance"|data-wallet="prepare"/);
  await panel.act('connect');
  await panel.act('prepare');
  assert.match(panel.panel(), /Payment tracking is delayed/, 'prepare is rejected while stale');
  await panel.act('balance');
  assert.match(panel.panel(), /Payment tracking is delayed/, 'balance is rejected while stale');
  assert.doesNotMatch(panel.panel(), /Review in Varial/);
  // After an explicit refresh, preparation rechecks live state and offers the review.
  merchantState = healthy;
  view = scoped();
  await panel.act('prepare');
  assert.match(panel.panel(), /Review in Varial/);
  assert.match(panel.panel(), /Maximum network fee/);
  // Collection stays owner-only: connecting a different account cannot prepare.
  walletAddress = second.owner;
  const wrong = createWallet({
    state: () => view, visible: () => true, checkout: null, esc: String, reload() {}, render() {}, toast() {},
    xlm: (units: string, asset = 'XLM') => `${units} ${asset}`,
    api: async () => view,
  });
  await wrong.act('connect');
  assert.match(wrong.panel(), /does not match/);
  await wrong.act('prepare');
  assert.doesNotMatch(wrong.panel(), /Review in Varial/);
  assert.match(wrong.panel(), /fixed payout|delayed|does not match/i);
  walletAddress = first.owner;
});

test('installments preserve the full balance snapshot through review and use exact stroops', async () => {
  const { installment } = await import('./public/stellar.js');
  for (const text of ['0', '-1', '5.0000001', '0.00000001', '1e0', '1,5', '']) {
    assert.throws(() => installment(text, '50000000'));
  }
  assert.equal(installment('0.0000001', '50000000'), '1');
  const intent = intentFor(sdk, checkout, first.payer, installment('3', '50000000'));
  assert.equal(intent.amount, '30000000');
  const tx = unsigned(intent);
  const op = tx.operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract');
  assert.equal(sdk.scValToNative(op.func.invokeContract.args[2]), 30000000n);
  await assert.rejects(signReviewed(sdk, wallet, { intent }, async () => ({
    ...checkout, invoice: { ...checkout.invoice, outstandingStroops: '40000000' },
  })), /changed/);
});
