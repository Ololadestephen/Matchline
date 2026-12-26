import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import capture from './evidence/reconciliation-release.json' with { type: 'json' };
import { Platform } from './platform/store.ts';
import { server } from './platform/http.ts';
import { Ledger } from './platform/ledger.ts';

// Fully offline walkthrough of the one-click read-only Interactive Judge Demo
// (/ -> /demo -> every workspace view -> /demo/pay/:slug) against the real
// in-memory HTTP server with zero external requests and zero database writes.

const store = new Platform(':memory:');
const app = server(
  new Ledger(store, async () => {
    throw Error('offline');
  }),
);
await new Promise((r) => app.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${app.address().port}`;

const errors = [];
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
try {
  async function newPage(width, { dark = false, tag = `${width}` } = {}) {
    const context = await browser.newContext({
      viewport: { width, height: 950 },
      reducedMotion: 'reduce',
      colorScheme: dark ? 'dark' : 'light',
    });
    await context.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.origin === origin || ['data:', 'blob:', 'about:'].includes(url.protocol)) return r.continue();
      errors.push(`${tag}: blocked external request ${url.origin}${url.pathname}`);
      return r.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${tag}: ${m.text()}`);
    });
    return { context, page };
  }

  async function checkOverflow(page, tag) {
    const text = await page.locator('body').innerText();
    assert.doesNotMatch(text, /[\u2013\u2014\u2190-\u21ff\u2794-\u27bf]/u, tag);
    assert.equal(await page.locator('svg path[d="undefined"]').count(), 0, tag);
    const over = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
    );
    assert.equal(over, 0, `${tag} overflow=${over}`);
  }

  async function shot(page, name) {
    if (!process.env.QA_SCREENSHOTS) return;
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(80);
    await page.screenshot({ path: `target/qa/${name}.png`, fullPage: true });
  }

  for (const [width, dark] of [
    [1440, false],
    [1120, false],
    [768, false],
    [390, false],
    [390, true],
    [320, false],
  ]) {
    const tag = `${dark ? 'dark' : 'light'}-${width}`;
    const { context, page } = await newPage(width, { dark, tag });

    // 1. Landing page -> click "Explore interactive demo"
    await page.goto(origin);
    await page.waitForSelector('.landing-hero');
    assert.match(await page.innerText('.landing-hero'), /Explore interactive demo/);
    await checkOverflow(page, `${tag}:landing`);
    if (width === 1440 && !dark) await shot(page, 'judge-landing-1440');

    await page.click('.landing-hero a[href="/demo"]');
    await page.waitForSelector('.ov-dashboard');
    assert.equal(new URL(page.url()).pathname, '/demo');
    assert.match(await page.innerText('#demo-banner'), /Interactive demo/);
    assert.match(await page.innerText('#demo-banner'), /Read-only · Recorded testnet payments/);
    assert.equal(await page.locator('.ov-follow, .ov-recent, .overview.ov-band').count(), 0);
    assert.equal(await page.locator('.is-historical').count(), 1);
    assert.doesNotMatch(await page.innerText('main'), /Updates delayed/);
    const panel = await page.innerText('.reconciliation');
    assert.ok(panel.includes('11 XLM received = 10 XLM allocated + 1 XLM requiring review'));
    assert.ok(panel.includes('0 XLM unexplained · 0 XLM outstanding'));
    assert.ok(panel.includes('2 XLM left'));
    const downloaded = page.waitForEvent('download');
    await page.click('[data-action="journal"]');
    const file = await downloaded;
    assert.equal(file.suggestedFilename(), 'matchline-XLM-receipts.csv');
    const csv = await readFile(await file.path(), 'utf8');
    assert.equal(csv.trim().split('\n').length, 5);
    for (const { event } of capture.events) assert.ok(csv.includes(event.txHash) && csv.includes(event.id));
    assert.ok(csv.includes('"1.0000000","0.0000000","1.0000000","unknown muxed ID"'));
    await checkOverflow(page, `${tag}:overview`);
    if (width === 1440 && !dark) await shot(page, 'judge-demo-overview-1440');
    if (width === 390 && dark) await shot(page, 'judge-demo-overview-dark-390');

    await page.click('[data-action="replay"]');
    const dialog = page.locator('.payment-replay');
    const replay = (action) => dialog.locator('[data-replay="' + action + '"]').click();
    await replay('play');
    assert.equal(await dialog.locator('[data-replay="play"]').innerText(), 'Play');
    assert.match(await dialog.innerText(), /10 XLM outstanding/);
    for (const [step, expected] of [
      '2 XLM left',
      'Wallet 2 paid 2 XLM',
      '0 XLM outstanding',
      '1 XLM needs review',
      'Balances unchanged',
    ].entries()) {
      await replay('next');
      assert.ok((await dialog.innerText()).includes(expected));
      assert.equal(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), 0);
      if (step === 0 && (width === 1440 || width === 390)) await shot(page, 'replay-' + tag);
    }
    assert.ok((await dialog.innerText()).includes('11 XLM received = 10 XLM allocated + 1 XLM for review'));
    await replay('previous');
    await replay('restart');
    assert.match(await dialog.innerText(), /Two equal invoices/);
    if (width === 1440) await dialog.getByText('Wallet 1 paid 3 XLM').waitFor();
    await dialog.locator('[data-step="4"]').click();
    await dialog.locator('a').click();
    await page.waitForSelector('.selected-receipt.is-unmatched');
    assert.equal(await dialog.count(), 0);
    await page.goBack();
    await page.click('[data-action="replay"]');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.innerText('.reconciliation'), panel);
    for (const [index, { event }] of capture.events.entries()) {
      await page.locator('.reconciliation li a').nth(index).click();
      const selected = page.locator('.selected-receipt');
      await selected.waitFor();
      assert.equal(new URL(page.url()).hash, '#receipts/' + event.id);
      assert.equal(await selected.locator('.receipt-evidence[open]').count(), 1);
      const text = await selected.innerText();
      assert.ok(text.includes(event.txHash) && text.includes(event.id));
      if (!index) assert.ok(text.includes('2 XLM left'));
      if (index === 3) assert.ok(text.includes(capture.unknown.id));
      const bounds = await selected.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y < 300, 'Selected receipt should be in view');
      await checkOverflow(page, tag + ':receipt-link');
      await page.goBack();
      await page.waitForSelector('.reconciliation');
    }

    // 2. Switch Overview to USDC, then visit Invoices (equal 5 XLM A vs B), Clients, Receipts, Activity, Settlement
    await page.selectOption('#overview-asset', 'USDC');
    assert.match(await page.innerText('main'), /10 USDC/);
    assert.equal(await page.locator('[data-action="replay"]').count(), 0);

    for (const [name, hash, sel] of [
      ['invoices', '#invoices', '.invoice-register'],
      ['clients', '#clients', '.client-register'],
      ['client-orbit', '#client/demo-orbit/payments', '.receipt-card'],
      ['receipts', '#receipts', '.receipts-band'],
      ['activity', '#activity', '.activity-tabs'],
      ['settlement-xlm', '#settlement/XLM', '.settlement-flow'],
      ['settlement-usdc', '#settlement/USDC', '.settlement-flow'],
      ['readonly-new', '#new', '.empty'],
    ]) {
      await page.evaluate((h) => {
        location.hash = h;
      }, hash);
      await page.waitForSelector(sel);
      await checkOverflow(page, `${tag}:${name}`);
      if (name === 'receipts') {
        const text = await page.textContent('main');
        for (const { event } of capture.events)
          assert.ok(text.includes(event.txHash) && text.includes(event.id));
        assert.ok(text.includes(capture.unknown.id));
      }
      if (name === 'settlement-usdc' && width === 1440 && !dark)
        await shot(page, 'judge-demo-settlement-1440');
      if (name === 'readonly-new') assert.match(await page.innerText('main'), /Read-only interactive demo/);
    }

    // 3. Open Paid demo invoice B -> click Open checkout -> verify Paid checkout proof
    await page.evaluate(() => {
      location.hash = '#invoice/demo-xlm-b';
    });
    await page.waitForSelector('#payment-proof');
    await page.click('a[href$="/demo/pay/demo-xlm-b"]');
    await page.waitForSelector('.proof-aside');
    const paidCheckout = await page.innerText('body');
    assert.match(paidCheckout, /Demo checkout/);
    assert.equal(paidCheckout.match(/Paid in full/g)?.length, 1);
    assert.match(paidCheckout, /Do not pay again/);
    assert.match(paidCheckout, /Recorded testnet proof/);
    assert.ok(
      !paidCheckout.includes('finance@pine.demo.test'),
      'private client email never leaks on demo checkout',
    );
    await checkOverflow(page, `${tag}:checkout-paid`);
    if (width === 1440 && !dark) await shot(page, 'judge-demo-checkout-paid-1440');

    // 4. Visit Awaiting USDC control invoice checkout + multi-payment Orbit USDC checkout
    await page.goto(`${origin}/demo/pay/demo-usdc-acme`);
    await page.waitForSelector('.demo-pay-note');
    assert.match(await page.innerText('body'), /Read-only checkout/);
    assert.match(await page.innerText('#payment-proof'), /No confirmed payment yet/);
    await checkOverflow(page, `${tag}:checkout-awaiting`);

    await page.goto(`${origin}/demo/pay/demo-usdc-orbit`);
    await page.waitForSelector('.proof-aside');
    const orbitText = await page.innerText('body');
    assert.match(orbitText, /Payment 1 of 2/);
    assert.match(orbitText, /Payment 2 of 2/);
    await checkOverflow(page, `${tag}:checkout-orbit`);
    if (width === 390 && !dark) await shot(page, 'judge-demo-checkout-orbit-390');

    await page.close();
    await context.close();
  }

  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM merchants').get()?.n, 0, 'demo left SQLite empty');
} finally {
  await browser.close();
  app.close();
  store.db.close();
}
assert.deepEqual(errors, [], `errors: ${errors.join('; ')}`);
console.log(
  'judge interactive demo QA passed: landing -> /demo -> all views -> paid/awaiting/multi-payment demo checkouts across 320-1440px, light+dark',
);
