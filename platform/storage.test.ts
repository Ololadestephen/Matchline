import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, statSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDatabase, databasePath } from './storage.ts';
import { Platform } from './store.ts';

test('hosted startup refuses missing storage; online backups restore drafts without reviving sessions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'matchline-snapshot-'));
  const file = join(dir, 'source.sqlite');
  const snapshot = join(dir, 'snapshot.sqlite');
  const env = { NODE_ENV: 'production', APP_ORIGIN: 'https://invoices.example.org', DATABASE_PATH: file };
  assert.equal(databasePath({}), 'merchants.sqlite');
  assert.throws(() => databasePath({ NODE_ENV: 'production' }), /APP_ORIGIN/);
  assert.throws(() => databasePath({ ...env, DATABASE_PATH: ':memory:' }), /absolute/);
  assert.throws(() => databasePath(env), /ENOENT/);
  await createDatabase(file);
  const live = new Platform(databasePath(env));
  t.after(() => {
    live.db.close();
    unlinkSync(file);
    unlinkSync(snapshot);
    rmdirSync(dir);
  });
  const account = { login: 'studio', name: 'Studio', password: randomUUID() };
  const session = await live.authenticate(account, true);
  const id = live.identify(session);
  const client = live.saveClient(id, { name: 'Example' });
  live.saveDraft(id, { client: client.id, dueDate: '2028-01-01',
    items: [{ description: 'Design', quantity: 2, price: '1.0000001' }] });
  await createDatabase(snapshot, file);
  await assert.rejects(createDatabase(file), /EEXIST/);
  await assert.rejects(createDatabase(snapshot, file), /EEXIST/);
  assert.equal(live.identify(session), id);
  assert.equal(statSync(snapshot).mode & 0o777, 0o600);
  const restored = new Platform(databasePath({ ...env, DATABASE_PATH: snapshot }));
  try {
    assert.throws(() => restored.identify(session), /Sign in/);
    assert.equal(restored.identify(await restored.authenticate(account, false)), id);
    assert.deepEqual(restored.workspace(id), live.workspace(id));
  } finally { restored.db.close(); }
});
