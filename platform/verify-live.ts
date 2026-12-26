import assert from 'node:assert/strict';
import proof from '../evidence/reconciliation-release.json' with { type: 'json' };
import { type Read, confirmedTransfers, ledgerHash, testnetHead } from '../reconciliation/sync.ts';
import { rpc } from '../rpc.mjs';

const { steps, receiver, owner, events } = proof;
export async function verifyLive(read: Read = rpc) {
  const head = await testnetHead(read);
  const end = steps.at(-1)!.ledger;
  assert.ok(
    head.oldestLedger <= steps[0].ledger && head.latestLedger >= end,
    'Testnet proof outside retained history',
  );
  for (const step of steps) assert.equal(await ledgerHash(read, step.ledger), step.hash);
  assert.deepEqual(await confirmedTransfers(read, receiver, steps[0].ledger + 1, end, owner), events);
  assert.equal(await ledgerHash(read, end), steps.at(-1)!.hash);
}

if (import.meta.main) {
  await verifyLive();
  console.log('All five Testnet anchors and four confirmed events match the release capture.');
}
