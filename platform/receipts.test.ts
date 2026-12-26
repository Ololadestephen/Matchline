import assert from 'node:assert/strict';
import test from 'node:test';
import settlement from '../evidence/settlement.json' with { type: 'json' };
import usdcProof from '../evidence/usdc-payments.json' with { type: 'json' };
import { assets } from './public/assets.js';
import {
  checkoutProofAside, invoiceProofSection, receiptCard,
  receiptsPage, receiptsResults, shortId, unmatchedCard,
} from './public/receipts.js';

// Offline presentation fixtures built only from the public historical identifiers
// in evidence/settlement.json and evidence/usdc-payments.json.
const [xlmMerchant] = settlement.merchants;
const [xlmA, xlmB] = xlmMerchant.invoices;
const [, usdcB, usdcC] = usdcProof.invoices;
const [usdcPayB, usdcPayC1, usdcPayC2] = usdcProof.transfers;

const esc = (text: unknown) => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const money = (stroops: string, asset = 'XLM') => {
  const n = BigInt(stroops);
  const frac = String(n % 10000000n).padStart(7, '0').replace(/0+$/, '');
  return `${(n / 10000000n).toLocaleString('en-US')}${frac ? '.' + frac : ''} ${asset}`;
};
const freshXlm = {
  id: xlmMerchant.workspace, name: 'Harbour Studio', asset: 'XLM',
  receiver: xlmMerchant.receiver, owner: xlmMerchant.owner,
  ledger: xlmMerchant.checkpoint.ledger, checked: new Date().toISOString(), stale: 0,
};
const freshUsdc = {
  id: usdcProof.workspace, name: 'Harbour Studio', asset: 'USDC',
  receiver: usdcProof.receiver, owner: usdcProof.owner,
  ledger: usdcProof.restart.ledger, checked: new Date().toISOString(), stale: 0,
};
const helpers = {
  esc,
  money,
  icon: (name: string) => `<i data-icon="${name}"></i>`,
  number: (b: { profile?: { prefix?: string }; number: number }) =>
    `${b.profile?.prefix || 'INV'}-${String(b.number).padStart(4, '0')}`,
  avatar: (name: string) => `<span>${esc(name[0])}</span>`,
  badge: (b: { status: string }) => `<span class="badge">${esc(b.status)}</span>`,
  code: (value: string, label = 'Copy') => `<code>${esc(value)}</code><button data-copy="${esc(value)}">${esc(label)}</button>`,
  heading: (title: string) => `<h1>${title}</h1>`,
  syncLine: (m: { asset?: string; ledger?: number }) => `<div class="sync">${m.asset ?? 'XLM'} ${m.ledger ?? ''}</div>`,
  searchBox: (label: string) => `<input id="search" placeholder="${esc(label)}">`,
  empty: (title: string, text: string, action = '') => `<div class="empty">${esc(title)}|${esc(text)}|${action}</div>`,
  link: (route: string, label: string) => `<a href="#${route}">${label}</a>`,
  totalsByAsset: (rows: Array<{ asset?: string; amount: string }>, key: 'amount') => {
    const assetsSeen = [...new Set(rows.map(r => r.asset ?? 'XLM'))];
    return assetsSeen.map(a => money(rows.filter(r => (r.asset ?? 'XLM') === a)
      .reduce((n, r) => n + BigInt(r[key]), 0n).toString(), a)).join(' · ');
  },
  receiver: (asset: string) => asset === 'USDC' ? freshUsdc : freshXlm,
};

const paidXlmTransfer = {
  eventId: xlmMerchant.payment.id,
  asset: 'XLM',
  amount: '50000000',
  ledger: xlmMerchant.payment.ledger,
  txHash: xlmMerchant.payment.txHash,
  time: xlmMerchant.payment.ledgerClosedAt,
  payer: xlmMerchant.payer,
};
const paidXlmBill = {
  key: 'bill-xlm-b',
  number: 2,
  asset: 'XLM',
  profile: { name: 'Harbour Studio', prefix: 'INV' },
  customer: 'Pine & Co.',
  issued: '2026-12-15T10:00:00Z',
  dueDate: '2026-12-30',
  id: xlmB.id,
  destination: xlmB.destination,
  dueStroops: '50000000',
  receivedStroops: '50000000',
  outstandingStroops: '0',
  overpaidStroops: '0',
  status: 'Paid',
  payments: [paidXlmTransfer],
};
const partialUsdcBill = {
  key: 'bill-usdc-c',
  number: 3,
  asset: 'USDC',
  profile: { name: 'Harbour Studio', prefix: 'INV' },
  customer: 'Orbit <Finance>',
  issued: '2026-12-15T16:40:00Z',
  dueDate: '2026-12-31',
  id: usdcC.id,
  destination: usdcC.destination,
  dueStroops: '50000000',
  receivedStroops: '30000000',
  outstandingStroops: '20000000',
  overpaidStroops: '0',
  status: 'Partial',
  payments: [{
    eventId: usdcPayC1.event.id,
    asset: 'USDC',
    amount: '30000000',
    ledger: usdcPayC1.event.ledger,
    txHash: usdcPayC1.event.txHash,
    time: usdcPayC1.event.ledgerClosedAt,
    payer: usdcProof.payer,
  }],
};

test('receiptCard shows who paid, what was paid, invoice ID and full verifiable Stellar proof', () => {
  const html = receiptCard(paidXlmTransfer, { bill: paidXlmBill, merchant: freshXlm }, helpers);
  assert.match(html, /5 XLM received/);
  assert.match(html, /Confirmed · Testnet/);
  assert.ok(html.includes(shortId(xlmMerchant.payer)), 'shortened payer shown without opening details');
  assert.ok(html.includes(xlmB.id), 'decoded CAP-84 invoice ID visible');
  assert.match(html, /Matched INV-0002 by its Stellar invoice ID\. No memo required/);
  assert.ok(html.includes(`https://stellar.expert/explorer/testnet/tx/${xlmMerchant.payment.txHash}`));
  assert.match(html, /Verify on Stellar/);
  assert.ok(html.includes(xlmMerchant.payer), 'full payer inside details');
  assert.ok(html.includes(xlmB.destination), 'full W-address inside details');
  assert.ok(html.includes(xlmMerchant.receiver), 'shared receiver contract inside details');
  assert.ok(html.includes(assets.XLM.contract), 'asset contract inside details');
  assert.ok(html.includes(xlmMerchant.payment.id), 'event ID inside details');
});

test('receiptCard supports payout history, USDC issuer details, multi-payment sequence and safe hash checks', () => {
  const payout = {
    eventId: xlmMerchant.payout.id,
    asset: 'XLM',
    amount: '50000000',
    ledger: xlmMerchant.payout.ledger,
    txHash: xlmMerchant.payout.txHash,
    time: xlmMerchant.payout.ledgerClosedAt,
  };
  const payoutHtml = receiptCard(payout, { payout: true, merchant: freshXlm }, helpers);
  assert.match(payoutHtml, /5 XLM collected/);
  assert.match(payoutHtml, /Payout · Testnet/);
  assert.ok(payoutHtml.includes(shortId(freshXlm.receiver)));
  assert.ok(payoutHtml.includes(shortId(freshXlm.owner)));
  assert.doesNotMatch(payoutHtml, /Paid by|Invoice address/);

  const usdcHtml = receiptCard(partialUsdcBill.payments[0], {
    bill: partialUsdcBill, merchant: freshUsdc, index: 0, total: 2,
  }, helpers);
  assert.match(usdcHtml, /Payment 1 of 2/);
  assert.ok(usdcHtml.includes(assets.USDC.issuer), 'USDC issuer present in Stellar proof');
  assert.ok(usdcHtml.includes(assets.USDC.contract));

  const badHash = receiptCard({ ...paidXlmTransfer, txHash: 'not-a-hash"><script>' }, { bill: paidXlmBill }, helpers);
  assert.doesNotMatch(badHash, /stellar\.expert|<script>/, 'invalid tx hashes never become explorer links or raw HTML');
});

test('invoiceProofSection distinguishes draft, awaiting, pending, stale, partial, paid and overpaid states honestly', () => {
  assert.equal(invoiceProofSection({ ...paidXlmBill, issued: null }, freshXlm, {}, helpers), '');

  const awaitingBill = {
    ...paidXlmBill, number: 1, id: xlmA.id, destination: xlmA.destination,
    receivedStroops: '0', outstandingStroops: '50000000', status: 'Awaiting', payments: [],
  };
  const awaiting = invoiceProofSection(awaitingBill, freshXlm, { stale: () => false }, helpers);
  assert.match(awaiting, /No confirmed payment yet/);
  assert.ok(awaiting.includes(xlmA.id));
  assert.doesNotMatch(awaiting, /Confirmed on Stellar testnet/);

  const pending = invoiceProofSection(awaitingBill, freshXlm, { pending: true, stale: () => false }, helpers);
  assert.match(pending, /Pending confirmation/);
  assert.match(pending, /Payment submitted\. Waiting for ledger confirmation/);

  const staleAwaiting = invoiceProofSection(awaitingBill, freshXlm, { stale: () => true }, helpers);
  assert.match(staleAwaiting, /Tracking delayed/);
  assert.match(staleAwaiting, /No verified payment up to ledger/);

  const partial = invoiceProofSection(partialUsdcBill, freshUsdc, { stale: () => false }, helpers);
  assert.match(partial, /3 USDC of 5 USDC received/);
  assert.match(partial, /2 USDC still owed/);
  assert.match(partial, /60%/);
  assert.doesNotMatch(partial, /style=/, 'CSP forbids inline style attributes');
  assert.match(partial, /Orbit &#60;Finance&#62;/, 'customer names are escaped');
  assert.doesNotMatch(partial, /<Finance>/);

  // Stale tracking on a paid invoice must preserve verified receipts while warning honestly.
  const stalePaid = invoiceProofSection(paidXlmBill, freshXlm, { stale: () => true }, helpers);
  assert.match(stalePaid, /Last verified · Tracking delayed/);
  assert.match(stalePaid, /Paid in full · 5 XLM/);
  assert.ok(stalePaid.includes(xlmMerchant.payment.txHash), 'verified receipt preserved while stale');

  // Huge BigInt amounts (> 2^53) stay exact with no precision loss.
  const hugePartial = invoiceProofSection({
    ...partialUsdcBill,
    dueStroops: '9007199254740994',
    receivedStroops: '4503599627370497',
    outstandingStroops: '4503599627370497',
    payments: [{ ...partialUsdcBill.payments[0], amount: '4503599627370497' }],
  }, freshUsdc, { stale: () => false }, helpers);
  assert.match(hugePartial, /50%/);
  assert.match(hugePartial, /450,359,962\.7370497 USDC/);

  const overpaid = invoiceProofSection({
    ...paidXlmBill,
    receivedStroops: '60000000',
    overpaidStroops: '10000000',
    status: 'Overpaid',
    payments: [paidXlmTransfer, { ...paidXlmTransfer, eventId: 'evt-2', amount: '10000000' }],
  }, freshXlm, { stale: () => false }, helpers);
  assert.match(overpaid, /Overpaid by 1 XLM/);
  assert.match(overpaid, /Payment 1 of 2/);
  assert.match(overpaid, /Payment 2 of 2/);
});

test('checkoutProofAside confirms paid and overpaid invoices without inviting another payment or leaking merchant links', () => {
  const paidAside = checkoutProofAside(paidXlmBill, freshXlm, { stale: () => false }, helpers);
  assert.match(paidAside, /Paid in full/);
  assert.match(paidAside, /do not pay again/i);
  assert.ok(paidAside.includes(shortId(xlmMerchant.payer)));
  assert.ok(paidAside.includes(xlmB.id));
  assert.ok(paidAside.includes(`https://stellar.expert/explorer/testnet/tx/${xlmMerchant.payment.txHash}`));
  assert.match(paidAside, /data-action="proof-jump"/);
  assert.match(paidAside, /Invoice address \(paid, do not resend\)/);
  assert.doesNotMatch(paidAside, /#invoice\/|#client\/|private@/);

  const overpaidAside = checkoutProofAside({
    ...paidXlmBill, receivedStroops: '55000000', overpaidStroops: '5000000', status: 'Overpaid',
  }, freshXlm, { stale: () => true }, helpers);
  assert.match(overpaidAside, /Excess received/);
  assert.match(overpaidAside, /Last verified at ledger/);
});

test('unmatchedCard labels the actual sent asset, warns on wrong-asset custody and escapes reasons', () => {
  const wrongAsset = unmatchedCard({
    eventId: 'evt-wrong',
    asset: 'USDC',
    sentAsset: 'XLM',
    amount: '30000000',
    reason: 'wrong asset <test>',
    ledger: 6265890,
    txHash: usdcPayB.event.txHash,
    time: usdcPayB.event.ledgerClosedAt,
    payer: usdcProof.payer,
  }, freshUsdc, helpers);
  assert.match(wrongAsset, /3 XLM sent/);
  assert.doesNotMatch(wrongAsset, /3 USDC sent/);
  assert.match(wrongAsset, /Unmatched · Not credited/);
  assert.match(wrongAsset, /wrong asset &#60;test&#62;/);
  assert.match(wrongAsset, /can only pay out USDC/);
  assert.match(wrongAsset, /may not be withdrawable/);

  const unknownAmount = unmatchedCard({
    eventId: 'evt-unk', asset: 'XLM', amount: null, reason: '', ledger: 100, txHash: 'bad', time: null, payer: null,
  }, freshXlm, helpers);
  assert.match(unknownAmount, /Amount unknown/);
  assert.doesNotMatch(unknownAmount, /stellar\.expert/);
});

test('receiptsPage and receiptsResults filter by asset, status and query and keep unmatched transfers separate', () => {
  const paidUsdcBill = {
    ...partialUsdcBill,
    key: 'bill-usdc-b',
    number: 4,
    customer: 'Bloom Agency',
    id: usdcB.id,
    destination: usdcB.destination,
    receivedStroops: '50000000',
    outstandingStroops: '0',
    status: 'Paid',
    payments: [
      {
        eventId: usdcPayC1.event.id, asset: 'USDC', amount: '30000000',
        ledger: usdcPayC1.event.ledger, txHash: usdcPayC1.event.txHash, time: usdcPayC1.event.ledgerClosedAt, payer: usdcProof.payer,
      },
      {
        eventId: usdcPayC2.event.id, asset: 'USDC', amount: '20000000',
        ledger: usdcPayC2.event.ledger, txHash: usdcPayC2.event.txHash, time: usdcPayC2.event.ledgerClosedAt, payer: usdcProof.payer,
      },
    ],
  };
  const state = {
    merchant: freshXlm,
    receivers: { XLM: freshXlm, USDC: freshUsdc },
    invoices: [paidXlmBill, partialUsdcBill, paidUsdcBill],
    unmatched: [{
      eventId: 'evt-unmatched', asset: 'USDC', sentAsset: 'XLM', amount: '10000000',
      reason: 'unknown invoice ID', ledger: 6265895, txHash: usdcPayB.event.txHash,
      time: usdcPayB.event.ledgerClosedAt, payer: usdcProof.payer,
    }],
  };

  const page = receiptsPage(state, helpers);
  assert.match(page, /Confirmed invoice payments · 4/);
  assert.match(page, /5 XLM · 8 USDC/, 'unmatched 1 XLM never added to confirmed totals');
  assert.match(page, /data-action="scroll-unmatched"/, 'jump uses button action, not a hash route');
  assert.doesNotMatch(page, /href="#unmatched-transfers"/);
  assert.match(page, /Unmatched transfers/);
  assert.match(page, /1 XLM sent/);

  const onlyUsdc = receiptsResults(state, helpers, '', 'USDC', 'All statuses');
  assert.match(onlyUsdc, /Bloom Agency/);
  assert.match(onlyUsdc, /Orbit &#60;Finance&#62;/);
  assert.doesNotMatch(onlyUsdc, /Pine &#38; Co\./);

  const onlyPartial = receiptsResults(state, helpers, '', 'All assets', 'Partial');
  assert.match(onlyPartial, /Orbit &#60;Finance&#62;/);
  assert.doesNotMatch(onlyPartial, /Bloom Agency|Pine/);

  const byTx = receiptsResults(state, helpers, xlmMerchant.payment.txHash.slice(0, 16), 'All assets', 'All statuses');
  assert.match(byTx, /Pine &#38; Co\./);
  assert.doesNotMatch(byTx, /Bloom Agency/);

  const noMatch = receiptsResults(state, helpers, 'nonexistent-query', 'All assets', 'All statuses');
  assert.match(noMatch, /No matching receipts/);
  assert.match(noMatch, /clear-filters/);

  const emptyState = receiptsPage({ ...state, invoices: [], unmatched: [] }, helpers);
  assert.match(emptyState, /No confirmed transfers/);
});
