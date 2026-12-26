import assert from 'node:assert/strict';
import proof from '../evidence/reconciliation-release.json' with { type: 'json' };
import { confirmedTransfers, ledgerHash, testnetHead } from '../reconciliation/sync.ts';
import { rpc } from '../rpc.mjs';

const { steps, receiver, owner, events } = proof;
const head = await testnetHead();
const end = steps.at(-1)!.ledger;
assert.ok(
  head.oldestLedger <= steps[0].ledger && head.latestLedger >= end,
  'Testnet proof outside retained history',
);
for (const step of steps) assert.equal(await ledgerHash(rpc, step.ledger), step.hash);
assert.deepEqual(await confirmedTransfers(rpc, receiver, steps[0].ledger + 1, end, owner), events);
assert.equal(await ledgerHash(rpc, end), steps.at(-1)!.hash);
console.log('All five Testnet anchors and four confirmed events match the release capture.');
