import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { analyticsConfig } from './platform/analytics.ts';
import { Platform } from './platform/store.ts';
import { Ledger } from './platform/ledger.ts';
import { server } from './platform/http.ts';

const store = new Platform(':memory:');
const config = analyticsConfig({ POSTHOG_PROJECT_TOKEN: 'phc_' + 'a'.repeat(32), POSTHOG_REGION: 'us' });
const app = server(new Ledger(store), undefined, config);
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + app.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(6000);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    if (new URL(req.url()).origin === origin) return route.continue();
    requests.push(req);
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const captured = name => page.waitForRequest(req => req.url().startsWith(config.host) && req.postDataJSON()?.event === name);
  await page.goto(origin + '/?utm_source=x&token=untrusted');
  await click('Decline');
  await page.reload();
  await click('Analytics preferences');
  assert.equal(requests.length, 0);
  await Promise.all([captured('$pageview'), click('Allow')]);
  await Promise.all([captured('demo_opened'), page.goto(origin + '/demo')]);
  await Promise.all([captured('replay_started'), click('Replay payments')]);
  await Promise.all([captured('replay_completed'), click('Check')]);
  await click('Check');
  await click('Close');
  await page.goto(origin + '/#signup');
  await page.fill('[name=name]', 'Private workspace');
  await page.fill('[name=login]', 'privateuser');
  await page.fill('[name=password]', crypto.randomUUID());
  await Promise.all([captured('workspace_created'), click('Create workspace')]);
  await page.goto(origin + '/demo/pay/demo-xlm-a');
  await page.waitForSelector('h1');
  assert.equal(await page.locator('.analytics-choice').count(), 0);
  const before = requests.length;
  await page.goto(origin + '/pay/' + 'b'.repeat(48));
  await page.getByText('Invoice unavailable', { exact: true }).waitFor();
  assert.equal(requests.length, before);
  await page.goto(origin + '/demo');
  await click('Analytics preferences');
  await click('Decline');
  const after = requests.length;
  await click('Replay payments');
  await click('Check');
  assert.equal(requests.length, after);
  assert.equal(await page.evaluate(() => localStorage.getItem('matchline.visitor')), null);
  const events = requests.map(req => {
    assert.equal(req.url(), config.host + '/i/v0/e/');
    assert.equal(req.headers().referer, undefined);
    assert.equal(req.headers().cookie, undefined);
    const data = req.postDataJSON();
    assert.deepEqual(Object.keys(data).sort(), ['api_key', 'distinct_id', 'event', 'properties']);
    assert.deepEqual(Object.keys(data.properties).sort(), ['$current_url', '$device_type', '$process_person_profile', '$session_id', 'channel', 'page']);
    assert.equal(data.properties.channel, 'x');
    assert.equal(data.properties.$process_person_profile, false);
    assert.ok([origin + '/', origin + '/demo'].includes(data.properties.$current_url));
    return data;
  });
  assert.equal(events.filter(e => e.event === 'replay_completed').length, 1);
  assert.equal(new Set(events.map(e => e.distinct_id)).size, 1);
  for (const signal of ['globalPrivacyControl', 'doNotTrack']) {
    const quiet = await browser.newPage();
    await quiet.addInitScript(name => {
      Object.defineProperty(navigator, name, { value: name === 'doNotTrack' ? '1' : true });
      localStorage.setItem('matchline.analytics', 'yes');
    }, signal);
    const outbound = [];
    await quiet.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      outbound.push(route.request().url());
      return route.abort();
    });
    await quiet.goto(origin + '/demo');
    await quiet.locator('[data-action="replay"]').click({ timeout: 5000 });
    assert.equal(await quiet.locator('.analytics-choice').count(), 0);
    assert.deepEqual(outbound, []);
    await quiet.close();
  }
  assert.deepEqual(errors, []);
  console.log('Offline analytics passed: opt-in, attribution, replay, signup, checkout exclusion and withdrawal.');
} finally {
  await browser.close();
  app.close();
  store.db.close();
}
