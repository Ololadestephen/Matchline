import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createDatabase, verifyDatabase } from './storage.ts';

process.umask(0o077);
const [action, directory, ...extra] = process.argv.slice(2);
const path = process.env.DATABASE_PATH;
assert.ok(path, 'Set DATABASE_PATH to the merchant SQLite file');
assert.ok(!extra.length && (action === 'backup' ? directory : !directory && ['init', 'check'].includes(action)),
  'Usage: npm run db -- init | check | backup DIRECTORY');
if (action === 'init') {
  await createDatabase(path);
  console.log('Initialized an empty merchant database.');
} else if (action === 'check') {
  verifyDatabase(path);
  console.log('Merchant database passed integrity and reference checks.');
} else {
  const snapshot = join(directory, `matchline-${new Date().toISOString().replaceAll(':', '-')}.sqlite`);
  await createDatabase(snapshot, path);
  console.log(`Verified snapshot: ${snapshot}`);
}
