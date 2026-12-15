import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { server } from './http.ts';
import { Ledger } from './ledger.ts';
import { Platform } from './store.ts';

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
