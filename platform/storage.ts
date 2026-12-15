import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { closeSync, linkSync, openSync, statSync, unlinkSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { Platform } from './store.ts';

export function verifyDatabase(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get()?.quick_check, 'ok', 'SQLite integrity check failed');
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined, 'Invalid SQLite references');
    for (const table of ['merchants', 'sessions', 'clients', 'bills', 'transfers']) {
      db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get();
    }
  } finally {
    db.close();
  }
}

export function databasePath(env: NodeJS.ProcessEnv, argument?: string) {
  assert.ok(!argument || !env.DATABASE_PATH, 'Use DATABASE_PATH or the positional database path, not both');
  const path = argument ?? env.DATABASE_PATH ?? 'merchants.sqlite';
  assert.ok(path, 'Database path is empty');
  if (env.NODE_ENV === 'production' || env.APP_ORIGIN) {
    assert.ok(env.APP_ORIGIN, 'Hosted mode requires APP_ORIGIN');
    assert.ok(isAbsolute(path), 'Hosted mode requires an absolute persistent database path');
    // A missing volume must not silently replace all merchant data with an empty database.
    assert.ok(statSync(path).isFile(), 'Expected an initialized database file');
    verifyDatabase(path);
  }
  return path;
}

export async function createDatabase(destination: string, source?: string) {
  const temp = `${destination}.${randomUUID()}.tmp`;
  closeSync(openSync(temp, 'wx', 0o600));
  try {
    if (source) {
      const original = new DatabaseSync(source, { readOnly: true });
      try { await backup(original, temp); }
      finally { original.close(); }
      // Only the new copy is modified. A restore must not revive old logins.
      const copy = new DatabaseSync(temp);
      try { copy.exec('UPDATE sessions SET expires=0'); }
      finally { copy.close(); }
    } else {
      new Platform(temp).db.close();
    }
    verifyDatabase(temp);
    // Publish only a complete database; link fails if the destination already exists.
    linkSync(temp, destination);
  } finally {
    unlinkSync(temp);
  }
}
