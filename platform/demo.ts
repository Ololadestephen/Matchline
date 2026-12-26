import xlmProof from '../evidence/reconciliation-release.json' with { type: 'json' };
import usdcPayments from '../evidence/usdc-payments.json' with { type: 'json' };
import usdcPayout from '../evidence/usdc-payout.json' with { type: 'json' };
import { sac } from '../invoices.mjs';
import { Problem } from './errors.ts';
import { rebuild } from './journal.ts';
import { settlementHash } from './ledger.ts';
import { assets } from './public/assets.js';
import type { AssetCode } from '../reconciliation/domain.ts';

// Read-only interactive judge demo built strictly from the recorded Stellar
// testnet captures in evidence/. Never touches SQLite, never signs or submits
// transactions, and never fabricates hashes or ledger events.

const checkpoint = xlmProof.steps.at(-1)!;
const xlmReceipts = xlmProof.events.map(({ event }, index) => ({
  ...xlmProof.journal[index], asset: 'XLM' as AssetCode, ledger: event.ledger,
  txHash: event.txHash, time: event.ledgerClosedAt,
}));
const [usdcA, usdcB, usdcC] = usdcPayments.invoices;
const [usdcPayB, usdcPayC1, usdcPayC2] = usdcPayments.transfers;

const XLM_CAPTURED = xlmReceipts.at(-1)!.time;
const USDC_CAPTURED = '2026-12-15T16:50:48Z';

const demoProfile = {
  name: 'Harbour Studio (Demo)',
  prefix: 'INV',
  email: 'billing@demo.matchline.test',
  country: 'United Kingdom',
  address: '12 Pier Road\nBristol',
  terms: 'Due within 14 days on Stellar testnet only. No real funds.',
  logo: '',
  preferredAsset: 'XLM' as AssetCode,
};

const publicBrand = {
  name: demoProfile.name,
  prefix: demoProfile.prefix,
  email: demoProfile.email,
  country: demoProfile.country,
  address: demoProfile.address,
  logo: '',
};

const baseExtras = (billingAddress: string, dueStroops: string) => ({
  billingAddress,
  terms: demoProfile.terms,
  interval: '',
  discount: '0',
  tax: '0',
  subtotalStroops: dueStroops,
  discountStroops: '0',
  taxStroops: '0',
});

const demoClients = [
  { id: 'demo-harbor', name: 'Harbor Studio', email: 'ap@harbor.demo.test', billingAddress: '4 Quay Wharf\nLiverpool' },
  { id: 'demo-pine', name: 'Pine & Co.', email: 'finance@pine.demo.test', billingAddress: '88 Market Street\nLondon' },
  { id: 'demo-acme', name: 'Acme Studio', email: 'billing@acme.demo.test', billingAddress: '19 North Dock\nDublin' },
  { id: 'demo-bloom', name: 'Bloom Agency', email: 'accounts@bloom.demo.test', billingAddress: '210 Canal Walk\nEdinburgh' },
  { id: 'demo-orbit', name: 'Orbit Finance', email: 'ops@orbit.demo.test', billingAddress: '7 Beacon Row\nBristol' },
];

const demoReceivers = {
  XLM: {
    id: xlmProof.workspace,
    name: demoProfile.name,
    login: 'demo',
    asset: 'XLM' as AssetCode,
    receiver: xlmProof.receiver,
    owner: xlmProof.owner,
    ledger: checkpoint.ledger,
    checked: XLM_CAPTURED,
    stale: 0,
    historical: true,
  },
  USDC: {
    id: usdcPayments.workspace,
    name: demoProfile.name,
    login: 'demo',
    asset: 'USDC' as AssetCode,
    receiver: usdcPayments.receiver,
    owner: usdcPayments.owner,
    ledger: usdcPayout.replay.ledger,
    checked: USDC_CAPTURED,
    stale: 0,
    historical: true,
  },
};

const demoInvoices = [
  ...checkpoint.invoices.map((bill, index) => {
    const client = demoClients[index];
    const key = index === 0 ? 'demo-xlm-a' : 'demo-xlm-b';
    return {
      ...bill, key, token: key, asset: 'XLM' as AssetCode, profile: publicBrand,
      extras: baseExtras(client.billingAddress, bill.dueStroops),
      client: client.id, customer: client.name,
      note: index === 0 ? 'Paid after INV-0002 cleared. Both invoices were for the same amount.'
        : 'Two wallets paid this invoice in installments while INV-0001 stayed unpaid.',
      items: [{ description: 'Brand identity retainer', quantity: 1, price: '5' }],
      overpaidStroops: '0',
      payments: xlmReceipts.filter(receipt => receipt.invoiceId === bill.id),
      version: null,
    };
  }),
  {
    key: 'demo-usdc-acme',
    token: 'demo-usdc-acme',
    number: 3,
    asset: 'USDC' as AssetCode,
    profile: publicBrand,
    extras: baseExtras('19 North Dock\nDublin', usdcA.dueStroops),
    client: 'demo-acme',
    customer: 'Acme Studio',
    dueDate: '2026-12-21',
    note: 'Equal-amount USDC control invoice (5 USDC). Remained unpaid while Bloom and Orbit cleared.',
    items: [{ description: 'Protocol integration sprint', quantity: 1, price: '5' }],
    dueStroops: usdcA.dueStroops,
    receivedStroops: '0',
    outstandingStroops: usdcA.dueStroops,
    overpaidStroops: '0',
    status: 'Awaiting',
    created: '2026-12-15T16:35:00Z',
    issued: '2026-12-15T16:40:00Z',
    id: usdcA.id,
    destination: usdcA.destination,
    afterLedger: usdcA.afterLedger,
    payments: [],
    version: null,
  },
  {
    key: 'demo-usdc-bloom',
    token: 'demo-usdc-bloom',
    number: 4,
    asset: 'USDC' as AssetCode,
    profile: publicBrand,
    extras: baseExtras('210 Canal Walk\nEdinburgh', usdcB.dueStroops),
    client: 'demo-bloom',
    customer: 'Bloom Agency',
    dueDate: '2026-12-29',
    note: 'Paid in full in one 5 test USDC transfer using CAP-84 W-address routing.',
    items: [{ description: 'Protocol integration sprint', quantity: 1, price: '5' }],
    dueStroops: usdcB.dueStroops,
    receivedStroops: '50000000',
    outstandingStroops: '0',
    overpaidStroops: '0',
    status: 'Paid',
    created: '2026-12-15T16:36:00Z',
    issued: '2026-12-15T16:40:30Z',
    id: usdcB.id,
    destination: usdcB.destination,
    afterLedger: usdcB.afterLedger,
    payments: [{
      eventId: usdcPayB.event.id,
      asset: 'USDC' as AssetCode,
      amount: '50000000',
      ledger: usdcPayB.event.ledger,
      txHash: usdcPayB.event.txHash,
      time: usdcPayB.event.ledgerClosedAt,
      payer: usdcPayments.payer,
    }],
    version: null,
  },
  {
    key: 'demo-usdc-orbit',
    token: 'demo-usdc-orbit',
    number: 5,
    asset: 'USDC' as AssetCode,
    profile: publicBrand,
    extras: baseExtras('7 Beacon Row\nBristol', usdcC.dueStroops),
    client: 'demo-orbit',
    customer: 'Orbit Finance',
    dueDate: '2026-12-29',
    note: 'Settled across two partial test USDC transfers (3 USDC then 2 USDC) to the same W-address.',
    items: [{ description: 'Protocol integration sprint', quantity: 1, price: '5' }],
    dueStroops: usdcC.dueStroops,
    receivedStroops: '50000000',
    outstandingStroops: '0',
    overpaidStroops: '0',
    status: 'Paid',
    created: '2026-12-15T16:37:00Z',
    issued: '2026-12-15T16:41:00Z',
    id: usdcC.id,
    destination: usdcC.destination,
    afterLedger: usdcC.afterLedger,
    payments: [
      {
        eventId: usdcPayC1.event.id,
        asset: 'USDC' as AssetCode,
        amount: '30000000',
        ledger: usdcPayC1.event.ledger,
        txHash: usdcPayC1.event.txHash,
        time: usdcPayC1.event.ledgerClosedAt,
        payer: usdcPayments.payer,
      },
      {
        eventId: usdcPayC2.event.id,
        asset: 'USDC' as AssetCode,
        amount: '20000000',
        ledger: usdcPayC2.event.ledger,
        txHash: usdcPayC2.event.txHash,
        time: usdcPayC2.event.ledgerClosedAt,
        payer: usdcPayments.payer,
      },
    ],
    version: null,
  },
];

const demoPayouts = [
  {
    eventId: usdcPayout.event.id,
    asset: 'USDC' as AssetCode,
    ledger: usdcPayout.event.ledger,
    txHash: usdcPayout.event.txHash,
    time: usdcPayout.event.ledgerClosedAt,
    amount: '100000000',
  },
];

// Only recorded deposits advance the ledger. The last frame reprocesses
// the same events to demonstrate idempotence without adding a fifth receipt.
function replayFrames() {
  const { events, steps } = xlmProof;
  const routes = steps[0].invoices;
  const frames = [...steps, checkpoint].map((step, index) => {
    const duplicate = index === steps.length;
    const input = duplicate ? [...events, ...events.toReversed()] : events.slice(0, index);
    const result = rebuild(xlmProof, 'XLM', routes, input);
    return {
      ledger: step.ledger,
      eventId: events[index - 1]?.event.id ?? null,
      duplicate,
      receipts: result.journal.length,
      received: result.received.toString(),
      allocated: result.allocated.toString(),
      review: result.review.toString(),
      outstanding: result.outstanding.toString(),
      unexplained: result.unexplained.toString(),
      invoices: result.invoices,
    };
  });
  return frames;
}

const replay = replayFrames();

export function demoWorkspace(origin: string) {
  return {
    demo: true,
    replay,
    merchant: demoReceivers.XLM,
    receivers: demoReceivers,
    clients: demoClients,
    invoices: [...demoInvoices].reverse(),
    unmatched: xlmReceipts.filter(row => !row.invoiceId).map(row => ({
      ...row, sentAsset: 'XLM', muxedId: xlmProof.unknown.id,
    })),
    payouts: demoPayouts,
    acknowledged: [],
    profile: demoProfile,
    sac,
    settlementHash,
    origin,
  };
}

export function demoCheckout(slug: string) {
  const bill = demoInvoices.find(item => item.token === slug);
  if (!bill) throw new Problem(404, 'Demo invoice not found.');
  const { key: _key, client: _client, token: _token, version: _version, extras: { interval: _interval, ...extras }, ...details } = bill;
  const receiver = demoReceivers[bill.asset];
  return {
    demo: true,
    invoice: { ...details, extras },
    asset: bill.asset,
    sac: assets[bill.asset].contract,
    merchant: {
      name: details.profile.name,
      receiver: receiver.receiver,
      owner: receiver.owner,
      checked: receiver.checked,
      stale: 0,
      ledger: receiver.ledger,
      asset: bill.asset,
      historical: true,
    },
  };
}
