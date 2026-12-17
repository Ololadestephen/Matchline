import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Platform } from './store.ts';
import { assets } from './public/assets.js';

test('testnet assets stay scoped to their own invoice, receiver, and public payment contract', async t => {
  const store = new Platform(':memory:');
  t.after(() => store.db.close());
  const id = store.identify(await store.authenticate({ login: 'tenant', name: 'Solo', password: randomUUID() }, true));
  const input = { client: '', name: 'Sample', dueDate: '2028-04-01', items: [
    { description: 'Artwork', price: '100.0000001', quantity: 2 },
  ] };
  assert.throws(() => store.saveDraft(id, { ...input, asset: 'USD' }), /Select XLM or USDC/);
  store.saveDraft(id, input);
  const { key } = store.saveDraft(id, { ...input, asset: 'USDC' });
  store.db.prepare("UPDATE usdc_receivers SET receiver='USDC fixture', ledger=11 WHERE id=?").run(id);
  store.db.prepare("UPDATE bills SET token='fixture',issued='2027-01-01' WHERE key=?").run(key);
  const view = store.checkout('fixture');
  assert.equal(view.invoice.dueStroops, '2000000002');
  assert.equal(view.sac, assets.USDC.contract);
  assert.equal(view.merchant.receiver, 'USDC fixture');
  assert.equal(store.merchant(id).receiver, null);
  assert.deepEqual(store.workspace(id).invoices.map(b => b.asset), ['USDC', 'XLM']);
  assert.ok(!('receivers' in view));
});

test('invoice identity and adjusted totals are snapshots; reviewed events do not alter receipts', async t => {
  const store = new Platform(':memory:');
  t.after(() => store.db.close());
  const id = store.identify(await store.authenticate({ login: 'studio', name: 'Studio', password: randomUUID() }, true));
  store.saveProfile(id, { name: 'North', prefix: 'NS', email: 'billing@example.test' });
  const { key } = store.saveDraft(id, {
    client: '', name: 'Sample', email: 'private@example.test', dueDate: '2028-04-01',
    items: [{ description: 'Work', quantity: 2, price: '10' }],
    extras: { discount: '10', tax: '5', interval: 'monthly', total: '1' },
  });
  store.db.prepare("UPDATE bills SET token='snapshot',issued='2027-01-01' WHERE key=?").run(key);
  const original = store.checkout('snapshot');
  store.saveProfile(id, { name: 'South', prefix: 'S' });
  assert.throws(() => store.acknowledge(id, { ids: ['notice', ''], read: true }), /activity ID/);
  assert.deepEqual(store.workspace(id).acknowledged, []);
  store.acknowledge(id, { ids: ['notice', 'notice'], read: true });
  assert.deepEqual(store.workspace(id).acknowledged, ['notice']);
  assert.deepEqual(store.checkout('snapshot'), original);
  assert.equal(original.invoice.dueStroops, '189000000');
  assert.equal(original.invoice.profile.prefix, 'NS');
  assert.equal(original.merchant.name, 'North');
  assert.doesNotMatch(JSON.stringify(original), /private@example|interval|monthly|South|notice/);
});

test('accounts start empty, isolate clients and drafts, and persist revocable sessions', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'matchline-store-'));
  const file = join(dir, 'test.sqlite');
  let store = new Platform(file);
  t.after(() => {
    store.db.close();
    rmSync(dir, { recursive: true });
  });
  const account = { name: 'North', login: 'north', password: randomUUID() };
  const session = await store.authenticate(account, true);
  const alice = store.identify(session);
  const bob = store.identify(await store.authenticate({ ...account, login: 'south', name: 'South' }, true));
  await assert.rejects(store.authenticate({ ...account, password: randomUUID() }, false), /Incorrect/);
  await assert.rejects(store.authenticate({ ...account, login: 'NORTH' }, true), /unavailable/);
  assert.deepEqual(store.workspace(alice).invoices, []);
  const client = store.saveClient(alice, { name: 'Studio', email: 'client@example.test' });
  const input = { client: client.id, dueDate: '2028-02-29', items: [
    { description: 'Print', price: '0.0000001', quantity: 2 },
    { description: 'Design', price: '900719925.4740993', quantity: 1 },
  ] };
  const draft = store.saveDraft(alice, input);
  assert.throws(() => store.saveDraft(bob, input), /Client not found/);
  assert.throws(() => store.saveClient(bob, { name: 'Other' }, client.id), /Client not found/);
  const other = store.saveClient(bob, { name: 'Studio' });
  assert.throws(() => store.saveDraft(bob, { ...input, client: other.id }, draft.key), /Draft not found/);
  assert.throws(() => store.saveDraft(alice, { ...input, dueDate: '2027-02-29' }), /Invalid/);
  assert.throws(() => store.checkout(draft.key), /not found/);
  store.db.close();
  store = new Platform(file);
  assert.equal(store.identify(session), alice);
  const view = store.workspace(alice);
  assert.equal(view.invoices[0].dueStroops, '9007199254740995');
  assert.equal(view.invoices[0].status, 'Draft');
  assert.equal(view.invoices[0].token, null);
  assert.deepEqual(store.workspace(bob).invoices, []);
  assert.ok(!JSON.stringify(store.workspace(bob)).includes(client.email));
  store.logout(session);
  assert.throws(() => store.identify(session), /Sign in/);
  const next = await store.authenticate(account, false);
  assert.equal(store.identify(next), alice);
  store.db.prepare('UPDATE sessions SET expires=0 WHERE merchant=?').run(alice);
  assert.throws(() => store.identify(next), /Sign in/);
});

test('client billing addresses migrate safely and never leak into checkouts without opt-in', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'matchline-clients-'));
  const file = join(dir, 'legacy.sqlite');
  t.after(() => rmSync(dir, { recursive: true }));

  // Seed a pre-migration workspace with offline dummy values.
  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE merchants(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL,
      receiver TEXT UNIQUE, owner TEXT, ledger INTEGER, hash TEXT, checked TEXT,
      stale INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE clients(merchant TEXT NOT NULL REFERENCES merchants(id), id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
      PRIMARY KEY(merchant,id)) STRICT;`);
  legacy.prepare('INSERT INTO merchants(id,name,login,salt,verifier) VALUES(?,?,?,?,?)')
    .run('m-legacy', 'Legacy Studio', 'legacy', 'salt', 'verifier');
  legacy.prepare('INSERT INTO clients(merchant,id,name,email) VALUES(?,?,?,?)')
    .run('m-legacy', 'c-legacy', 'Heritage Client', 'heritage@example.test');
  legacy.close();

  let store = new Platform(file);
  t.after(() => store.db.close());
  let client = store.workspace('m-legacy').clients[0];
  assert.equal(client.name, 'Heritage Client');
  assert.equal(client.email, 'heritage@example.test');
  assert.equal(client.billingAddress, '', 'legacy clients gain an empty address');
  store.db.close();

  // Migration is idempotent and values survive reopening.
  store = new Platform(file);
  store.saveClient('m-legacy', { name: 'Heritage Client', email: 'heritage@example.test', billingAddress: '1 Coast\r\nSuite 2' }, 'c-legacy');
  store.db.close();
  store = new Platform(file);
  client = store.workspace('m-legacy').clients[0];
  assert.equal(client.billingAddress, '1 Coast\nSuite 2', 'line endings normalized');

  // Validation: overlong, control characters, non-strings and null rejected.
  assert.throws(() => store.saveClient('m-legacy', { name: 'X', billingAddress: 'x'.repeat(301) }), /billing address/);
  assert.throws(() => store.saveClient('m-legacy', { name: 'X', billingAddress: 'a\u0001b' }), /billing address/);
  assert.throws(() => store.saveClient('m-legacy', { name: 'X', billingAddress: 42 }), /billing address/);
  assert.throws(() => store.saveClient('m-legacy', { name: 'X', billingAddress: null }), /billing address/);

  // Omitted field preserves, explicit empty string clears.
  const preserved = store.saveClient('m-legacy', { name: 'Heritage Renamed' }, 'c-legacy');
  assert.equal(preserved.billingAddress, '1 Coast\nSuite 2');
  const cleared = store.saveClient('m-legacy', { name: 'Heritage Renamed', billingAddress: '' }, 'c-legacy');
  assert.equal(cleared.billingAddress, '');
  assert.equal(store.workspace('m-legacy').clients[0].billingAddress, '');

  // New clients accept an address; cross-workspace edits rejected.
  const account = { name: 'Other', login: 'other', password: randomUUID() };
  const other = store.identify(await store.authenticate(account, true));
  assert.throws(() => store.saveClient(other, { name: 'X', billingAddress: '9 Lane' }, 'c-legacy'), /Client not found/);
  assert.equal(store.workspace('m-legacy').clients[0].billingAddress, '');
  const own = store.saveClient(other, { name: 'Own', billingAddress: '9 Lane' });
  assert.equal(own.billingAddress, '9 Lane');

  // A draft linked to a client with a saved address exposes nothing publicly without explicit extras.
  store.saveClient(other, { name: 'Own', billingAddress: '9 Lane\nFloor 2' }, own.id);
  const plain = store.saveDraft(other, {
    client: own.id, dueDate: '2028-04-01', items: [{ description: 'Work', quantity: 1, price: '10' }],
  });
  store.db.prepare("UPDATE bills SET token='plain-view',issued='2027-01-01' WHERE key=?").run(plain.key);
  const publicPlain = JSON.stringify(store.checkout('plain-view'));
  assert.doesNotMatch(publicPlain, /9 Lane/);
  assert.match(publicPlain, /"billingAddress":""/);

  // An explicitly copied address is an independent snapshot: client edits never rewrite it.
  const snapshotted = store.saveDraft(other, {
    client: own.id, dueDate: '2028-04-01', items: [{ description: 'Work', quantity: 1, price: '10' }],
    extras: { billingAddress: '9 Lane\nFloor 2' },
  });
  store.db.prepare("UPDATE bills SET token='snap-view',issued='2027-01-01' WHERE key=?").run(snapshotted.key);
  store.saveClient(other, { name: 'Own', email: 'newer@example.test', billingAddress: '88 Moved Avenue' }, own.id);
  const publicSnap = JSON.stringify(store.checkout('snap-view'));
  assert.match(publicSnap, /9 Lane\\nFloor 2/);
  assert.doesNotMatch(publicSnap, /88 Moved|newer@example\.test/);
  assert.doesNotMatch(JSON.stringify(store.checkout('plain-view')), /88 Moved|newer@example\.test/);
});
