import settlement from '../evidence/settlement.json' with { type: 'json' };
import usdcPayments from '../evidence/usdc-payments.json' with { type: 'json' };
import usdcPayout from '../evidence/usdc-payout.json' with { type: 'json' };
import { sac } from '../invoices.mjs';
import { Problem } from './errors.ts';
import { settlementHash } from './ledger.ts';
import { assets } from './public/assets.js';
import type { AssetCode } from '../reconciliation/domain.ts';

// Read-only interactive judge demo built strictly from the recorded Stellar
// testnet captures in evidence/. Never touches SQLite, never signs or submits
// transactions, and never fabricates hashes or ledger events.

const [xlmProof] = settlement.merchants;
const [xlmA, xlmB] = xlmProof.invoices;
const [usdcA, usdcB, usdcC] = usdcPayments.invoices;
const [usdcPayB, usdcPayC1, usdcPayC2] = usdcPayments.transfers;

const XLM_CAPTURED = '2026-12-15T09:11:13Z';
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
    ledger: xlmProof.checkpoint.ledger,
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
  {
    key: 'demo-xlm-a',
    token: 'demo-xlm-a',
    number: 1,
    asset: 'XLM' as AssetCode,
    profile: publicBrand,
    extras: baseExtras('4 Quay Wharf\nLiverpool', xlmA.dueStroops),
    client: 'demo-harbor',
    customer: 'Harbor Studio',
    dueDate: '2026-12-20',
    note: 'Equal-amount control invoice A (5 XLM). Same amount as INV-0002, different CAP-84 W-address.',
    items: [{ description: 'Brand identity retainer', quantity: 1, price: '5' }],
    dueStroops: xlmA.dueStroops,
    receivedStroops: '0',
    outstandingStroops: xlmA.dueStroops,
    overpaidStroops: '0',
    status: 'Awaiting',
    created: '2026-12-15T09:00:00Z',
    issued: '2026-12-15T09:05:00Z',
    id: xlmA.id,
    destination: xlmA.destination,
    afterLedger: xlmA.afterLedger,
    payments: [],
    version: null,
  },
  {
    key: 'demo-xlm-b',
    token: 'demo-xlm-b',
    number: 2,
    asset: 'XLM' as AssetCode,
    profile: publicBrand,
    extras: baseExtras('88 Market Street\nLondon', xlmB.dueStroops),
    client: 'demo-pine',
    customer: 'Pine & Co.',
    dueDate: '2026-12-29',
    note: 'Equal-amount invoice B (5 XLM). Cleared by its decoded CAP-84 invoice ID without a memo.',
    items: [{ description: 'Brand identity retainer', quantity: 1, price: '5' }],
    dueStroops: xlmB.dueStroops,
    receivedStroops: xlmB.receivedStroops,
    outstandingStroops: '0',
    overpaidStroops: '0',
    status: 'Paid',
    created: '2026-12-15T09:01:00Z',
    issued: '2026-12-15T09:05:30Z',
    id: xlmB.id,
    destination: xlmB.destination,
    afterLedger: xlmB.afterLedger,
    payments: [{
      eventId: xlmProof.payment.id,
      asset: 'XLM' as AssetCode,
      amount: '50000000',
      ledger: xlmProof.payment.ledger,
      txHash: xlmProof.payment.txHash,
      time: xlmProof.payment.ledgerClosedAt,
      payer: xlmProof.payer,
    }],
    version: null,
  },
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
  {
    eventId: xlmProof.payout.id,
    asset: 'XLM' as AssetCode,
    ledger: xlmProof.payout.ledger,
    txHash: xlmProof.payout.txHash,
    time: xlmProof.payout.ledgerClosedAt,
    amount: '50000000',
  },
];

export function demoWorkspace(origin: string) {
  return {
    demo: true,
    merchant: demoReceivers.XLM,
    receivers: demoReceivers,
    clients: demoClients,
    invoices: [...demoInvoices].reverse(),
    unmatched: [],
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
