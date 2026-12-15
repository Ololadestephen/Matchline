import assert from 'node:assert/strict';
import test from 'node:test';
import evidence from '../evidence/settlement.json' with { type: 'json' };
import { activity, reminder, unreadIds } from './public/activity.js';

// Offline presentation fixtures. Only the payment and payout evidence below
// comes from the historical settlement capture.
const esc = (value: unknown) => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const helpers = {
  esc, icon: () => '', avatar: () => '',
  heading: (title: string, action: string) => title + action,
  number: (b: typeof bill) => `${b.profile.prefix}-${b.number}`,
  money: (n: string, asset: string) => `${BigInt(n) / 10000000n}.${n.slice(-7).padStart(7, '0')} ${asset}`,
  copy: (value: string, label: string) => `<button data-copy="${esc(value)}">${label}</button>`,
  stale: (m: typeof linked) => m.stale,
  overdue: () => true,
};
const linked = { receiver: 'fixture', stale: 0, checked: new Date().toISOString(), ledger: 35 };
const state = {
  origin: 'https://example.test', merchant: { name: 'Studio' },
  receivers: { XLM: linked, USDC: { ...linked, stale: 1 } },
};
const bill = {
  key: 'one', customer: 'Kai <img>', number: 12, profile: { prefix: 'SEA', name: 'Coast & Co' },
  issued: '2025-01-01', dueDate: '2025-02-01', token: 'private-link',
  dueStroops: '9007199254740994', receivedStroops: '1', outstandingStroops: '9007199254740993',
  overpaidStroops: '0', payments: [],
};

test('read state survives polling, not changed balances; exceptions stay actionable after review', () => {
  const workspace = { ...state, invoices: [bill], unmatched: [{
    asset: 'USDC', eventId: 'one', reason: 'unknown <ID>', ledger: 35, amount: null, payer: null, time: null,
  }] };
  const acknowledged = unreadIds(workspace);
  assert.equal(new Set(acknowledged).size, 3);
  assert.ok(acknowledged.every(id => id.length <= 180 && !id.includes(bill.token)));
  const reviewed = { ...workspace, acknowledged };
  assert.deepEqual(unreadIds(reviewed), []);
  const html = activity(reviewed, helpers, 'attention');
  assert.equal(html.match(/data-unack=/g)?.length, 3);
  assert.match(html, /Partial · Overdue/);
  assert.match(html, /USDC updates delayed/);
  assert.match(html, /Amount unknown/);
  assert.match(html, /unknown &#60;ID&#62;/);
  const excess = { ...bill, receivedStroops: '9007199254740995', outstandingStroops: '0', overpaidStroops: '1' };
  const changed = { ...reviewed, invoices: [excess] };
  assert.equal(unreadIds(changed).length, 1);
  assert.match(activity(changed, helpers, 'attention'), /0\.0000001 XLM excess/);
  assert.equal(reminder(state, excess, helpers), '');
});

test('only fresh, unpaid issued invoices expose the exact reminder, with escaped preview and copy value', () => {
  const html = reminder(state, bill, helpers);
  assert.match(html, /Hi Kai &#60;img&#62;/);
  assert.match(html, /Coast &#38; Co: invoice SEA-12/);
  assert.match(html, /900719925\.4740993 XLM on Stellar testnet only/);
  assert.match(html, /https:\/\/example.test\/pay\/private-link/);
  assert.match(html, /data-copy=/);
  assert.doesNotMatch(html, /<img>|mailto:|style=/);
  for (const patch of [{ issued: null }, { token: null }, { outstandingStroops: '0' }, { asset: 'USDC' }]) {
    assert.equal(reminder(state, { ...bill, ...patch }, helpers), '');
  }
  const fresh = { ...state, receivers: { XLM: { ...linked, stale: 1 }, USDC: linked } };
  const reminders = activity({ ...fresh, invoices: [bill, { ...bill, key: 'two', asset: 'USDC', token: 'second' }] }, helpers, 'reminders');
  assert.match(reminders, /900719925\.4740993 USDC on Stellar testnet/);
  assert.doesNotMatch(reminders, /private-link/);
});

test('upcoming alerts start a week before the due date; drafts and unlinked assets stay quiet', () => {
  const due = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const future = { ...bill, receivedStroops: '0', outstandingStroops: bill.dueStroops, dueDate: due(8) };
  const workspace = { ...state, receivers: { XLM: linked, USDC: null }, invoices: [future, { ...bill, issued: null }] };
  assert.deepEqual(unreadIds(workspace), []);
  assert.match(activity(workspace, helpers, 'reminders'), /Copy reminder/);
  const upcoming = { ...workspace, invoices: [{ ...future, dueDate: due(7) }] };
  assert.equal(unreadIds(upcoming).length, 1);
  assert.match(activity(upcoming, helpers, 'attention'), /Due soon/);
  assert.equal(unreadIds({ ...upcoming, acknowledged: unreadIds(upcoming), invoices: [{ ...future, dueDate: due(-1) }] }).length, 1);
});

test('wrong-asset evidence labels the deposit, not the receiver currency', () => {
  const html = activity({ ...state, invoices: [], unmatched: [{
    asset: 'USDC', sentAsset: 'XLM', amount: '30000000', reason: 'wrong asset', eventId: 'fixture', ledger: 35,
  }] }, helpers, 'payments');
  assert.match(html, /3\.0000000 XLM/);
  assert.doesNotMatch(html, /3\.0000000 USDC/);
  assert.match(html, /can only pay out USDC/);
});

test('payments show separate receipt and payout evidence, not checkout links', () => {
  const { receiver, owner, payment, payout, payer, invoices } = evidence.merchants[0];
  const transfer = (event: typeof payment) => ({
    ...event, eventId: event.id, time: event.ledgerClosedAt, amount: '50000000',
  });
  const workspace = {
    ...state, receivers: { XLM: { ...linked, receiver, owner } },
    invoices: [{ ...bill, ...invoices[1], payments: [{ ...transfer(payment), payer }] }],
    payouts: [transfer(payout)],
  };
  assert.equal(unreadIds(workspace).length, 2);
  const html = activity(workspace, helpers, 'payments');
  assert.match(html, /Owner payout/);
  for (const event of [payment, payout]) {
    assert.ok(html.includes(`https://stellar.expert/explorer/testnet/tx/${event.txHash}`));
    assert.ok(html.includes(event.id));
  }
  assert.ok(html.includes(invoices[1].id));
  assert.doesNotMatch(html, /private-link|data-copy=/);
});
