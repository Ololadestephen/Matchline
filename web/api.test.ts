import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractBaseAddress, nativeToScVal } from '@stellar/stellar-sdk';
import demoC from '../evidence/invoice-c.json' with { type: 'json' };
import demoPair from '../evidence/invoices.json' with { type: 'json' };
import receiptB from '../evidence/receipt.json' with { type: 'json' };
import receiptC from '../evidence/receipt-c.json' with { type: 'json' };
import type { Pair, Transfer } from '../reconciliation/domain.ts';
import type { Read } from '../reconciliation/sync.ts';
import { Store } from '../reconciliation/store.ts';
import { app } from './server.ts';
import { parseAmount, Service } from './service.ts';

const pair = structuredClone(demoPair) as Pair;
const initialTip = receiptC.event.ledger + 5;
const initialOldest = pair.afterLedger - 1;
const ledgerHash = 'a'.repeat(64);

function terminalCursor(ledger: number) {
  return `${((BigInt(ledger + 1) << 32n) - 1n).toString().padStart(19, '0')}-4294967295`;
}

function eventId(ledger: number, index = 0) {
  return `${(BigInt(ledger) << 32n).toString().padStart(19, '0')}-${String(index).padStart(10, '0')}`;
}

function paymentEvent(invoiceId: string, amount: bigint, ledger: number, label: string): Transfer {
  const event = structuredClone(receiptC.event) as Transfer;
  event.id = eventId(ledger);
  event.ledger = ledger;
  event.ledgerClosedAt = new Date(Date.UTC(2026, 11, 14, 22, 0, 0)).toISOString();
  event.txHash = createHash('sha256').update(`offline-payment-${label}`).digest('hex');
  event.value = nativeToScVal(
    { amount, to_muxed_id: BigInt(invoiceId) },
    { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } },
  ).toXdr('base64');
  return event;
}

function makeRpc() {
  const state = {
    latestLedger: initialTip,
    oldestLedger: initialOldest,
    events: [structuredClone(receiptB.event) as Transfer, structuredClone(receiptC.event) as Transfer],
    txLedgers: new Map<string, number>([
      [receiptB.event.txHash, receiptB.event.ledger],
      [receiptC.event.txHash, receiptC.event.ledger],
    ]),
    fail: false,
  };
  const read: Read = async (method, params = {}) => {
    if (state.fail) throw new Error('offline RPC unavailable');
    switch (method) {
      case 'getNetwork':
        return { passphrase: pair.network, protocolVersion: 30 };
      case 'getHealth':
        return { status: 'healthy', latestLedger: state.latestLedger, oldestLedger: state.oldestLedger };
      case 'getLedgers': {
        const sequence = params.startLedger as number;
        return { ledgers: [{ sequence, hash: ledgerHash }] };
      }
      case 'getTransaction': {
        const txHash = params.hash as string;
        return { status: 'SUCCESS', txHash, ledger: state.txLedgers.get(txHash) };
      }
      case 'getEvents': {
        const start = params.startLedger as number;
        const end = params.endLedger as number;
        return {
          events: state.events.filter(event => event.ledger >= start && event.ledger < end).map(event => structuredClone(event)),
          cursor: terminalCursor(end - 1),
          oldestLedger: state.oldestLedger,
          latestLedger: state.latestLedger,
        };
      }
      default:
        throw new Error(`Unexpected method ${method}`);
    }
  };
  return {
    state,
    read,
    addPayment(invoiceId: string, amount: bigint, ledger: number, label: string) {
      const event = paymentEvent(invoiceId, amount, ledger, label);
      state.events.push(event);
      state.txLedgers.set(event.txHash, ledger);
      return event;
    },
  };
}

async function listen(server: Server) {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return address.port;
}

function closeServer(server: Server) {
  server.closeAllConnections();
  return new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
}

async function api(port: number, path: string, init?: RequestInit) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
  return { status: response.status, body: await response.json() };
}

function tempFile(t: { after(fn: () => void | Promise<void>): void }) {
  const directory = mkdtempSync(join(tmpdir(), 'matchline-web-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'api.sqlite');
}

test('parseAmount accepts canonical decimal XLM and rejects invalid input', () => {
  assert.equal(parseAmount('0.0000001'), 1n);
  assert.equal(parseAmount('900719925.4740993'), 9007199254740993n);
  for (const value of ['', '0', '0.0', '-1', '1e1', ' 1', '1 ', '1.00000001', 1, '922337203685.4775808']) {
    assert.throws(() => parseAmount(value));
  }
});

test('merchant API creates and reconciles invoices while public API remains scoped', async t => {
  const file = tempFile(t);
  const rpc = makeRpc();
  const store = new Store(file, pair, demoC.C);
  const service = new Service(store, true, { read: rpc.read });
  const merchantServer = app(service, 'merchant', 'http://127.0.0.1');
  const publicServer = app(service, 'public', 'http://127.0.0.1');
  const merchantPort = await listen(merchantServer);
  const publicPort = await listen(publicServer);
  let open = true;
  const closeAll = async () => {
    if (!open) return;
    open = false;
    await service.refresh().catch(() => {});
    await Promise.all([closeServer(merchantServer), closeServer(publicServer)]);
    store.close();
  };
  t.after(closeAll);

  const amount = '12.3456789';
  const post = (port: number, origin: string) =>
    api(port, '/api/invoices', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ label: 'Offline coffee', amount }),
    });
  const createdResponse = await post(merchantPort, `http://127.0.0.1:${merchantPort}`);
  assert.equal(createdResponse.status, 201);
  const created = createdResponse.body;
  assert.equal(created.label, 'Offline coffee');
  assert.equal(created.dueStroops, '123456789');
  assert.equal(created.receivedStroops, '0');
  assert.equal(created.afterLedger, initialTip);
  assert.ok(created.destination.startsWith('W'));
  assert.equal(extractBaseAddress(created.destination), pair.receiver);
  assert.ok(![pair.A.id, pair.B.id, demoC.C.id].includes(created.id));

  assert.equal((await post(merchantPort, `http://127.0.0.1:${merchantPort}`)).status, 409);
  assert.equal((await post(merchantPort, 'http://example.test')).status, 403);
  assert.equal((await post(publicPort, `http://127.0.0.1:${publicPort}`)).status, 403);

  const publicList = await api(publicPort, '/api/invoices');
  assert.equal(publicList.status, 200);
  assert.equal(publicList.body.demo, true);
  assert.equal(publicList.body.merchant, false);
  assert.deepEqual(
    publicList.body.invoices.map((row: { id: string }) => row.id).sort((a: string, b: string) => a.localeCompare(b)),
    [pair.A.id, pair.B.id, demoC.C.id].sort((a, b) => a.localeCompare(b)),
  );
  assert.ok(!publicList.body.invoices.some((row: { id: string }) => row.id === created.id));
  assert.deepEqual(publicList.body.unmatched, []);

  const publicB = await api(publicPort, `/api/invoices/${pair.B.id}`);
  assert.equal(publicB.status, 200);
  assert.equal(publicB.body.invoices.length, 1);
  assert.equal(publicB.body.invoices[0].id, pair.B.id);
  assert.equal(publicB.body.payments.length, 1);
  assert.equal(publicB.body.payments[0].invoiceId, pair.B.id);
  assert.equal(publicB.body.merchant, false);

  const publicCreated = await api(publicPort, `/api/invoices/${created.id}`);
  assert.equal(publicCreated.status, 200);
  assert.equal(publicCreated.body.invoices.length, 1);
  assert.equal(publicCreated.body.invoices[0].id, created.id);
  assert.equal(publicCreated.body.payments.length, 0);
  assert.equal(publicCreated.body.merchant, false);

  const missing = await api(publicPort, '/api/invoices/1');
  assert.equal(missing.status, 404);

  const paymentLedger = initialTip + 1;
  const payment = rpc.addPayment(created.id, BigInt(created.dueStroops), paymentLedger, created.id);
  rpc.state.latestLedger = initialTip + 3;
  const checked = await api(merchantPort, `/api/invoices/${created.id}?check=1`);
  assert.equal(checked.status, 200);
  assert.equal(checked.body.invoices.length, 1);
  assert.equal(checked.body.invoices[0].receivedStroops, created.dueStroops);
  assert.equal(checked.body.invoices[0].status, 'Paid');
  assert.equal(checked.body.invoices[0].outstandingStroops, '0');
  assert.equal(checked.body.payments.length, 1);
  assert.equal(checked.body.payments[0].id, payment.id);
  assert.equal(checked.body.payments[0].amount, created.dueStroops);
  assert.equal(typeof checked.body.payments[0].ledgerClosedAt, 'string');

  const paidBeforeStale = checked.body.invoices[0].receivedStroops;
  rpc.state.fail = true;
  const stalePost = await api(merchantPort, '/api/invoices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${merchantPort}` },
    body: JSON.stringify({ label: 'Blocked invoice', amount: '1' }),
  });
  assert.equal(stalePost.status, 503);
  assert.deepEqual(stalePost.body, { error: 'Synchronization unavailable' });
  const staleView = service.view('merchant');
  assert.equal(staleView.invoices.find(row => row.id === created.id)?.receivedStroops, paidBeforeStale);
  assert.equal(staleView.invoices.find(row => row.id === pair.B.id)?.receivedStroops, '50000000');
  assert.ok(!staleView.invoices.some(row => row.label === 'Blocked invoice'));

  await closeAll();
  const reopened = new Store(file, pair, demoC.C);
  const persisted = reopened.snapshot().invoices.find(row => row.id === created.id);
  assert.ok(persisted);
  assert.equal(persisted.dueStroops, '123456789');
  assert.equal(persisted.receivedStroops, created.dueStroops);
  assert.equal(persisted.status, 'Paid');
  assert.equal(persisted.afterLedger, initialTip);
  assert.equal(extractBaseAddress(persisted.destination), pair.receiver);
  reopened.close();
});

test('historical demo fallback is flagged but never written into the store', async t => {
  const rpc = makeRpc();
  rpc.state.fail = true;
  const store = new Store(':memory:', pair, demoC.C);
  const service = new Service(store, true, { read: rpc.read });
  const server = app(service, 'public', 'http://127.0.0.1');
  const port = await listen(server);
  t.after(async () => {
    await closeServer(server);
    store.close();
  });

  const response = await api(port, '/api/invoices?check=1');
  assert.equal(response.status, 200);
  assert.equal(response.body.source, 'historical');
  assert.equal(response.body.demo, true);
  assert.equal(response.body.invoices.length, 3);
  assert.equal(response.body.invoices.find((row: { label: string }) => row.label === 'B').receivedStroops, '50000000');
  assert.equal(response.body.invoices.find((row: { label: string }) => row.label === 'C').receivedStroops, '30000000');
  assert.equal(response.body.payments.length, 2);
  assert.ok(response.body.payments.every((event: { ledgerClosedAt?: string }) => typeof event.ledgerClosedAt === 'string'));

  const persisted = store.snapshot();
  assert.equal(persisted.events.length, 0);
  assert.equal(persisted.checkpoint.lastSuccess, null);
  for (const row of persisted.invoices) assert.equal(row.receivedStroops, '0', row.label);
});
