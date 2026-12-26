import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from '@stellar/stellar-sdk';
import proof from '../evidence/settlement.json' with { type: 'json' };
import { assets } from './public/assets.js';
import { receiverBalance, stale } from './public/stellar.js';
import { merchantPanel, settlementPage } from './public/settlement.js';

const [first] = proof.merchants;
const fresh = { ...first, id: first.workspace, ledger: first.checkpoint.ledger, checked: new Date().toISOString() };
const esc = String;

// Read-only balance checks use only the pinned contract and testnet asset. No signing.
function balanceServer({ passphrase = sdk.Networks.TESTNET, protocol = 30, ledger = fresh.ledger + 5, entry }: {
  passphrase?: string; protocol?: number; ledger?: number;
  entry?: { amount: string; authorized: boolean } | undefined;
}) {
  const calls: unknown[][] = [];
  return {
    calls,
    getNetwork: async () => ({ passphrase, protocolVersion: protocol }),
    getAssetBalance: async (...args: unknown[]) => {
      calls.push(args);
      return { latestLedger: ledger, balanceEntry: entry };
    },
  };
}

test('receiver balance checks the linked contract with the exact pinned testnet asset', async () => {
  for (const asset of ['XLM', 'USDC'] as const) {
    const merchant = { ...fresh, asset: asset === 'USDC' ? 'USDC' : undefined };
    const server = balanceServer({ entry: { amount: '9007199254740993', authorized: true } });
    const view = { merchant, sac: assets[asset].contract, asset };
    const result = await receiverBalance(sdk, server, view);
    assert.deepEqual(result, { amount: '9007199254740993', ledger: fresh.ledger + 5 }, 'lossless above 2^53 as a decimal string');
    const [contract, token, passphrase] = server.calls[0] as [string, { contractId(p: string): string }, string];
    assert.equal(contract, first.receiver);
    assert.equal(token.contractId(sdk.Networks.TESTNET), assets[asset].contract);
    assert.equal(passphrase, sdk.Networks.TESTNET);
  }
});

test('a missing balance entry is distinct from a verified zero balance', async () => {
  const view = { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM' };
  assert.deepEqual(await receiverBalance(sdk, balanceServer({ entry: undefined }), view),
    { amount: null, ledger: fresh.ledger + 5 }, 'no entry is never a proven zero');
  assert.deepEqual(await receiverBalance(sdk, balanceServer({ entry: { amount: '0', authorized: true } }), view),
    { amount: '0', ledger: fresh.ledger + 5 }, 'an explicit zero stays exact');
});

test('balance checks reject wrong currency, network, checkpoints and untrustworthy entries', async () => {
  const view = { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM' };
  const usdcView = { merchant: { ...fresh, asset: 'USDC' }, sac: assets.USDC.contract, asset: 'USDC' };
  await assert.rejects(receiverBalance(sdk, balanceServer({}), { ...usdcView, asset: 'XLM' }), /currency/);
  await assert.rejects(receiverBalance(sdk, balanceServer({}), { ...view, invoice: { id: '1' } }), /payment account/);
  await assert.rejects(receiverBalance(sdk, balanceServer({}), { ...view, merchant: { ...fresh, receiver: 'GBAD' } }), /payment account/);
  await assert.rejects(receiverBalance(sdk, balanceServer({ passphrase: 'other' }), view), /testnet/);
  await assert.rejects(receiverBalance(sdk, balanceServer({ protocol: 29 }), view), /Protocol 30/);
  await assert.rejects(receiverBalance(sdk, balanceServer({ ledger: fresh.ledger - 1 }), view), /behind/);
  await assert.rejects(receiverBalance(sdk, balanceServer({ entry: { amount: '100', authorized: false } }), view), /verify/);
  for (const bad of ['-5', '1.5', 'abc', '', '007']) {
    await assert.rejects(receiverBalance(sdk, balanceServer({ entry: { amount: bad, authorized: true } }), view), /verify/);
  }
  const overflow = (2n ** 127n).toString();
  await assert.rejects(receiverBalance(sdk, balanceServer({ entry: { amount: overflow, authorized: true } }), view), /verify/);
  await assert.rejects(receiverBalance(sdk, balanceServer({ entry: { amount: '100', authorized: true } }),
    { ...view, sac: assets.USDC.contract }), /asset contract or issuer/);
  const delayed = { ...fresh, checked: new Date(Date.now() - 120000).toISOString() };
  for (const bad of [delayed, { ...fresh, ledger: 0 }, { ...fresh, ledger: undefined }, { ...fresh, stale: 1 }]) {
    const server = balanceServer({});
    await assert.rejects(receiverBalance(sdk, server, { ...view, merchant: bad }), /Refresh payment tracking/);
    assert.equal(server.calls.length, 0, 'stale or missing checkpoints reject before any read');
  }
});

test('the shared freshness helper rejects stale, missing and invalid checkpoints', () => {
  assert.equal(stale({ ...fresh }), false);
  assert.equal(stale({ ...fresh, stale: 1 }), true);
  assert.equal(stale({ ...fresh, checked: undefined }), true);
  assert.equal(stale({ ...fresh, checked: 'not-a-date' }), true);
  assert.equal(stale({ ...fresh, checked: new Date(Date.now() - 90001).toISOString() }), true);
  assert.equal(stale({ ...fresh, checked: new Date(Date.now() - 1000).toISOString() }), false);
});

// Panel rendering is pure markup. Fake helpers mirror app.js.
const helpers = {
  esc,
  xlm: (units: string, asset = 'XLM') => `${units} ${asset}`,
  button: (action: string, text: string, style = 'primary') =>
    `<button type="button" class="btn ${style}" data-wallet="${action}">${esc(text)}</button>`,
  field: (name: string, value: unknown) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`,
};
function panel(over: Record<string, unknown> = {}) {
  return merchantPanel({
    view: { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM', invoices: [], payouts: [] },
    source: undefined, review: undefined, pending: undefined, progress: undefined,
    message: undefined, balance: undefined, ...over, ...helpers,
  });
}

test('connect step leads with Varial and keeps asset shortcuts available', () => {
  const html = panel({ view: { merchant: { id: first.workspace }, sac: assets.XLM.contract, asset: 'XLM', invoices: [] } });
  assert.match(html, /Connect your wallet/);
  assert.ok(html.indexOf('Connect Varial') < html.indexOf('flow-assets'), 'connect comes before asset shortcuts');
  assert.match(html, /docs\.varialwallet\.com/);
  assert.match(html, /never signs or sends|never asks for your secret/);
  assert.match(html, /#settlement\/XLM/);
  assert.match(html, /#settlement\/USDC/);
  assert.match(html, /aria-current="page"/);
});

test('USDC explains the trustline in plain language without issuer detail in the body', () => {
  const view = { merchant: { ...fresh, asset: 'USDC' }, sac: assets.USDC.contract, asset: 'USDC', invoices: [], payouts: [] };
  const html = panel({ view });
  assert.match(html, /trustline/);
  assert.match(html, /test XLM for network fees/);
  const body = html.split('Signing details')[0];
  assert.ok(!body.includes(assets.USDC.issuer), 'issuer stays in advanced/signing details');
});

test('a ready linked setup names the asset, offers drafting, and shortens accounts', () => {
  const view = { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM', invoices: [{ key: 'abc123', asset: 'XLM', issued: null }], payouts: [] };
  const html = panel({ view });
  assert.match(html, /Your payment setup is ready/);
  assert.match(html, /XLM payments are enabled/);
  assert.ok(html.includes('href="#invoice/abc123"'), 'draft links straight to the invoice');
  assert.match(html, /Check balance/);
  assert.match(html, /Review collection confirms what’s available/);
  assert.ok(html.includes(`${first.owner.slice(0, 8)}…`), 'main display shortens the payout account');
  assert.ok(html.includes('Full permanent payout account'), 'full value stays under details');
  assert.equal(html.split(first.owner).length - 1, 1, 'full account appears only inside the details');
  assert.match(html, /Connect Varial/);
});

test('stale tracking blocks issuing, collection and balance checks until refreshed', () => {
  const staleMerchant = { ...fresh, checked: new Date(Date.now() - 120000).toISOString() };
  const view = { merchant: staleMerchant, sac: assets.XLM.contract, asset: 'XLM', invoices: [], payouts: [] };
  const html = panel({ view });
  assert.match(html, /Refresh payment tracking/);
  assert.match(html, /Refresh before issuing invoices or collecting/);
  assert.ok(html.includes('data-action="refresh" data-asset="XLM"'));
  assert.doesNotMatch(html, /Check balance|Review collection|data-wallet="prepare"|#new/);
  assert.doesNotMatch(html, />Enabled</, 'no live claim while stale');
  assert.doesNotMatch(html, /can be issued and paid/, 'the rail makes no ready claim while stale');
  assert.match(html, /Refresh needed/);
  assert.match(html, /#settlement\/USDC/, 'asset switching stays available');
});

test('the connected owner can collect; a wrong owner gets recovery without a prepare path', () => {
  const view = { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM', invoices: [], payouts: [] };
  const collect = panel({ view, source: first.owner });
  assert.match(collect, /Collect payments/);
  assert.match(collect, /Review collection/);
  assert.match(collect, /Disconnect/);
  const wrong = panel({ view, source: proof.merchants[1].owner });
  assert.match(wrong, /does not match/);
  assert.match(wrong, /Expected payout account/);
  assert.doesNotMatch(wrong, /data-wallet="prepare"|Payout account connected/);
  assert.match(wrong, /Disconnect/);
});

test('setup review keeps the full payout destination, fee and permanence warning prominent', () => {
  const intent = { kind: 'deploy', source: first.owner, sac: assets.XLM.contract, wasm: proof.settlementHash };
  const review = { intent, amount: '0', fee: '2500', receiver: first.receiver, hash: first.payout.txHash, expires: 0, xdr: '' };
  const html = panel({ review });
  assert.match(html, /Review payment setup/);
  assert.ok(html.includes(first.owner), 'full payout account at review');
  assert.match(html, /Maximum network fee/);
  assert.match(html, /cannot be changed later/);
  assert.match(html, /Signing details/);
  assert.match(html, /Review in Varial/);
  assert.match(html, /data-wallet="cancel"/);
  const collection = panel({
    review: { ...review, intent: { kind: 'settle', source: first.owner, receiver: first.receiver, owner: first.owner, sac: assets.XLM.contract }, amount: '123456789' },
  });
  assert.match(collection, /Review collection/);
  assert.match(collection, /Estimated payout/);
  assert.match(collection, /123456789 XLM/);
  assert.match(collection, /unmatched deposits and payments that arrive after this review/);
  assert.doesNotMatch(collection, /Invoice destination|Invoice ID/, 'no unreachable invoice payment rendering');
});

test('pending recovery keeps checking prominent and technicals under details, without send paths', () => {
  const pending = { kind: 'deploy', hash: first.payout.txHash, receiver: first.receiver, source: first.owner };
  const html = panel({ pending });
  assert.match(html, /Awaiting confirmation/);
  assert.match(html, /Check transaction/);
  assert.match(html, /Stellar Expert/);
  assert.doesNotMatch(html, /data-wallet="sign"|data-wallet="prepare"|Copy simulation/);
  assert.match(html, /Transaction details/);
  assert.match(html, /#settlement\/USDC/, 'asset switch remains during pending');
});

test('balance snapshots distinguish an exact amount, zero and a missing entry', () => {
  const view = { merchant: fresh, sac: assets.XLM.contract, asset: 'XLM', invoices: [], payouts: [] };
  const balance = { amount: '40000000', ledger: fresh.ledger + 3, receiver: first.receiver, checked: Date.now() };
  const html = panel({ view, balance });
  assert.match(html, /40000000 XLM/);
  assert.match(html, /Check again/);
  const missing = panel({ view, balance: { ...balance, amount: null } });
  assert.match(missing, /No balance entry found/);
  assert.doesNotMatch(missing, />0 XLM</, 'missing entry never displayed as zero');
  const zero = panel({ view, balance: { ...balance, amount: '0' } });
  assert.match(zero, /0 XLM/);
  assert.match(zero, /Nothing to collect/);
  assert.doesNotMatch(zero, /Review collection|Connect Varial/);
  const connected = panel({ view: { ...view, asset: 'USDC', sac: assets.USDC.contract,
    merchant: { ...fresh, asset: 'USDC' } }, source: first.owner, balance: { ...balance, amount: '0' } });
  assert.match(connected, /0 USDC/);
  assert.match(connected, /Check again/);
  assert.match(connected, /Disconnect/);
  assert.doesNotMatch(connected, /Review collection|trustline|data-wallet="prepare"/);
});

test('settlement page keeps CLI under advanced, filters payout history per asset and hides secrets', () => {
  const wallet = { panel: () => '<section class="wallet settlement-flow"></section>', unresolved: () => false };
  const pageHelpers = {
    heading: (t: string) => `<h1>${t}</h1>`,
    receiver: (asset: string) => asset === 'USDC' ? { ...fresh, asset: 'USDC' } : fresh,
    syncLine: () => '<div class="sync"></div>',
    receipt: (p: { txHash: string }) => `<div class="transfer">${p.txHash}</div>`,
    code: (v: string, label = 'Copy') => `<code>${esc(v)}</code><button>${label}</button>`, cli: 'stellar', esc,
    input: () => '<input>',
  };
  const state = {
    settlementHash: proof.settlementHash,
    payouts: [{ txHash: first.payout.txHash, asset: 'XLM' }, { txHash: proof.merchants[1].payout.txHash, asset: 'USDC' }],
    invoices: [], unmatched: [], clients: [{ name: 'Secret Client', email: 'private@example.test' }],
  };
  const xlm = settlementPage(state as never, 'XLM', wallet as never, pageHelpers as never);
  assert.ok(xlm.includes(first.payout.txHash) && !xlm.includes(proof.merchants[1].payout.txHash), 'history filtered to the selected asset');
  assert.match(xlm, /Advanced details/);
  assert.match(xlm, /--send=no -- settle/, 'CLI collection available when tracking is healthy');
  assert.match(xlm, /Copy simulation/);
  assert.ok(!xlm.includes('Secret Client') && !xlm.includes('private@example.test'), 'no client data leaks');
  const usdc = settlementPage(state as never, 'USDC', wallet as never, pageHelpers as never);
  assert.ok(usdc.includes(proof.merchants[1].payout.txHash) && !usdc.includes(first.payout.txHash));
  const staleHelpers = { ...pageHelpers, receiver: () => ({ ...fresh, checked: new Date(Date.now() - 120000).toISOString() }) };
  const delayed = settlementPage(state as never, 'XLM', wallet as never, staleHelpers as never);
  assert.doesNotMatch(delayed, /--send=no/, 'no CLI collection while tracking is delayed');
  assert.match(delayed, /Advanced details/, 'binding details stay available');
  const unresolved = settlementPage(state as never, 'XLM', { ...wallet, unresolved: () => true } as never, pageHelpers as never);
  assert.doesNotMatch(unresolved, /Advanced details/, 'no CLI while a transaction is unresolved');
  const unlinkedHelpers = { ...pageHelpers, receiver: () => ({ id: first.workspace }) };
  const unlinked = settlementPage(state as never, 'XLM', wallet as never, unlinkedHelpers as never);
  assert.match(unlinked, /data-form="settlement"/, 'manual verify form preserved for new setups');
  assert.match(unlinked, /Never paste a secret key/);
  assert.doesNotMatch(unlinked, /Payout history/, 'no history before linking');
});
