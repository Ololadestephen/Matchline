import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { Address, Contract, Networks, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { analyticsConfig } from './platform/analytics.ts';
import { server } from './platform/http.ts';
import { Platform } from './platform/store.ts';
import { Ledger, settlementHash } from './platform/ledger.ts';
import { sac } from './invoices.mjs';

// Offline QA only; no funds, signatures or paid states.
const store = new Platform(':memory:');
const receiver = StrKey.encodeContract(Buffer.alloc(32, 55));
const owner = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 56));
const account = { name: 'Offline QA', login: 'browserqa', password: randomUUID() };
const tenant = store.identify(await store.authenticate(account, true));
const key = new Contract(receiver).getFootprint();
const storage = nativeToScVal(
  { asset: new Address(sac), owner: new Address(owner), workspace: Buffer.from(tenant, 'hex') },
  { type: { asset: ['symbol', undefined], workspace: ['symbol', undefined], owner: ['symbol', undefined] } },
);
const executable = xdr.ContractExecutable.contractExecutableWasm(
  new xdr.Hash(Buffer.from(settlementHash, 'hex')),
);
const val = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: storage.map }));
const entry = xdr.LedgerEntryData.contractData(
  new xdr.ContractDataEntry({ ...key.contractData, ext: xdr.ExtensionPoint.v0(), val }),
);
const analytics = analyticsConfig({ POSTHOG_PROJECT_TOKEN: 'phc_' + 'a'.repeat(32), POSTHOG_REGION: 'eu' });
const app = server(
  new Ledger(
    store,
    async (method, params) =>
      ({
        getNetwork: { passphrase: Networks.TESTNET, protocolVersion: 30 },
        getHealth: { status: 'healthy', latestLedger: 100, oldestLedger: 10 },
        getLedgers: { ledgers: [{ sequence: params?.startLedger, hash: 'a'.repeat(64) }] },
        getLedgerEntries: {
          latestLedger: 100,
          entries: [{ key: key.toXdr('base64'), xdr: entry.toXdr('base64') }],
        },
      })[method],
  ),
  undefined,
  analytics,
);
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${app.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
try {
  const a = await browser.newPage(),
    pub = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const events = [];
  for (const page of [a, pub]) {
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => localStorage.setItem('matchline.analytics', 'yes'));
    await page.route(analytics.host + '/**', route => {
      events.push({ checkout: page === pub, data: route.request().postDataJSON() });
      return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text());
    });
  }
  await a.goto(origin + '#login');
  await a.locator('[name=login]').fill(account.login);
  await a.locator('[name=password]').fill(account.password);
  await a.getByRole('button', { name: 'Sign in' }).click();
  await a.getByRole('link', { name: 'Settlement', exact: true }).click();
  await a.getByText('Advanced details', { exact: true }).click();
  await a.getByText('Stellar CLI or existing receiver').click();
  await a.locator('[name=owner]').fill(owner);
  await a.locator('[name=receiver]').fill(receiver);
  await a.getByText('Verify receiver on testnet').click();
  await a.getByText('Receiver verified', { exact: true }).waitFor();
  await a.getByRole('link', { name: 'Invoices' }).click();
  await a.getByText('New XLM invoice', { exact: true }).click();
  await a.selectOption('#client', 'new');
  await a.locator('[name=name]').fill('Fixture Client');
  await a.locator('[name=email]').fill('private@example.test');
  await a.locator('input[name=description]').fill('Offline item');
  await a.locator('[name=price]').fill('5.1234567');
  await a.getByText('Save draft').click();
  a.on('dialog', (dialog) => dialog.accept());
  await a.getByText('Issue invoice', { exact: true }).click();
  const url = await a.getByRole('link', { name: 'Open checkout' }).getAttribute('href');
  assert.ok(url.startsWith(`${origin}/pay/`));
  await pub.goto(url);
  await pub.getByRole('button', { name: 'Refresh', exact: true }).click();
  await pub.locator('#toast.show').waitFor();
  await pub.locator('#toast:empty').waitFor({ state: 'attached' });
  await pub.getByText('Pay with Stellar CLI instead').click();
  const text = await pub.locator('body').innerText();
  assert.match(text, /--amount 51234567/);
  assert.match(text, /--send=no/);
  assert.ok(
    !text.includes('private@example.test') && !text.includes('Sign out') && !text.includes('Edit draft'),
  );
  assert.equal(await pub.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(events.map(row => row.data.event), ['$pageview', 'invoice_drafted', 'invoice_issued']);
  assert.ok(events.every(row => !row.checkout));
  for (const value of [account.name, account.login, owner, receiver, url, '5.1234567', 'private@example.test', 'Offline item']) {
    assert.ok(!JSON.stringify(events).includes(value));
  }
  assert.deepEqual(errors, []);
  console.log(
    'Offline fixture only: receiver binding, issue, public checkout in a separate context, private email exclusion, exact 7-decimal CLI amount, no overflow or console errors.',
  );
} finally {
  await browser.close();
  app.close();
  store.db.close();
}
