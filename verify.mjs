import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Address, Networks, nativeToScVal } from '@stellar/stellar-sdk';
import { sac, validatePair } from './invoices.mjs';
import { prove } from './proof.mjs';
import { endpoint, rpc } from './rpc.mjs';

const [file, hash, output] = process.argv.slice(2);
const pair = JSON.parse(readFileSync(file, 'utf8'));
validatePair(pair);
assert.match(hash, /^[0-9a-f]{64}$/);
const network = await rpc('getNetwork');
assert.equal(network.passphrase, Networks.TESTNET);
assert.ok(network.protocolVersion >= 30);
const tx = await rpc('getTransaction', { hash });
assert.equal(tx.status, 'SUCCESS', `Transaction ${tx.status}; no payment verified`);

// getEvents ends before endLedger and scans at most 10,000 ledgers per request.
const startLedger = pair.afterLedger + 1;
const endLedger = tx.ledger + 1;
assert.ok(endLedger > startLedger && endLedger - startLedger <= 10000);
const transfer = nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64');
const recipient = new Address(pair.receiver).toScVal().toXdr('base64');
const page = await rpc('getEvents', {
  startLedger, endLedger,
  filters: [{ type: 'contract', contractIds: [sac], topics: [[transfer, '*', recipient, '*']] }],
  pagination: { limit: 2 },
});
assert.ok(page.oldestLedger <= startLedger && page.latestLedger >= tx.ledger, 'Incomplete RPC window');
const evidence = prove(pair, hash, tx, page.events);
const json = JSON.stringify({ endpoint, startLedger, endLedger, ...evidence }, null, 2);
if (output) writeFileSync(output, `${json}\n`, { flag: 'wx' });
console.log(json);
