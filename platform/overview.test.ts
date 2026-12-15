import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import { downloadCSV, overview } from './public/overview.js';

const today = '2026-01-31';
const now = Date.parse(`${today}T12:00:00Z`);
const merchant = { receiver: 'XLM fixture', stale: false };
const workspace = {
  merchant, receivers: { XLM: merchant, USDC: { receiver: 'USDC fixture', stale: true } },
  clients: [{ id: 'a', name: 'Current name' }],
};
const helpers = {
  esc: (s: string) => s.replaceAll('<', '&lt;'),
  money: (amount: bigint, asset: string) => `${amount} ${asset}`,
  icon: () => '', avatar: () => '', number: () => 'INV-0001',
  overdue: (b: { dueDate: string }) => b.dueDate < today,
  heading: (title: string, action: string) => title + action,
  link: (path: string) => `<a href="#${path}"></a>`, onboarding: () => 'Set up workspace',
  syncLine: (m: typeof merchant) => `${m.receiver} ${m.stale ? 'delayed' : 'checked'}`,
};

function invoice(due: bigint, dueDate = today, payments: { time: string; amount: string }[] = []) {
  const received = payments.reduce((n, p) => n + BigInt(p.amount), 0n);
  return {
    issued: '2025-01-01T00:00:00Z', dueDate, payments, client: 'a', customer: 'Original name',
    number: 1, key: 'first', status: 'Awaiting', dueStroops: String(due), receivedStroops: String(received),
    outstandingStroops: String(received > due ? 0n : due - received),
    overpaidStroops: String(received > due ? received - due : 0n),
  };
}

test('only issued invoices in one asset contribute; overpayment cannot cover another invoice', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const unit = 9007199254740993n;
  const payment = (n: bigint) => ({ time: today, amount: String(n) });
  const invoices = [
    { ...invoice(unit * 2n, today, [payment(unit * 4n)]), status: 'Overpaid' },
    { ...invoice(unit * 2n, '2026-01-30', [payment(unit)]), key: 'second', status: 'Partial' },
    { ...invoice(unit * 2n), issued: null, customer: 'Draft' },
    { ...invoice(22n, today, [payment(21n)]), asset: 'USDC', customer: 'Other asset' },
  ];
  const html = overview({ ...workspace, invoices }, helpers);
  assert.match(html, /XLM fixture checked/);
  assert.match(html, /Outstanding<\/span><strong>9007199254740993 XLM/);
  assert.match(html, /Received this month<\/span><strong>45035996273704965 XLM/);
  assert.match(html, /75%<\/strong>/);
  assert.match(html, /Review 18014398509481986 XLM in excess/);
  assert.doesNotMatch(html, /Other asset|Draft|Set up workspace|style=|data-status/);
  const usdc = overview({ ...workspace, invoices }, helpers, 'USDC', '7d');
  assert.match(usdc, /USDC fixture delayed/);
  assert.match(usdc, /value="USDC" selected/);
  assert.match(usdc, /value="7d" selected/);
  assert.match(usdc, /21 USDC/);
  assert.doesNotMatch(usdc, /Original name|\d XLM|XLM fixture/);
});

test('activity uses UTC calendar boundaries, not invoice dates or a rolling number of hours', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const times = ['2025-01-31', '2025-02-01', '2026-01-01', '2026-01-02', '2026-01-24',
    '2026-01-25', '2026-01-30T20:00:00-05:00', '2026-01-31'];
  const payments = times.map((time, i) => ({ time, amount: String(2 ** i) }));
  const state = { ...workspace, invoices: [invoice(300n, today, payments)] };
  for (const [period, expected] of [['7d', 224], ['30d', 248], ['12mo', 254]] as const) {
    const html = overview(state, helpers, 'XLM', period);
    assert.ok(html.includes(`class="ov-volume"><strong>${expected} XLM`));
    assert.match(html, /Received this month<\/span><strong>252 XLM/);
    assert.ok(html.includes(period === '12mo' ? 'Jan 2026 · 6 payments' : 'Jan 31 · 2 payments'));
  }
});

test('aging includes due today as current and groups balances by client ID, not historical name', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const invoices = [-1, 0, 1, 30, 31, 60, 61, 90, 91].map((days, i) => ({
    ...invoice(BigInt(i + 1), new Date(now - days * 86400000).toISOString().slice(0, 10)),
    key: String(i), client: i === 0 ? 'b' : 'a',
  }));
  const html = overview({ ...workspace, invoices }, helpers);
  for (const [label, total] of [['Current', 3], ['1–30 days', 7], ['31–60 days', 11], ['61–90 days', 15], ['91+ days', 9]]) {
    assert.ok(html.includes(`${label} <small>(${total === 9 ? 1 : 2})</small></span><b>${total} XLM`));
  }
  assert.match(html, /Current name<\/strong><small>8 open invoices.*?44 XLM.*?42 XLM overdue/s);
  assert.match(html, /Oldest overdue.*?#invoice\/8.*?91 days late/s);
  assert.match(html, /Due next.*?Due today.*?Due Feb 1/s);
});

test('empty states distinguish an unissued workspace from a quiet asset', () => {
  const draft = { ...invoice(2n), issued: null };
  const html = overview({ ...workspace, invoices: [draft] }, helpers);
  assert.match(html, /class="overview"/);
  assert.equal(html.match(/href="#new"/g)?.length, 1);
  assert.match(html, /Set up workspace/);
  assert.match(html, /No payments recorded/);
  assert.doesNotMatch(html, /0%<\/strong>/);
  const quiet = overview({ ...workspace, invoices: [invoice(2n)] }, helpers, 'USDC');
  assert.match(quiet, /No issued USDC invoices/);
  assert.doesNotMatch(quiet, /Set up workspace/);
});

test('CSV exports only issued rows in one asset, with exact decimals and no executable cells or checkout tokens', async t => {
  const invoices = [
    { ...invoice(9007199254740993n), profile: { prefix: 'SEA' }, customer: '\t=SUM(1,2)"', token: 'private' },
    { ...invoice(1n), customer: '@client\nname' },
    { ...invoice(2n), issued: null, customer: 'draft' },
    { ...invoice(3n), asset: 'USDC', customer: 'other' },
  ];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clicked = false;
  const anchor = { href: '', download: '', click() { clicked = true; } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => anchor } });
  t.after(() => Reflect.deleteProperty(globalThis, 'document'));
  downloadCSV({ ...workspace, invoices }, 'XLM');
  assert.ok(clicked);
  assert.equal(anchor.download, 'matchline-XLM-invoices.csv');
  const file = resolveObjectURL(anchor.href);
  assert.ok(file);
  const csv = await file.text();
  t.mock.timers.tick(1000);
  assert.equal(resolveObjectURL(anchor.href), undefined);
  assert.match(csv, /"SEA-0001","' =SUM\(1,2\)""","XLM"/);
  assert.match(csv, /"'@client name"/);
  assert.match(csv, /"900719925\.4740993"/);
  assert.match(csv, /"0\.0000001"/);
  assert.doesNotMatch(csv, /USDC|draft|private|other/);
});
