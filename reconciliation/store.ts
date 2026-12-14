import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { invoice, validatePair } from '../invoices.mjs';
import { balance, classify, type Checked, type Extra, type Pair, type Row } from './domain.ts';

export type Point = {
  ledger: number;
  hash: string | null;
  cursor: string | null;
  lastSuccess: string | null;
  retries: number;
  error: string | null;
  revision: number;
};
export type End = { ledger: number; hash: string; cursor: string };
export type EventRecord = {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  invoiceId: string | null;
  amount: string | null;
  reason: string | null;
};
export type Snapshot = {
  checkpoint: Point;
  invoices: ReturnType<typeof balance>[];
  events: EventRecord[];
};

type SqlRow = Record<string, unknown>;

function requiredString(value: unknown, column: string): string {
  if (typeof value !== 'string') throw TypeError(`Expected text column ${column}`);
  return value;
}

function optionalString(value: unknown, column: string): string | null {
  if (value !== null && typeof value !== 'string') throw TypeError(`Expected nullable text column ${column}`);
  return value;
}

function requiredInteger(value: unknown, column: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw TypeError(`Expected integer column ${column}`);
  return value;
}

function pointFrom(row: SqlRow | undefined): Point {
  assert.ok(row, 'Missing checkpoint');
  return {
    ledger: requiredInteger(row.ledger, 'ledger'),
    hash: optionalString(row.hash, 'hash'),
    cursor: optionalString(row.cursor, 'cursor'),
    lastSuccess: optionalString(row.lastSuccess, 'lastSuccess'),
    retries: requiredInteger(row.retries, 'retries'),
    error: optionalString(row.error, 'error'),
    revision: requiredInteger(row.revision, 'revision'),
  };
}

function invoiceFrom(row: SqlRow): Row {
  return {
    label: requiredString(row.label, 'label'),
    id: requiredString(row.id, 'id'),
    destination: requiredString(row.destination, 'destination'),
    afterLedger: requiredInteger(row.afterLedger, 'afterLedger'),
    dueStroops: requiredString(row.dueStroops, 'dueStroops'),
    receivedStroops: requiredString(row.receivedStroops, 'receivedStroops'),
  };
}

function eventFrom(row: SqlRow): EventRecord {
  return {
    id: requiredString(row.id, 'id'),
    ledger: requiredInteger(row.ledger, 'ledger'),
    ledgerClosedAt: requiredString(row.ledgerClosedAt, 'ledgerClosedAt'),
    txHash: requiredString(row.txHash, 'txHash'),
    invoiceId: optionalString(row.invoiceId, 'invoiceId'),
    amount: optionalString(row.amount, 'amount'),
    reason: optionalString(row.reason, 'reason'),
  };
}

function readPoint(db: DatabaseSync): Point {
  return pointFrom(db.prepare('SELECT ledger,hash,cursor,lastSuccess,retries,error,revision FROM checkpoint').get());
}

function readRows(db: DatabaseSync): Row[] {
  return db
    .prepare('SELECT * FROM invoices ORDER BY rowid')
    .all()
    .map(row => invoiceFrom(row));
}

function snapshotRows(db: DatabaseSync): Snapshot {
  return {
    checkpoint: readPoint(db),
    invoices: readRows(db).map(balance),
    events: db
      .prepare("SELECT id,ledger,json_extract(raw,'$.ledgerClosedAt') AS ledgerClosedAt,txHash,invoiceId,amount,reason FROM events ORDER BY ledger,id")
      .all()
      .map(row => eventFrom(row)),
  };
}

export class Store {
  private readonly db: DatabaseSync;
  readonly pair: Pair;

  constructor(file: string, pair: Pair, extra?: Extra) {
    validatePair(pair);
    this.pair = structuredClone(pair);
    this.db = new DatabaseSync(file);
    try {
      this.db.exec(`PRAGMA busy_timeout=3000;
CREATE TABLE IF NOT EXISTS checkpoint (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  network TEXT NOT NULL,
  receiver TEXT NOT NULL,
  payer TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  hash TEXT,
  cursor TEXT,
  lastSuccess TEXT,
  retries INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  revision INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS invoices (
  label TEXT PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  destination TEXT UNIQUE NOT NULL,
  afterLedger INTEGER NOT NULL,
  dueStroops TEXT NOT NULL,
  receivedStroops TEXT NOT NULL DEFAULT '0'
) STRICT;
CREATE TABLE IF NOT EXISTS events (
  network TEXT NOT NULL,
  id TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  txHash TEXT NOT NULL,
  invoiceId TEXT REFERENCES invoices(id),
  amount TEXT,
  reason TEXT,
  raw TEXT NOT NULL,
  PRIMARY KEY(network,id)
) STRICT;`);
      this.atomic(() => {
        const { network, receiver, payer, afterLedger } = pair;
        this.db
          .prepare('INSERT OR IGNORE INTO checkpoint(singleton,network,receiver,payer,ledger) VALUES(1,?,?,?,?)')
          .run(network, receiver, payer, afterLedger);
        assert.ok(
          this.db.prepare('SELECT 1 FROM checkpoint WHERE network=? AND receiver=? AND payer=?').get(network, receiver, payer),
          'Wrong database binding',
        );
        const seed = (label: string, row: Extra) => {
          const { afterLedger: boundary, ...base } = row;
          assert.deepEqual(base, invoice(receiver, base.id));
          assert.ok(Number.isSafeInteger(boundary) && boundary >= afterLedger);
          const old = this.db
            .prepare('SELECT id,destination,dueStroops,afterLedger FROM invoices WHERE label=?')
            .get(label);
          if (old) {
            assert.deepEqual(
              {
                id: requiredString(old.id, 'id'),
                destination: requiredString(old.destination, 'destination'),
                dueStroops: requiredString(old.dueStroops, 'dueStroops'),
                afterLedger: requiredInteger(old.afterLedger, 'afterLedger'),
              },
              row,
              'Conflicting invoice',
            );
            return;
          }
          assert.ok(boundary >= this.point().ledger, 'Cannot backdate invoice');
          this.db
            .prepare('INSERT INTO invoices(label,id,destination,afterLedger,dueStroops) VALUES(?,?,?,?,?)')
            .run(label, row.id, row.destination, boundary, row.dueStroops);
          this.db.exec('UPDATE checkpoint SET revision=revision+1');
        };
        seed('A', { ...pair.A, afterLedger });
        seed('B', { ...pair.B, afterLedger });
        if (extra) seed('C', extra);
      });
    } catch (err) {
      this.close();
      throw err;
    }
  }

  private atomic<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    this.db.close();
  }

  point(): Point {
    return readPoint(this.db);
  }

  rows(): Row[] {
    return readRows(this.db);
  }

  snapshot(): Snapshot {
    return this.atomic(() => snapshotRows(this.db));
  }

  stale(revision: number, error: string) {
    this.db
      .prepare('UPDATE checkpoint SET error=?,retries=retries+1,revision=revision+1 WHERE revision=?')
      .run(error, revision);
  }

  createInvoice(label: string, stroops: bigint, revision: number) {
    return this.atomic(() => {
      const point = this.point();
      assert.ok(point.revision === revision && point.hash && !point.error, 'Refresh required');
      assert.ok(
        label === label.trim() && label.length > 0 && label.length <= 48 && !/[\u0000-\u001f\u007f]/.test(label),
        'Invalid label',
      );
      assert.ok(stroops > 0n && stroops <= 9223372036854775807n, 'Invalid amount');
      if (this.db.prepare('SELECT 1 FROM invoices WHERE label=? COLLATE NOCASE').get(label)) {
        throw new Error('Label already exists');
      }
      const row = {
        ...invoice(this.pair.receiver),
        label,
        dueStroops: stroops.toString(),
        afterLedger: point.ledger,
        receivedStroops: '0',
      };
      this.db
        .prepare('INSERT INTO invoices(label,id,destination,afterLedger,dueStroops) VALUES(?,?,?,?,?)')
        .run(row.label, row.id, row.destination, row.afterLedger, row.dueStroops);
      this.db.exec('UPDATE checkpoint SET revision=revision+1');
      return balance(row);
    });
  }

  commit(revision: number, end: End, checked: Checked[]) {
    this.atomic(() => {
      const point = this.point();
      assert.equal(point.revision, revision, 'Concurrent scan');
      assert.ok(end.ledger >= point.ledger && Number.isSafeInteger(end.ledger));
      assert.match(end.hash, /^[0-9a-f]{64}$/);
      assert.ok(end.cursor);
      const rows = this.rows();
      for (const item of checked) {
        const e = item.event;
        assert.ok(e.ledger <= end.ledger && e.ledger > this.pair.afterLedger);
        const result = classify(this.pair, rows, item);
        const match = typeof result === 'string' ? null : result;
        const old = this.db.prepare('SELECT raw,reason FROM events WHERE network=? AND id=?').get(this.pair.network, e.id);
        const reason = typeof result === 'string' ? result : null;
        if (old) {
          assert.deepEqual(JSON.parse(requiredString(old.raw, 'raw')), e, 'Conflicting event');
          assert.equal(optionalString(old.reason, 'reason'), reason);
          continue;
        }
        this.db
          .prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?)')
          .run(
            this.pair.network,
            e.id,
            e.ledger,
            e.txHash,
            match?.id ?? null,
            match?.amount.toString() ?? null,
            reason,
            JSON.stringify(e),
          );
        if (match) {
          const row = rows.find(r => r.id === match.id);
          assert.ok(row);
          row.receivedStroops = (BigInt(row.receivedStroops) + match.amount).toString();
          this.db.prepare('UPDATE invoices SET receivedStroops=? WHERE id=?').run(row.receivedStroops, row.id);
        }
      }
      this.db
        .prepare(
          'UPDATE checkpoint SET ledger=?,hash=?,cursor=?,lastSuccess=?,error=NULL,retries=0,revision=revision+1',
        )
        .run(end.ledger, end.hash, end.cursor, new Date().toISOString());
    });
  }
}

export function savedSnapshot(file: string): Snapshot {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=3000; BEGIN');
    const snapshot = snapshotRows(db);
    db.exec('COMMIT');
    return snapshot;
  } finally {
    db.close();
  }
}
