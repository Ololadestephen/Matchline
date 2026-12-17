import assert from 'node:assert/strict';
import test from 'node:test';
import { clientAccount } from './public/clients.js';

const overdue = (bill: { dueDate: string }) => bill.dueDate < '2028-01-15';

function bill(key: string, fields: Record<string, unknown>) {
  return {
    key, client: 'c1', customer: 'Original Name', number: 1, status: 'Awaiting',
    issued: '2027-01-01T00:00:00Z', dueDate: '2028-02-01', asset: 'XLM',
    dueStroops: '0', receivedStroops: '0', outstandingStroops: '0', overpaidStroops: '0',
    payments: [], ...fields,
  } as Record<string, unknown>;
}
const payment = (ledger: number, eventId: string, amount: string, txHash = 'same-hash') =>
  ({ ledger, eventId, amount, txHash, time: '2028-01-01T00:00:00Z', payer: 'G', asset: 'XLM' });

test('client balances stay exact per asset and group by client ID, not names', () => {
  const invoices = [
    bill('first', {
      dueStroops: '9007199254740993', receivedStroops: '3', outstandingStroops: '9007199254740990',
      dueDate: '2028-01-01', customer: 'Renamed Since',
      payments: [payment(8, 'evt-b', '1'), payment(8, 'evt-a', '2')],
    }),
    bill('second', {
      dueStroops: '10', receivedStroops: '15', outstandingStroops: '0', overpaidStroops: '5',
      dueDate: '2028-01-10', payments: [payment(9, 'evt-c', '15')],
    }),
    bill('third', {
      asset: 'USDC', dueStroops: '40', receivedStroops: '10', outstandingStroops: '30',
      dueDate: '2028-03-01', payments: [{ ...payment(7, 'evt-d', '10', 'other-hash'), asset: 'USDC' }],
    }),
    bill('draft', { issued: null, dueStroops: '99', outstandingStroops: '99' }),
    bill('other-client', { client: 'c2', dueStroops: '777', outstandingStroops: '777', dueDate: '2028-01-01' }),
  ];
  const before = JSON.stringify(invoices);
  const account = clientAccount(invoices, 'c1', overdue);

  const [xlm, usdc] = account.balances;
  assert.equal(xlm.asset, 'XLM');
  assert.equal(xlm.invoiced, 9007199254741003n);
  assert.equal(xlm.received, 18n);
  assert.equal(xlm.outstanding, 9007199254740990n);
  assert.equal(xlm.late, 9007199254740990n);
  assert.equal(xlm.excess, 5n);
  assert.equal(usdc.asset, 'USDC');
  assert.equal(usdc.invoiced, 40n);
  assert.equal(usdc.received, 10n);
  assert.equal(usdc.outstanding, 30n);
  assert.equal(usdc.late, 0n);
  assert.equal(usdc.excess, 0n);
  assert.equal(account.balances.length, 2, 'no zero rows for unused assets');

  // Payment ordering: ledger first, then event ID descending within one ledger; hashes never merged.
  assert.deepEqual(account.payments.map(({ payment: p }: { payment: { eventId: string } }) => p.eventId), ['evt-c', 'evt-b', 'evt-a', 'evt-d']);
  assert.equal(account.payments.length, 4);
  assert.equal(account.payments[0].bill.key, 'second');

  // Open invoices sort by due date; drafts and zero balances excluded; other clients ignored everywhere.
  assert.deepEqual(account.open.map((b: { key: string }) => b.key), ['first', 'third']);
  assert.deepEqual(account.bills.map((b: { key: string }) => b.key), ['first', 'second', 'third', 'draft'], 'drafts stay in history');
  assert.ok(!account.bills.some((b: { key: string }) => b.key === 'other-client'));
  assert.equal(JSON.stringify(invoices), before, 'inputs are never mutated');

  // An assetless invoice is XLM; grouping is by client ID even when the name changed.
  const legacy = clientAccount([bill('legacy', { asset: undefined, dueStroops: '5', outstandingStroops: '5' })], 'c1', overdue);
  assert.equal(legacy.balances[0].asset, 'XLM');
  const renamed = clientAccount(invoices.map(b => ({ ...b, customer: 'Completely Different' })), 'c1', overdue);
  assert.equal(renamed.balances[0].invoiced, 9007199254741003n);
});

test('a client without issued invoices has no payments, reminders or balance rows', () => {
  const account = clientAccount([bill('draft', { issued: null, dueStroops: '10' })], 'c1', overdue);
  assert.deepEqual(account.payments, []);
  assert.deepEqual(account.open, []);
  assert.deepEqual(account.balances, []);
  assert.equal(account.bills.length, 1, 'drafts still appear in history');

  const empty = clientAccount([], 'missing', overdue);
  assert.deepEqual(empty, { bills: [], open: [], payments: [], balances: [] });
});
