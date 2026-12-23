import assert from 'node:assert/strict';
import test from 'node:test';
import { Networks } from '@stellar/stellar-sdk';
import receiptJson from '../evidence/receipt.json' with { type: 'json' };
import type { Pair, Transfer } from './domain.ts';
import { Store } from './store.ts';
import { sync, type Read } from './sync.ts';

type ReceiptFixture = { invoices: Pair; event: Transfer };
type EventParams = {
  startLedger?: number;
  endLedger?: number;
  filters?: unknown;
  pagination?: { limit?: number; cursor?: string };
};
type EventPage = {
  events: Transfer[];
  cursor: string;
  oldestLedger: number;
  latestLedger: number;
};
type Harness = ReturnType<typeof makeRead>;

const receipt = structuredClone(receiptJson) as ReceiptFixture;
const pair = structuredClone(receipt.invoices) as Pair;
const fixtureEvent = structuredClone(receipt.event) as Transfer;
const firstLedger = pair.afterLedger + 1;
const tip = receipt.event.ledger + 1;
const hash = 'a'.repeat(64);
const otherHash = 'b'.repeat(64);

function through(ledger: number) {
  return `${((BigInt(ledger + 1) << 32n) - 1n).toString().padStart(19, '0')}-4294967295`;
}

function eventId(ledger: number, index = 0) {
  return `${(BigInt(ledger) << 32n).toString().padStart(19, '0')}-${String(index).padStart(10, '0')}`;
}

function cloneEvent(mutate: (event: Transfer) => void = () => {}) {
  const event = structuredClone(fixtureEvent);
  mutate(event);
  return event;
}

function makeRead() {
  const state = {
    passphrase: Networks.TESTNET,
    protocolVersion: 30,
    healthStatus: 'healthy',
    oldestLedger: pair.afterLedger - 1,
    latestLedger: tip,
    pageLatestLedger: tip,
    events: [cloneEvent()],
    statuses: ['SUCCESS'],
    hashFor: (_sequence: number) => hash,
    eventHandler: null as null | ((params: EventParams, call: number) => EventPage | Promise<EventPage>),
  };
  const calls = {
    events: [] as EventParams[],
    ledgers: [] as number[],
    transactions: [] as string[],
  };
  const read: Read = async (method, params = {}) => {
    switch (method) {
      case 'getNetwork':
        return { passphrase: state.passphrase, protocolVersion: state.protocolVersion };
      case 'getHealth':
        return {
          status: state.healthStatus,
          oldestLedger: state.oldestLedger,
          latestLedger: state.latestLedger,
        };
      case 'getLedgers': {
        const sequence = params.startLedger as number;
        calls.ledgers.push(sequence);
        return { ledgers: [{ sequence, hash: state.hashFor(sequence) }] };
      }
      case 'getTransaction': {
        const txHash = params.hash as string;
        calls.transactions.push(txHash);
        const status = state.statuses.length > 1 ? state.statuses.shift() : state.statuses[0];
        return { status, txHash, ledger: fixtureEvent.ledger };
      }
      case 'getEvents': {
        const eventParams = structuredClone(params) as EventParams;
        calls.events.push(eventParams);
        if (state.eventHandler) return state.eventHandler(eventParams, calls.events.length);
        const end = typeof eventParams.endLedger === 'number' ? eventParams.endLedger - 1 : state.latestLedger;
        return {
          events: structuredClone(state.events),
          cursor: through(end),
          oldestLedger: state.oldestLedger,
          latestLedger: state.pageLatestLedger,
        };
      }
      default:
        throw new Error(`Unexpected method ${method}`);
    }
  };
  return { read, state, calls };
}

function memoryStore() {
  return new Store(':memory:', pair);
}

function invoice(snapshot: ReturnType<Store['snapshot']>, label: string) {
  const found = snapshot.invoices.find(row => row.label === label);
  assert.ok(found);
  return found;
}

function assertCheckpointPreserved(store: Store, before: ReturnType<Store['point']>) {
  const after = store.point();
  assert.equal(after.ledger, before.ledger);
  assert.equal(after.hash, before.hash);
  assert.equal(after.cursor, before.cursor);
  assert.equal(after.lastSuccess, before.lastSuccess);
  assert.equal(after.retries, before.retries + 1);
  assert.ok(after.error);
}

async function syncedStore() {
  const harness = makeRead();
  const store = memoryStore();
  await sync(store, { read: harness.read });
  return { ...harness, store };
}

test('paginates by cursor without bounds, filters out-of-cutoff events, and caches transaction lookup', async () => {
  const harness = makeRead();
  const store = memoryStore();
  const first = cloneEvent();
  const second = cloneEvent(event => {
    event.id = `${fixtureEvent.id.split('-')[0]}-0000000001`;
  });
  const outside = cloneEvent(event => {
    event.ledger = tip + 1;
    event.id = eventId(tip + 1);
  });
  harness.state.pageLatestLedger = tip + 1;
  harness.state.eventHandler = (_params, call) => {
    if (call === 1) {
      return {
        events: [first],
        cursor: first.id,
        oldestLedger: pair.afterLedger - 1,
        latestLedger: tip + 1,
      };
    }
    return {
      events: [second, outside],
      cursor: through(tip + 1),
      oldestLedger: pair.afterLedger - 1,
      latestLedger: tip + 1,
    };
  };

  const result = await sync(store, { read: harness.read });
  assert.equal(result.eventsSeen, 2);
  assert.equal(harness.calls.events.length, 2);
  assert.equal(harness.calls.events[0].startLedger, firstLedger);
  assert.equal(harness.calls.events[0].endLedger, tip + 1);
  assert.equal(harness.calls.events[1].pagination?.cursor, first.id);
  assert.equal(harness.calls.events[1].startLedger, undefined);
  assert.equal(harness.calls.events[1].endLedger, undefined);
  assert.equal(harness.calls.transactions.length, 1);

  const snapshot = store.snapshot();
  assert.equal(snapshot.events.length, 2);
  assert.equal(invoice(snapshot, 'B').status, 'Overpaid');
  assert.equal(invoice(snapshot, 'B').receivedStroops, '100000000');
  assert.equal(snapshot.checkpoint.ledger, tip);
  assert.equal(snapshot.checkpoint.cursor, through(tip));
  assert.notEqual(snapshot.checkpoint.cursor, through(tip + 1));
  store.close();
});

test('retries unfinalized transactions, overlap and replay are idempotent, and FAILED never credits', async () => {
  const harness = makeRead();
  harness.state.statuses = ['NOT_FOUND', 'PENDING', 'SUCCESS'];
  const store = memoryStore();

  await assert.rejects(sync(store, { read: harness.read }), /not finalized/i);
  assert.equal(store.point().retries, 1);
  assert.equal(store.point().ledger, pair.afterLedger);
  assert.equal(invoice(store.snapshot(), 'B').receivedStroops, '0');
  await assert.rejects(sync(store, { read: harness.read }), /not finalized/i);
  assert.equal(store.point().retries, 2);
  assert.equal(store.point().ledger, pair.afterLedger);
  assert.equal(invoice(store.snapshot(), 'B').receivedStroops, '0');

  const firstSuccess = await sync(store, { read: harness.read });
  assert.equal(firstSuccess.startLedger, firstLedger);
  let point = store.point();
  assert.equal(point.error, null);
  assert.equal(point.retries, 0);
  assert.ok(point.lastSuccess);
  const firstSuccessAt = Date.parse(point.lastSuccess);
  let snapshot = store.snapshot();
  assert.equal(invoice(snapshot, 'B').status, 'Paid');
  assert.equal(invoice(snapshot, 'B').receivedStroops, '50000000');
  const paidInvoices = structuredClone(snapshot.invoices);
  const paidEvents = structuredClone(snapshot.events);

  const overlap = await sync(store, { read: harness.read });
  assert.equal(overlap.startLedger, tip - 1);
  assert.equal(overlap.eventsSeen, 1);
  snapshot = store.snapshot();
  assert.deepEqual(snapshot.invoices, paidInvoices);
  assert.deepEqual(snapshot.events, paidEvents);
  assert.ok(snapshot.checkpoint.lastSuccess);
  assert.ok(Date.parse(snapshot.checkpoint.lastSuccess) >= firstSuccessAt);

  const replay = await sync(store, { replay: true, read: harness.read });
  assert.equal(replay.startLedger, firstLedger);
  assert.equal(replay.eventsSeen, 1);
  snapshot = store.snapshot();
  assert.deepEqual(snapshot.invoices, paidInvoices);
  assert.deepEqual(snapshot.events, paidEvents);
  assert.ok(snapshot.checkpoint.lastSuccess);
  assert.ok(Date.parse(snapshot.checkpoint.lastSuccess) >= firstSuccessAt);
  store.close();

  const failedHarness = makeRead();
  failedHarness.state.statuses = ['FAILED'];
  const failedStore = memoryStore();
  await sync(failedStore, { read: failedHarness.read });
  const failedSnapshot = failedStore.snapshot();
  assert.equal(invoice(failedSnapshot, 'B').receivedStroops, '0');
  assert.equal(invoice(failedSnapshot, 'B').status, 'Awaiting');
  assert.equal(failedSnapshot.events[0].reason, 'failed transaction');
  failedStore.close();
});

test('scan failures preserve checkpoint, prior totals, success time, and cursor', async () => {
  async function expectFailure(
    name: string,
    mutate: (harness: Harness) => void,
    options: { replay?: boolean } = {},
    pattern: RegExp,
  ) {
    const { store, ...harness } = await syncedStore();
    const beforePoint = store.point();
    const beforeTotal = invoice(store.snapshot(), 'B').receivedStroops;
    mutate({ read: harness.read, state: harness.state, calls: harness.calls });
    await assert.rejects(
      sync(store, { replay: options.replay ?? false, read: harness.read }),
      pattern,
      name,
    );
    assertCheckpointPreserved(store, beforePoint);
    assert.equal(invoice(store.snapshot(), 'B').receivedStroops, beforeTotal, name);
    store.close();
  }

  await expectFailure(
    'expired retention',
    harness => {
      harness.state.oldestLedger = firstLedger + 1;
    },
    { replay: true },
    /retention gap/i,
  );

  await expectFailure(
    'timeout after first page',
    harness => {
      let page = 0;
      harness.state.eventHandler = () => {
        page += 1;
        if (page === 2) throw new Error('fixture timeout');
        return {
          events: [cloneEvent()],
          cursor: fixtureEvent.id,
          oldestLedger: pair.afterLedger - 1,
          latestLedger: tip,
        };
      };
    },
    {},
    /fixture timeout/,
  );

  await expectFailure(
    'stalled cursor',
    harness => {
      let page = 0;
      harness.state.eventHandler = () => {
        page += 1;
        return {
          events: page === 1 ? [cloneEvent()] : [],
          cursor: fixtureEvent.id,
          oldestLedger: pair.afterLedger - 1,
          latestLedger: tip,
        };
      };
    },
    {},
    /Stalled RPC cursor/,
  );

  await expectFailure(
    'partial cursor without events',
    harness => {
      harness.state.eventHandler = () => ({
        events: [],
        cursor: fixtureEvent.id,
        oldestLedger: pair.afterLedger - 1,
        latestLedger: tip,
      });
    },
    {},
    /Incomplete RPC cursor/,
  );

  await expectFailure(
    'wrong network',
    harness => {
      harness.state.passphrase = Networks.PUBLIC;
    },
    {},
    /Wrong Stellar network/,
  );

  await expectFailure(
    'tip regression',
    harness => {
      harness.state.latestLedger = tip - 1;
    },
    {},
    /Ledger reset/,
  );

  await expectFailure(
    'changed anchor',
    harness => {
      harness.state.hashFor = () => otherHash;
    },
    {},
    /Ledger history changed/,
  );

  await expectFailure(
    'disappearing B on replay',
    harness => {
      harness.state.events = [];
    },
    { replay: true },
    /Prior event missing/,
  );
});

test('a replaced testnet history cannot bootstrap the saved invoices', async () => {
  const h = makeRead();
  const store = memoryStore();
  const before = store.point();
  await assert.rejects(
    sync(store, { read: h.read, initialAnchor: { sequence: tip, hash: otherHash } }),
    /Bootstrap ledger history changed/,
  );
  assertCheckpointPreserved(store, before);
  assert.equal(h.calls.events.length, 0);
  store.close();
});

test('splits ranges over 10000 ledgers without skips and aborts if the anchor changes during scan', async () => {
  const harness = makeRead();
  harness.state.events = [];
  harness.state.latestLedger = firstLedger + 10001;
  harness.state.pageLatestLedger = firstLedger + 10001;
  harness.state.oldestLedger = firstLedger;
  const store = memoryStore();

  const result = await sync(store, { read: harness.read });
  assert.equal(result.throughLedger, firstLedger + 10001);
  assert.equal(harness.calls.events.length, 2);
  assert.equal(harness.calls.events[0].startLedger, firstLedger);
  assert.equal(harness.calls.events[0].endLedger, firstLedger + 10000);
  assert.equal(harness.calls.events[1].startLedger, firstLedger + 10000);
  assert.equal(harness.calls.events[1].endLedger, firstLedger + 10002);
  assert.equal(harness.calls.events[1].startLedger, harness.calls.events[0].endLedger);
  assert.equal(harness.calls.transactions.length, 0);
  store.close();

  const changing = makeRead();
  changing.state.events = [];
  let tipReads = 0;
  changing.state.hashFor = sequence => {
    if (sequence === tip) tipReads += 1;
    return sequence === tip && tipReads === 2 ? otherHash : hash;
  };
  const changingStore = memoryStore();
  const before = changingStore.point();
  await assert.rejects(sync(changingStore, { read: changing.read }), /during scan/);
  assertCheckpointPreserved(changingStore, before);
  assert.equal(changingStore.snapshot().events.length, 0);
  changingStore.close();
});
