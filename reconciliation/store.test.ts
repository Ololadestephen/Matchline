import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Address, Networks, StrKey, nativeToScVal } from '@stellar/stellar-sdk';
import receiptJson from '../evidence/receipt.json' with { type: 'json' };
import { invoice } from '../invoices.mjs';
import type { Checked, Extra, Pair, Transfer } from './domain.ts';
import { Store, type Snapshot } from './store.ts';

type ReceiptFixture = {
  invoices: Pair;
  event: Transfer;
};

const receipt = structuredClone(receiptJson) as ReceiptFixture;
const pair = structuredClone(receipt.invoices) as Pair;
const fixtureC: Extra = {
  ...invoice(pair.receiver, '18446744073709551615'),
  afterLedger: receipt.event.ledger,
};
const end = {
  ledger: receipt.event.ledger + 2,
  hash: 'a'.repeat(64),
  cursor: 'fixture',
};
const validLedger = receipt.event.ledger + 1;

function tempDb(t: { after(fn: () => void): void }): string {
  const directory = mkdtempSync(join(tmpdir(), 'matchline-store-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'store.sqlite');
}

function checked(id: string, ledger: number, amount: bigint, label: string, txLabel = label): Checked {
  const event = structuredClone(receipt.event) as Transfer;
  event.id = `fixture-${label}`;
  event.ledger = ledger;
  event.txHash = createHash('sha256').update(`fixture-transaction-${txLabel}`).digest('hex');
  event.value = nativeToScVal(
    { amount, to_muxed_id: BigInt(id) },
    { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } },
  ).toXdr('base64');
  return {
    event,
    tx: { status: 'SUCCESS', txHash: event.txHash, ledger: event.ledger },
  };
}

function realB(label = 'real-b'): Checked {
  const event = structuredClone(receipt.event) as Transfer;
  event.id = `fixture-${label}`;
  assert.ok(!('inSuccessfulContractCall' in event));
  return {
    event,
    tx: { status: 'SUCCESS', txHash: event.txHash, ledger: event.ledger },
  };
}

function row(snapshot: Snapshot, label: string) {
  const found = snapshot.invoices.find(invoice => invoice.label === label);
  assert.ok(found, `Missing invoice ${label}`);
  return found;
}

test('persists idempotent allocations across restart, exact payment, and overpayment', t => {
  const file = tempDb(t);
  const c30 = checked(fixtureC.id, validLedger, 30_000_000n, 'c-partial-30m');
  const batch = [realB(), c30, structuredClone(c30)];
  let store = new Store(file, pair, fixtureC);
  store.commit(store.point().revision, end, batch);

  let snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 2);
  assert.equal(row(snapshot, 'A').status, 'Awaiting');
  assert.equal(row(snapshot, 'A').receivedStroops, '0');
  assert.equal(row(snapshot, 'A').outstandingStroops, '50000000');
  assert.equal(row(snapshot, 'A').overpaidStroops, '0');
  assert.equal(row(snapshot, 'B').status, 'Paid');
  assert.equal(row(snapshot, 'B').receivedStroops, '50000000');
  assert.equal(row(snapshot, 'C').status, 'Partial');
  assert.equal(row(snapshot, 'C').receivedStroops, '30000000');
  assert.equal(row(snapshot, 'C').outstandingStroops, '20000000');
  store.close();

  const output = JSON.parse(
    execFileSync(process.execPath, [fileURLToPath(new URL('./cli.ts', import.meta.url)), 'status', file], {
      encoding: 'utf8',
    }),
  );
  assert.equal(output.state, 'saved');
  assert.deepEqual(output.invoices, snapshot.invoices);
  assert.deepEqual(output.events, snapshot.events);
  assert.deepEqual(output.checkpoint, snapshot.checkpoint);

  store = new Store(file, pair, fixtureC);
  const restarted = store.snapshot();
  assert.deepEqual(restarted, snapshot);
  store.commit(store.point().revision, end, batch);
  snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 2);
  assert.equal(row(snapshot, 'C').receivedStroops, '30000000');

  const c20 = checked(fixtureC.id, validLedger, 20_000_000n, 'c-exact-20m');
  const c1 = checked(fixtureC.id, validLedger, 1n, 'c-overpay-one-stroop');
  store.commit(store.point().revision, end, [c20, structuredClone(c20)]);
  snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 3);
  assert.equal(row(snapshot, 'C').status, 'Paid');
  assert.equal(row(snapshot, 'C').receivedStroops, '50000000');
  assert.equal(row(snapshot, 'C').outstandingStroops, '0');
  store.commit(store.point().revision, end, [c1]);
  snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 4);
  assert.equal(row(snapshot, 'C').receivedStroops, '50000001');
  assert.equal(row(snapshot, 'C').status, 'Overpaid');
  assert.equal(row(snapshot, 'C').outstandingStroops, '0');
  assert.equal(row(snapshot, 'C').overpaidStroops, '1');
  store.close();

  store = new Store(file, pair, fixtureC);
  assert.equal(row(store.snapshot(), 'C').receivedStroops, '50000001');
  store.close();
});

test('counts distinct invoices in one transaction and ledger and preserves amounts above 2^53', t => {
  const file = tempDb(t);
  const store = new Store(file, pair);
  const huge = 9_007_199_254_740_993n;
  const a = checked(pair.A.id, validLedger, huge, 'huge-a', 'same-transaction');
  const b = checked(pair.B.id, validLedger, 2n, 'small-b', 'same-transaction');
  assert.equal(a.event.txHash, b.event.txHash);
  assert.equal(a.event.ledger, b.event.ledger);

  store.commit(store.point().revision, end, [a, b]);
  const snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 2);
  assert.equal(row(snapshot, 'A').receivedStroops, huge.toString());
  assert.equal(row(snapshot, 'B').receivedStroops, '2');
  assert.equal(snapshot.events.find(event => event.invoiceId === pair.A.id)?.amount, huge.toString());
  store.close();
});

test('classifies wrong or unsuccessful events without credit and rejects wrong-network databases', t => {
  const otherPayer = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(8));
  const otherReceiver = StrKey.encodeContract(new Uint8Array(32).fill(9));
  const cases: { name: string; reason: string; make: () => Checked }[] = [
    {
      name: 'wrong-type',
      reason: 'wrong asset or event type',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'wrong-type');
        item.event.type = 'payment';
        return item;
      },
    },
    {
      name: 'wrong-asset',
      reason: 'wrong asset or event type',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'wrong-asset');
        item.event.contractId = otherReceiver;
        return item;
      },
    },
    {
      name: 'wrong-kind',
      reason: 'not a native transfer',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'wrong-kind');
        item.event.topic[0] = nativeToScVal('mint', { type: 'symbol' }).toXdr('base64');
        return item;
      },
    },
    {
      name: 'wrong-payer',
      reason: 'unsupported payer',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'wrong-payer');
        item.event.topic[1] = new Address(otherPayer).toScVal().toXdr('base64');
        return item;
      },
    },
    {
      name: 'wrong-recipient',
      reason: 'wrong receiver',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'wrong-recipient');
        item.event.topic[2] = new Address(otherReceiver).toScVal().toXdr('base64');
        return item;
      },
    },
    {
      name: 'unknown-id',
      reason: 'unknown muxed ID',
      make: () => checked('12345', validLedger, 1n, 'unknown-id'),
    },
    {
      name: 'missing-id',
      reason: 'missing muxed ID',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'missing-id');
        item.event.value = nativeToScVal(1n, { type: 'i128' }).toXdr('base64');
        return item;
      },
    },
    {
      name: 'negative-amount',
      reason: 'nonpositive amount',
      make: () => checked(pair.B.id, validLedger, -1n, 'negative-amount'),
    },
    {
      name: 'zero-amount',
      reason: 'nonpositive amount',
      make: () => checked(pair.B.id, validLedger, 0n, 'zero-amount'),
    },
    {
      name: 'precreation-c',
      reason: 'before invoice',
      make: () => checked(fixtureC.id, receipt.event.ledger, 1n, 'precreation-c'),
    },
    {
      name: 'failed-transaction',
      reason: 'failed transaction',
      make: () => {
        const item = checked(pair.B.id, validLedger, 1n, 'failed-transaction');
        item.tx.status = 'FAILED';
        return item;
      },
    },
  ];

  const file = tempDb(t);
  const store = new Store(file, pair, fixtureC);
  store.commit(
    store.point().revision,
    end,
    cases.map(entry => entry.make()),
  );
  const snapshot = store.snapshot();
  assert.equal(snapshot.events.length, cases.length);
  for (const entry of cases) {
    const record = snapshot.events.find(event => event.id === `fixture-${entry.name}`);
    assert.ok(record, `Missing event ${entry.name}`);
    assert.equal(record.reason, entry.reason, entry.name);
    assert.equal(record.invoiceId, null, entry.name);
    assert.equal(record.amount, null, entry.name);
  }
  for (const invoiceRow of snapshot.invoices) {
    assert.equal(invoiceRow.receivedStroops, '0', invoiceRow.label);
  }
  store.close();

  const wrongNetwork = { ...pair, network: Networks.PUBLIC };
  assert.throws(() => new Store(`${file}.wrong-network`, wrongNetwork), /Test SDF Network/);
});

test('rolls back the entire batch for unfinalized, mismatched, or conflicting events', t => {
  const file = tempDb(t);
  const store = new Store(file, pair);

  const validFirst = checked(pair.B.id, validLedger, 1n, 'rollback-valid-first');
  const notFound = checked(pair.A.id, validLedger, 1n, 'rollback-not-found');
  notFound.tx.status = 'NOT_FOUND';
  let before = store.point();
  assert.throws(() => store.commit(before.revision, end, [validFirst, notFound]), /not finalized/i);
  assert.deepEqual(store.point(), before);
  assert.equal(store.snapshot().events.length, 0);
  assert.equal(row(store.snapshot(), 'B').receivedStroops, '0');

  for (const mismatch of ['hash', 'ledger'] as const) {
    const item = checked(pair.B.id, validLedger, 1n, `rollback-${mismatch}-mismatch`);
    if (mismatch === 'hash') item.tx.txHash = '0'.repeat(64);
    else item.tx.ledger = item.event.ledger + 1;
    before = store.point();
    assert.throws(() => store.commit(before.revision, end, [validFirst, item]), /mismatch/i);
    assert.deepEqual(store.point(), before);
    assert.equal(store.snapshot().events.length, 0);
  }

  const original = checked(pair.B.id, validLedger, 1n, 'conflicting-original');
  store.commit(store.point().revision, end, [original]);
  before = store.point();
  const newValid = checked(pair.A.id, validLedger, 1n, 'conflicting-new-valid');
  const conflict = structuredClone(original);
  conflict.event.value = checked(pair.B.id, validLedger, 2n, 'conflicting-original-copy').event.value;
  assert.throws(() => store.commit(before.revision, end, [newValid, conflict]), /Conflicting event/);
  assert.deepEqual(store.point(), before);
  const snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 1);
  assert.equal(row(snapshot, 'A').receivedStroops, '0');
  assert.equal(row(snapshot, 'B').receivedStroops, '1');
  store.close();
});

test('stale revisions cannot write, and changed C or binding fails on reopen', t => {
  const file = tempDb(t);
  const store = new Store(file, pair, fixtureC);
  const revision = store.point().revision;
  store.stale(revision, 'fixture scan timeout');
  assert.throws(
    () => store.commit(revision, end, [checked(pair.B.id, validLedger, 1n, 'stale-write')]),
    /Concurrent scan/,
  );
  const point = store.point();
  assert.equal(point.error, 'fixture scan timeout');
  assert.equal(point.retries, 1);
  assert.equal(store.snapshot().events.length, 0);
  assert.equal(row(store.snapshot(), 'B').receivedStroops, '0');
  store.close();

  const changedC = { ...fixtureC, afterLedger: fixtureC.afterLedger + 1 };
  assert.throws(() => new Store(file, pair, changedC), /Conflicting invoice/);

  const otherReceiver = StrKey.encodeContract(new Uint8Array(32).fill(43));
  const rebound: Pair = {
    ...pair,
    receiver: otherReceiver,
    A: invoice(otherReceiver, pair.A.id),
    B: invoice(otherReceiver, pair.B.id),
  };
  assert.throws(() => new Store(file, rebound, fixtureC), /Wrong database binding/);
});
