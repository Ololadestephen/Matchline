import assert from 'node:assert/strict';
import test from 'node:test';
import xlmMerchant from '../evidence/reconciliation-release.json' with { type: 'json' };
import usdcPayments from '../evidence/usdc-payments.json' with { type: 'json' };
import usdcPayout from '../evidence/usdc-payout.json' with { type: 'json' };
import { demoCheckout, demoWorkspace } from './demo.ts';
import { server } from './http.ts';
import { Ledger } from './ledger.ts';
import { Platform } from './store.ts';
import { activity, reminderText, unreadIds } from './public/activity.js';
import { merchantPanel } from './public/settlement.js';
import { receiptRows, reconciliation } from './public/overview.js';

test('demoWorkspace exposes real recorded XLM and USDC evidence without fabricating hashes', () => {
  const origin = 'https://matchline.example.test';
  const data = demoWorkspace(origin);
  assert.equal(data.demo, true);
  assert.equal(data.origin, origin);
  assert.equal(data.receivers.XLM.receiver, xlmMerchant.receiver);
  assert.equal(data.receivers.XLM.historical, true);
  assert.equal(data.receivers.USDC.receiver, usdcPayments.receiver);
  assert.equal(data.receivers.USDC.historical, true);
  assert.equal(data.invoices.length, 5);
  assert.equal(data.payouts.length, 1);

  const xlmPaid = data.invoices.find(b => b.key === 'demo-xlm-b');
  const xlmFirst = data.invoices.find(b => b.key === 'demo-xlm-a');
  const usdcMulti = data.invoices.find(b => b.key === 'demo-usdc-orbit');
  assert.ok(xlmPaid && xlmFirst && usdcMulti);
  assert.equal(xlmPaid.dueStroops, xlmFirst.dueStroops, 'equal-amount XLM pair');
  assert.notEqual(xlmPaid.destination, xlmFirst.destination, 'distinct CAP-84 W-addresses');
  assert.equal(xlmPaid.payments[0].txHash, xlmMerchant.events[0].event.txHash);
  assert.equal(xlmFirst.payments.length, 1);
  assert.equal(usdcMulti.payments.length, 2, 'two real partial USDC installments');
  assert.equal(usdcMulti.payments[0].amount, '30000000');
  assert.equal(usdcMulti.payments[1].amount, '20000000');
  assert.equal(xlmPaid.payments.length, 2);
  assert.equal(data.unmatched[0].muxedId, xlmMerchant.unknown.id);
  const { received, allocated, review, unexplained, outstanding } = reconciliation(data, 'XLM');
  assert.deepEqual([received, allocated, review, unexplained, outstanding], [110000000n, 100000000n, 10000000n, 0n, 0n]);
  const rows = receiptRows(data, 'XLM').slice(1);
  assert.deepEqual(rows.map(row => row.slice(10, 12)), xlmMerchant.events.map(({ event }) => [event.txHash, event.id]));
  assert.deepEqual(rows[3].slice(4, 7), ['1.0000000', '0.0000000', '1.0000000']);
  assert.ok(data.payouts.some(p => p.txHash === usdcPayout.event.txHash));
});

test('demoCheckout isolates each demo invoice and excludes private client or merchant fields', () => {
  const paid = demoCheckout('demo-xlm-b');
  assert.equal(paid.demo, true);
  assert.equal(paid.asset, 'XLM');
  assert.equal(paid.merchant.historical, true);
  assert.equal(paid.invoice.status, 'Paid');
  assert.equal(paid.invoice.payments[0].txHash, xlmMerchant.events[0].event.txHash);
  assert.ok(!('key' in paid.invoice) && !('client' in paid.invoice) && !('token' in paid.invoice));
  assert.ok(!JSON.stringify(paid).includes('finance@pine.demo.test'), 'private email excluded from checkout');
  assert.throws(() => demoCheckout('does-not-exist'), /Demo invoice not found/);
});

test('HTTP serves /demo, /demo/pay/:slug and read-only /api/demo endpoints without auth or DB state', async t => {
  const store = new Platform(':memory:');
  const app = server(new Ledger(store));
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); store.db.close(); });
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;

  const demoPage = await fetch(`${origin}/demo`);
  assert.equal(demoPage.status, 200);
  assert.match(demoPage.headers.get('content-type') ?? '', /text\/html/);

  const demoPayPage = await fetch(`${origin}/demo/pay/demo-xlm-b?ref=judge`);
  assert.equal(demoPayPage.status, 200);
  assert.match(demoPayPage.headers.get('x-robots-tag') ?? '', /noindex/);

  const demoApi = await fetch(`${origin}/api/demo`);
  assert.equal(demoApi.status, 200);
  const payload = await demoApi.json();
  assert.equal(payload.demo, true);
  assert.equal(payload.origin, origin);
  assert.equal(payload.invoices.length, 5);

  const demoPayApi = await fetch(`${origin}/api/demo/pay/demo-usdc-orbit`);
  assert.equal(demoPayApi.status, 200);
  const payPayload = await demoPayApi.json();
  assert.equal(payPayload.invoice.payments.length, 2);

  assert.equal((await fetch(`${origin}/api/demo/pay/unknown-slug`)).status, 404);
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM merchants').get()?.n, 0, 'demo never writes to SQLite');
});

test('demo activity and settlement views stay read-only and never flag historical captures as stale', () => {
  const data = demoWorkspace('https://matchline.example.test');
  const ids = unreadIds(data);
  assert.ok(!ids.some(id => id.startsWith('sync:')), 'historical snapshot never triggers stale sync alerts');

  const helpers = {
    esc: (v: unknown) => String(v),
    icon: () => '',
    avatar: () => '',
    heading: (t: string, a: string) => t + a,
    number: (b: { number: number }) => `INV-${String(b.number).padStart(4, '0')}`,
    money: (n: string, asset: string) => `${BigInt(n) / 10000000n} ${asset}`,
    copy: (v: string, l: string) => `<button data-copy="${v}">${l}</button>`,
    stale: () => false,
    overdue: () => true,
  };
  const html = activity(data, helpers, 'all');
  assert.doesNotMatch(html, /updates delayed|data-ack=|data-action="read-all"/i);

  const unpaid = data.invoices.find(b => b.key === 'demo-usdc-acme');
  assert.ok(unpaid);
  const reminder = reminderText(data, unpaid, helpers);
  assert.match(reminder, /https:\/\/matchline\.example\.test\/demo\/pay\/demo-usdc-acme/);

  const settlementHtml = merchantPanel({
    view: { ...data, asset: 'USDC', merchant: data.receivers.USDC },
    source: undefined, review: undefined, pending: undefined, progress: undefined, message: undefined, balance: undefined,
    esc: (v: unknown) => String(v),
    xlm: (n: string, asset = 'XLM') => `${BigInt(n) / 10000000n} ${asset}`,
    button: () => '<button data-wallet="bad"></button>',
    field: (k: string, v: unknown) => `<dt>${k}</dt><dd>${v}</dd>`,
  });
  assert.match(settlementHtml, /Recorded testnet settlement/);
  assert.match(settlementHtml, /10 USDC was collected/);
  assert.doesNotMatch(settlementHtml, /data-wallet=/, 'no live wallet signing buttons in read-only demo');
});

test('demo replay matches each Testnet checkpoint and credits no duplicates', () => {
  const { replay } = demoWorkspace('https://matchline.example.test');
  assert.equal(replay.length, xlmMerchant.steps.length + 1);
  for (const [i, step] of xlmMerchant.steps.entries()) {
    const frame = replay[i];
    assert.equal(frame.ledger, step.ledger);
    assert.equal(frame.eventId, xlmMerchant.events[i - 1]?.event.id ?? null);
    assert.equal(frame.receipts, i);
    assert.equal(frame.unexplained, '0');
    assert.equal(BigInt(frame.received), BigInt(frame.allocated) + BigInt(frame.review));
    assert.deepEqual(frame.invoices, step.invoices.map(({ id, status, receivedStroops, outstandingStroops }) =>
      ({ id, status, receivedStroops, outstandingStroops, overpaidStroops: '0' })));
  }
  assert.deepEqual(replay.at(-1), { ...replay.at(-2), duplicate: true, eventId: null });
  assert.equal(replay.at(-1)?.review, '10000000');
  assert.equal(replay.at(-1)?.outstanding, '0');
  assert.ok(!('replay' in demoCheckout('demo-xlm-b')));
});
