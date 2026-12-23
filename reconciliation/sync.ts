import assert from 'node:assert/strict';
import { Address, Networks, nativeToScVal } from '@stellar/stellar-sdk';
import { assets } from '../platform/public/assets.js';
import { rpc } from '../rpc.mjs';
import type { AssetCode, Checked, Confirmation, Transfer } from './domain.ts';
import type { Store } from './store.ts';

export type Read = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
export type Anchor = { sequence: number; hash: string };
type Health = { status: string; latestLedger: number; oldestLedger: number };
type Page = { events: Transfer[]; cursor: string; oldestLedger: number; latestLedger: number };

export async function testnetHead(read: Read = rpc) {
  const network = (await read('getNetwork')) as { passphrase: string; protocolVersion: number };
  assert.equal(network.passphrase, Networks.TESTNET, 'Wrong Stellar network');
  assert.ok(network.protocolVersion >= 30, 'Protocol 30 required');
  const h = (await read('getHealth')) as Health;
  assert.ok(
    h.status === 'healthy' &&
      Number.isSafeInteger(h.oldestLedger) &&
      Number.isSafeInteger(h.latestLedger) &&
      h.oldestLedger > 0 &&
      h.latestLedger >= h.oldestLedger,
    'Unhealthy RPC',
  );
  return h;
}

export async function ledgerHash(read: Read, sequence: number) {
  const data = (await read('getLedgers', { startLedger: sequence, pagination: { limit: 1 } })) as {
    ledgers: { sequence: number; hash: string }[];
  };
  const row = data.ledgers[0];
  assert.equal(row?.sequence, sequence, 'Missing ledger anchor');
  assert.match(row.hash, /^[0-9a-f]{64}$/);
  return row.hash;
}

// v30 max cursor: TOID = ledger << 32 | max transaction/operation, then max event index.
function through(ledger: number) {
  return ((BigInt(ledger) << 32n) | 0xffffffffn).toString().padStart(19, '0') + '-4294967295';
}

function buildFilters(receiver: string, asset: AssetCode, owner?: string) {
  const transfer = nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64');
  const contract = new Address(receiver).toScVal().toXdr('base64');
  const name = nativeToScVal(assets[asset].topic).toXdr('base64');
  const topics = [[transfer, '*', contract, name]];
  const filters = [{ type: 'contract', contractIds: [assets[asset].contract], topics }];
  if (owner) {
    topics.push([transfer, contract, new Address(owner).toScVal().toXdr('base64'), name]);
    // Merchant-only exception feed: the other supported asset sent to this exact receiver.
    const other = assets[asset === 'XLM' ? 'USDC' : 'XLM'];
    filters.push({ type: 'contract', contractIds: [other.contract],
      topics: [[transfer, '*', contract, nativeToScVal(other.topic).toXdr('base64')]] });
  }
  return { contract, filters };
}

function assertPageRange(p: Page, start: number, end: number, cursor: string) {
  assert.ok(
    Number.isSafeInteger(p.oldestLedger) &&
      p.oldestLedger <= start &&
      Number.isSafeInteger(p.latestLedger) &&
      p.latestLedger >= end,
    'Incomplete RPC range',
  );
  assert.match(p.cursor, /^\d{19}-\d{10}$/);
  assert.ok(p.cursor > cursor, 'Stalled RPC cursor');
}

function assertEventOrder(e: Transfer, start: number, latestLedger: number, previous: string, cursor: string) {
  assert.match(e.id, /^\d{19}-\d{10}$/);
  assert.ok(e.id >= previous && e.id <= cursor, 'Unordered event page');
  assert.ok(
    Number.isSafeInteger(e.ledger) &&
      e.ledger >= start &&
      e.ledger <= latestLedger &&
      Number(BigInt(e.id.split('-')[0]) >> 32n) === e.ledger,
    'Invalid event ledger',
  );
}

async function scanWindow(read: Read, receiver: string, start: number, end: number, asset: AssetCode, owner?: string) {
  const { contract, filters } = buildFilters(receiver, asset, owner);
  const events: Transfer[] = [];
  let cursor = '';
  const limit = 100;
  // Cursor requests cannot include ledger bounds. Keep the original inclusive end locally.
  for (;;) {
    const params = cursor
      ? { filters, pagination: { limit, cursor } }
      : { startLedger: start, endLedger: end + 1, filters, pagination: { limit } };
    const p = (await read('getEvents', params)) as Page;
    assertPageRange(p, start, end, cursor);
    let previous = cursor;
    for (const e of p.events) {
      assertEventOrder(e, start, p.latestLedger, previous, p.cursor);
      previous = e.id;
      if (owner && e.topic[2] !== contract && e.topic[1] !== contract) continue;
      if (e.ledger <= end) events.push(e);
    }
    if (p.cursor >= through(end)) return events;
    assert.ok(p.events.length > 0 && p.cursor === previous, 'Incomplete RPC cursor');
    cursor = p.cursor;
  }
}

export async function confirmedTransfers(
  read: Read, receiver: string, start: number, tip: number, owner?: string, asset: AssetCode = 'XLM',
) {
  const checked: Checked[] = [];
  const confirmed = new Map<string, Confirmation>();
  for (let lo = start; lo <= tip; lo += 10000) {
    const events = await scanWindow(read, receiver, lo, Math.min(lo + 9999, tip), asset, owner);
    for (const event of events) {
      assert.match(event.txHash, /^[0-9a-f]{64}$/);
      let tx = confirmed.get(event.txHash);
      if (!tx) {
        const r = (await read('getTransaction', { hash: event.txHash })) as Confirmation;
        tx = { status: r.status, ledger: r.ledger, txHash: r.txHash };
        confirmed.set(event.txHash, tx);
      }
      checked.push({ event, tx });
    }
  }
  return checked;
}

export async function sync(
  store: Store,
  { replay = false, read = rpc as Read, initialAnchor }: { replay?: boolean; read?: Read; initialAnchor?: Anchor } = {},
) {
  const point = store.point();
  try {
    const { oldestLedger, latestLedger: tip } = await testnetHead(read);
    const first = store.pair.afterLedger + 1;
    assert.ok(
      tip >= point.ledger && tip >= first && store.rows().every(row => row.afterLedger <= tip),
      'Ledger reset or invoice boundary not yet closed',
    );
    const start = replay ? first : Math.max(first, point.ledger - 1);
    assert.ok(start >= oldestLedger, 'RPC retention gap; cannot skip ledgers');
    if (point.hash) {
      assert.equal(point.cursor, through(point.ledger), 'Invalid checkpoint cursor');
      assert.equal(await ledgerHash(read, point.ledger), point.hash, 'Ledger history changed');
    } else if (initialAnchor) {
      assert.ok(initialAnchor.sequence >= start && initialAnchor.sequence <= tip, 'Bootstrap anchor outside scan');
      assert.equal(await ledgerHash(read, initialAnchor.sequence), initialAnchor.hash, 'Bootstrap ledger history changed');
    }
    const anchor = await ledgerHash(read, tip);
    const checked = await confirmedTransfers(read, store.pair.receiver, start, tip);
    const seen = new Set(checked.map(x => x.event.id));
    for (const e of store.snapshot().events) {
      if (e.ledger >= start) assert.ok(seen.has(e.id), 'Prior event missing from RPC replay');
    }
    assert.equal(await ledgerHash(read, tip), anchor, 'Ledger history changed during scan');
    store.commit(point.revision, { ledger: tip, hash: anchor, cursor: through(tip) }, checked);
    return { startLedger: start, throughLedger: tip, eventsSeen: checked.length };
  } catch (err) {
    store.stale(point.revision, err instanceof Error ? err.message : 'RPC scan failed');
    throw err;
  }
}
