import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import test from 'node:test';
import { server } from './http.ts';
import { Ledger } from './ledger.ts';
import { Platform } from './store.ts';

test('HTTPS proxy uses the canonical origin for checkout links and secure session cookies', async t => {
  const store = new Platform(':memory:');
  const origin = 'https://invoices.example.org';
  const app = server(new Ledger(store), origin);
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); store.db.close(); });
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const visit = (path: string, cookie = '', host = new URL(origin).host) =>
    new Promise<{ status?: number; headers: import('node:http').IncomingHttpHeaders; data: string }>((resolve, reject) => {
      const signup = path === '/api/signup';
      const req = request(url + path, { method: signup ? 'POST' : 'GET',
        headers: { host, origin, cookie, 'content-type': 'application/json' } }, res => {
        let data = '';
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data }));
      });
      req.on('error', reject);
      req.end(signup ? JSON.stringify({ name: 'Studio', login: 'studio', password: randomUUID() }) : undefined);
    });
  assert.equal((await visit('/healthz', '', 'localhost')).status, 403);
  assert.deepEqual(JSON.parse((await visit('/healthz')).data), { ok: true });
  const result = await visit('/api/signup');
  assert.equal(result.status, 200);
  const cookie = result.headers['set-cookie']![0];
  assert.match(cookie, /^__Host-matchline=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.equal(JSON.parse((await visit('/api/session', cookie.split(';')[0])).data).origin, origin);
  const checkout = await visit(`/pay/${'0'.repeat(48)}`);
  assert.equal(checkout.status, 200);
  assert.match(String(checkout.headers['x-robots-tag']), /noindex/);
  assert.ok(checkout.headers['strict-transport-security']);
  const homeWithQuery = await visit('/?utm_source=dorahacks');
  assert.equal(homeWithQuery.status, 200);
  assert.match(String(homeWithQuery.headers['content-type']), /text\/html/);
  const payWithQuery = await visit(`/pay/${'0'.repeat(48)}?ref=client`);
  assert.equal(payWithQuery.status, 200);
  assert.match(String(payWithQuery.headers['x-robots-tag']), /noindex/);
  const robots = await visit('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.data, /Disallow: \/pay\//);
  assert.equal((await visit('/missing-page')).status, 404);
});

test('HTTP: authenticated tenant comes from the session, not request data or checkout links', async t => {
  const store = new Platform(':memory:');
  const app = server(new Ledger(store));
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); store.db.close(); });
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const request = (path: string, cookie = '', input?: unknown, from = origin) => fetch(`${origin}/api/${path}`, {
    headers: { cookie, origin: from, 'content-type': 'application/json' },
    method: input ? 'POST' : 'GET', body: JSON.stringify(input),
  });
  const register = async (login: string) => {
    const result = await request('signup', '', { login, name: login, password: randomUUID() });
    assert.equal(result.status, 200);
    const cookie = result.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly; SameSite=Lax/);
    return cookie.split(';')[0];
  };
  assert.equal((await request('workspace')).status, 401);
  const a = await register('first'), b = await register('second');
  const workspace = await (await request('workspace', a)).json();
  assert.equal(workspace.merchant.name, 'first');
  assert.ok(!('verifier' in workspace.merchant));
  assert.equal((await request('profile', a, { name: 'North', preferredAsset: 'USDC' })).status, 200);
  assert.equal((await request('acknowledge', a, { ids: ['private'], read: true })).status, 200);
  const updated = await (await request('workspace', a)).json();
  assert.equal(updated.profile.preferredAsset, 'USDC');
  assert.deepEqual(updated.acknowledged, ['private']);
  const other = await (await request('workspace', b)).json();
  assert.equal(other.profile.name, 'second');
  assert.deepEqual(other.acknowledged, []);
  assert.equal((await request('refresh', a, { asset: 'USDC' })).status, 200);
  assert.equal((await request('refresh', a, { asset: 'USD' })).status, 400);
  const client = await (await request('clients', a, { name: 'Private' })).json();
  assert.equal((await request(`clients/${client.id}`, b, { merchant: workspace.merchant.id, name: 'Other' })).status, 404);
  assert.equal((await request('clients', a, { name: 'Bad origin' }, 'https://other.test')).status, 403);
  assert.deepEqual((await (await request('workspace', b)).json()).clients, []);
  assert.equal((await request(`pay/${'0'.repeat(48)}`, a)).status, 404);
  assert.equal((await request(`pay/${'0'.repeat(48)}?check=1`)).status, 404);
  assert.equal((await request('settlement', '', { receiver: 'unbound' })).status, 401);
  await request('logout', a, {});
  assert.equal((await request('workspace', a)).status, 401);
  assert.equal((await request('workspace', b)).status, 200);
});
