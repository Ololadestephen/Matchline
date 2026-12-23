import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import demoPair from '../evidence/invoices.json' with { type: 'json' };
import demoC from '../evidence/invoice-c.json' with { type: 'json' };
import type { Extra, Pair } from './domain.ts';
import { Store, savedSnapshot, type Snapshot } from './store.ts';
import { sync, type Anchor } from './sync.ts';

function print(snapshot: Snapshot, scan?: Awaited<ReturnType<typeof sync>>) {
  const { error, lastSuccess } = snapshot.checkpoint;
  const state = error ? 'stale' : !lastSuccess ? 'unscanned' : scan ? 'synced' : 'saved';
  console.log(
    JSON.stringify(
      {
        notice: 'Stellar testnet only. Test XLM sent here cannot be withdrawn.',
        state,
        scan,
        ...snapshot,
      },
      null,
      2,
    ),
  );
}

function readJson<T>(path: string): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    throw Error(`Could not parse JSON file: ${path}`);
  }
}

async function run() {
  const [command, file = 'matchline.sqlite', pairPath, extraPath, ...rest] = process.argv.slice(2);
  assert.ok(
    ['status', 'sync', 'replay'].includes(command) && rest.length === 0 && !(command === 'status' && pairPath),
    'Usage: npm run reconcile -- status [db] | (sync|replay) [db [pair.json [invoice-c.json]]]',
  );
  if (command === 'status') {
    print(savedSnapshot(file));
    return;
  }
  const pair: Pair = pairPath ? readJson<Pair>(pairPath) : demoPair;
  const extra: { C: Extra; anchor: Anchor } | undefined = extraPath
    ? readJson<{ C: Extra; anchor: Anchor }>(extraPath)
    : pairPath
      ? undefined
      : demoC;
  if (extra) {
    assert.equal(extra.anchor.sequence, extra.C.afterLedger);
    assert.match(extra.anchor.hash, /^[0-9a-f]{64}$/);
  }
  const store = new Store(file, pair, extra?.C);
  try {
    let scan: Awaited<ReturnType<typeof sync>> | undefined;
    try {
      scan = await sync(store, { replay: command === 'replay', initialAnchor: extra?.anchor });
    } catch (err) {
      process.exitCode = 1;
      if (!store.point().error) process.stderr.write(`${err instanceof Error ? err.message : 'Synchronization failed'}\n`);
    }
    print(store.snapshot(), scan);
  } finally {
    store.close();
  }
}

run().catch(err => {
  process.stderr.write(`${err instanceof Error ? err.message : 'Reconciliation failed'}\n`);
  process.exitCode = 1;
});
