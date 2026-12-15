import assert from 'node:assert/strict';
import { server } from './http.ts';
import { Ledger } from './ledger.ts';
import { databasePath } from './storage.ts';
import { Platform, assetCode } from './store.ts';

const port = Number(process.env.PORT ?? 4175);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = process.env.APP_ORIGIN;
if (origin) {
  assert.ok(origin.startsWith('https://') && new URL(origin).origin === origin, 'APP_ORIGIN must be a bare HTTPS origin');
}
assert.ok(process.argv.length === 3 || process.argv.length === 2, 'For the historical proof use npm run demo');
process.umask(0o077);
const store = new Platform(databasePath(process.env, process.argv[2]));
const ledger = new Ledger(store);
const app = server(ledger, origin);

let stopping = false;
let scan: Promise<void> | undefined;
let timer: NodeJS.Timeout | undefined;

// Scan without depending on an open merchant tab or a payer's browser.
async function reconcile() {
  const tenants = store.db.prepare(`SELECT id,'XLM' AS asset FROM merchants WHERE receiver IS NOT NULL
    UNION ALL SELECT id,'USDC' AS asset FROM usdc_receivers WHERE receiver IS NOT NULL`).all();
  for (const row of tenants) {
    if (stopping) return;
    try { await ledger.refresh(String(row.id), assetCode(row.asset)); }
    catch { console.warn('Testnet sync paused for one workspace; retrying next cycle.'); }
  }
  if (!stopping) timer = setTimeout(() => { scan = reconcile(); }, 25000).unref();
}

app.listen(port, '127.0.0.1', () => {
  console.log(`Matchline: ${origin || `http://127.0.0.1:${port}`} (Stellar testnet only)`);
  scan = reconcile();
});

function shutdown() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  app.close(async () => {
    await scan;
    store.db.close();
  });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
