import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Address, Networks, StrKey, TransactionBuilder, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import capture from './evidence/settlement.json' with { type: 'json' };
import { due, invoice, sac } from './invoices.mjs';
import { settlementHash } from './platform/ledger.ts';
import { merchantTransfer } from './reconciliation/domain.ts';
import { ledgerHash, testnetHead } from './reconciliation/sync.ts';
import { rpc } from './rpc.mjs';

const { merchants, observations, restart, upload } = capture;
const hex = bytes => Buffer.from(bytes).toString('hex');
const address = value => new Address(value).toScVal().toXdr('base64');
const transfer = nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64');

function checkHistory() {
  assert.equal(capture.network, Networks.TESTNET);
  assert.equal(capture.assetContract, sac);
  assert.equal(capture.settlementHash, settlementHash);
  assert.deepEqual(merchants.map(m => m.invoices.length), [2, 1]);
  assert.equal(new Set(merchants.flatMap(m => [m.owner, m.payer])).size, 4);
  assert.equal(new Set(merchants.map(m => m.receiver)).size, 2);
  assert.equal(new Set(merchants.map(m => m.workspace)).size, 2);
  assert.equal(new Set(merchants.flatMap(m => m.invoices.map(b => b.destination))).size, 3);
  assert.equal(observations.length, 5);
  assert.equal(restart.length, 2);
  const ordered = [...merchants.map(m => m.payment), ...merchants.map(m => m.payout)];
  assert.equal(new Set(ordered.map(e => e.txHash)).size, 4);
  for (const [i, event] of ordered.entries()) {
    assert.ok(observations[i].ledgers.every(l => l < event.ledger));
    assert.ok(observations[i + 1].ledgers.every(l => l >= event.ledger));
    assert.match(event.id, /^\d{19}-\d{10}$/);
    assert.equal(BigInt(event.id.split('-')[0]) >> 32n, BigInt(event.ledger));
  }
  for (const [i, m] of merchants.entries()) {
    const { receiver, owner, payer, payment, payout, invoices, deployment } = m;
    assert.ok(StrKey.isValidEd25519PublicKey(owner) && StrKey.isValidEd25519PublicKey(payer));
    assert.equal(deployment.source, owner);
    assert.equal(deployment.status, 'SUCCESS');
    assert.ok(upload.ledger < deployment.ledger);
    const classify = event => merchantTransfer(receiver, owner, invoices, {
      event, tx: { status: 'SUCCESS', txHash: event.txHash, ledger: event.ledger },
    });
    assert.deepEqual(classify(payment), { kind: 'payment', from: payer, amount: due, id: invoices.at(-1).id });
    assert.deepEqual(classify(payout), { kind: 'payout', from: receiver, amount: due });
    for (const b of invoices) {
      assert.deepEqual(invoice(receiver, b.id), { id: b.id, destination: b.destination, dueStroops: b.dueStroops });
      assert.ok(deployment.ledger <= b.afterLedger && b.afterLedger <= observations[0].ledgers[i]);
      const paid = b === invoices.at(-1);
      assert.equal(b.receivedStroops, paid ? String(due) : '0');
      assert.equal(b.outstandingStroops, paid ? '0' : String(due));
      assert.equal(b.status, paid ? 'Paid' : 'Awaiting');
    }
    assert.equal(m.checkpoint.ledger, observations.at(-1).ledgers[i]);
    assert.ok(restart[i].ledger >= m.checkpoint.ledger);
    assert.deepEqual(restart[i].eventIds, [payment.id, payout.id]);
    assert.deepEqual(restart[i].invoices, invoices.map(({ id, receivedStroops }) => ({ id, receivedStroops })));
  }
  for (const step of observations) {
    const paid = merchants.map((m, i) => Number(step.ledgers[i] >= m.payment.ledger));
    const collected = merchants.map((m, i) => Number(step.ledgers[i] >= m.payout.ledger));
    assert.deepEqual(step.statuses, ['Awaiting', ...paid.map(n => n ? 'Paid' : 'Awaiting')]);
    assert.deepEqual(step.payoutCounts, collected);
    assert.deepEqual(step.receiverBalancesStroops, paid.map((n, i) => String(BigInt(n - collected[i]) * due)));
  }
}

async function transaction(hash, ledger, source) {
  const result = await rpc('getTransaction', { hash });
  assert.equal(result.status, 'SUCCESS');
  assert.equal(result.txHash, hash);
  assert.equal(result.ledger, ledger);
  const tx = TransactionBuilder.fromXDR(result.envelopeXdr, Networks.TESTNET);
  assert.equal(hex(tx.hash()), hash);
  assert.equal(tx.source, source);
  assert.equal(tx.memo.type, 'none');
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.equal(op.source ?? source, source);
  const meta = xdr.TransactionMeta.fromXdr(result.resultMetaXdr, 'base64');
  const value = meta.v4.sorobanMeta.returnValue;
  return { func: op.func, returned: value ? scValToNative(value) : undefined };
}

async function checkMerchant(m, index) {
  const { owner, receiver, payer, deployment, invoices, payment, payout } = m;
  const end = restart[index];
  for (const point of [m.checkpoint, end]) assert.equal(await ledgerHash(rpc, point.ledger), point.hash);
  const deployed = await transaction(deployment.hash, deployment.ledger, owner);
  const creation = deployed.func.createContractV2;
  assert.equal(deployed.returned, receiver);
  assert.equal(hex(creation.executable.wasmHash.value), settlementHash);
  const args = creation.constructorArgs.map(v => scValToNative(v));
  assert.deepEqual([args[0], args[1], hex(args[2])], [owner, sac, m.workspace]);

  // Scan both directions, not just the expected invoice or payout destination.
  const contract = address(receiver);
  const page = await rpc('getEvents', {
    startLedger: deployment.ledger, endLedger: end.ledger + 1,
    filters: [{ type: 'contract', contractIds: [sac], topics: [[transfer, '*', contract, '*'], [transfer, contract, '*', '*']] }],
    pagination: { limit: 3 },
  });
  assert.ok(page.oldestLedger <= deployment.ledger && page.latestLedger >= end.ledger);
  assert.deepEqual(page.events, [payment, payout]);
  const sent = await transaction(payment.txHash, payment.ledger, payer);
  const collected = await transaction(payout.txHash, payout.ledger, owner);
  for (const [tx, destination, method, expected] of [
    [sent, sac, 'transfer', [payer, invoices.at(-1).destination, due]],
    [collected, receiver, 'settle', []],
  ]) {
    const call = tx.func.invokeContract;
    assert.equal(Address.fromScAddress(call.contractAddress).toString(), destination);
    assert.equal(call.functionName.toString(), method);
    assert.deepEqual(call.args.map(v => scValToNative(v)), expected);
  }
  assert.equal(collected.returned, due);
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--offline'), 'Usage: check-settlement.mjs [--offline]');
checkHistory();
if (args.length) {
  console.log('Historical capture only. Network finality and deployed code were not checked.');
} else {
  const head = await testnetHead();
  assert.ok(head.oldestLedger <= upload.ledger, 'RPC history expired; use --offline for historical checks');
  assert.ok(restart.every(r => r.ledger <= head.latestLedger));
  const installed = await transaction(upload.hash, upload.ledger, merchants[0].owner);
  assert.equal(createHash('sha256').update(installed.func.wasm).digest('hex'), settlementHash);
  assert.equal(hex(installed.returned), settlementHash);
  await Promise.all(merchants.map(checkMerchant));
  console.log('Stellar testnet RPC verified the upload, two deployments, two payments and two payouts.');
}
for (const [i, m] of merchants.entries()) {
  console.log(`Merchant ${i + 1}: ${m.invoices.map(b => b.status).join(', ')}; 5 test XLM collected.`);
  console.log(`Payment ${m.payment.txHash}\nPayout  ${m.payout.txHash}`);
}
