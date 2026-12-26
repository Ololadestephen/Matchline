import test from 'node:test';
import assert from 'node:assert/strict';
import { analyticsConfig } from './analytics.ts';
import { server } from './http.ts';
import { Platform } from './store.ts';
import { Ledger } from './ledger.ts';

const token = 'phc_' + 'a'.repeat(32);
test('PostHog requires a public project token and explicit Cloud region', () => {
  for (const [key, region] of [['', 'us'], [token, ''], [token, 'other'], ['phx_' + token, 'eu'], [token + '"', 'us']]) {
    assert.equal(analyticsConfig({ POSTHOG_PROJECT_TOKEN: key, POSTHOG_REGION: region }), undefined);
  }
  for (const region of ['us', 'eu']) {
    assert.equal(analyticsConfig({ POSTHOG_PROJECT_TOKEN: token, POSTHOG_REGION: region })?.host,
      `https://${region}.i.posthog.com`);
  }
});

test('only home and demo receive analytics configuration and CSP permissions', async t => {
  const store = new Platform(':memory:');
  const config = analyticsConfig({ POSTHOG_PROJECT_TOKEN: token, POSTHOG_REGION: 'eu' });
  const app = server(new Ledger(store), undefined, config);
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.close(); store.db.close(); });
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  for (const path of ['/?utm_source=x', '/demo', '/demo/pay/demo-xlm-a', '/pay/' + 'a'.repeat(48), '/api/demo']) {
    const response: Response = await fetch(`http://127.0.0.1:${address.port}${path}`);
    assert.equal(response.status, 200);
    const allowed = path === '/demo' || path.startsWith('/?');
    assert.equal((await response.text()).includes(token), allowed);
    assert.equal(response.headers.get('content-security-policy')?.includes('https://eu.i.posthog.com'), allowed);
  }
});
