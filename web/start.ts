import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import demoC from '../evidence/invoice-c.json' with { type: 'json' };
import demoPair from '../evidence/invoices.json' with { type: 'json' };
import type { Pair } from '../reconciliation/domain.ts';
import { Store } from '../reconciliation/store.ts';
import { app } from './server.ts';
import { Service } from './service.ts';

function readPair(path: string): Pair {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Pair;
  } catch {
    throw Error(`Could not parse pair file: ${path}`);
  }
}

const [file = 'matchline.sqlite', pairFile] = process.argv.slice(2);
const pair: Pair = pairFile ? readPair(pairFile) : demoPair;
const store = new Store(file, pair, pairFile ? undefined : demoC.C);
const service = new Service(store, !pairFile, { initialAnchor: pairFile ? undefined : demoC.anchor });
const port = Number(process.env.PORT ?? 4175);
assert.ok(Number.isInteger(port) && port > 0 && port < 65535);
const publicOrigin = `http://127.0.0.1:${port + 1}`;
for (const role of ['merchant', 'public'] as const) {
  const n = role === 'merchant' ? port : port + 1;
  app(service, role, publicOrigin).listen(n, '127.0.0.1', () => console.log(`${role}: http://127.0.0.1:${n}`));
}
void service.refresh().catch(() => console.warn('Sync unavailable. Showing retained evidence.'));
