import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { Address, Networks, nativeToScVal } from '@stellar/stellar-sdk';
import { sac, validatePair } from './invoices.mjs';
import { prove } from './proof.mjs';

const endpoint = 'https://soroban-testnet.stellar.org';
async function rpc(method, params = {}) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const { result, error } = await response.json();
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}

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
