import assert from 'node:assert/strict';
import { Address, Networks, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import proof from './evidence/usdc-payments.json' with { type: 'json' };
import { due, invoice } from './invoices.mjs';
import { settlementHash } from './platform/ledger.ts';
import { assets } from './platform/public/assets.js';
import { merchantTransfer, totals } from './reconciliation/domain.ts';
import { confirmedTransfers, ledgerHash, testnetHead } from './reconciliation/sync.ts';
import { rpc } from './rpc.mjs';

const { invoices, deployment, payer, receiver, owner, transfers, observations, restart, replay } = proof;
const payments = [[1, due], [2, 30_000_000n], [2, 20_000_000n]];
const hex = value => Buffer.from(value).toString('hex');

function checkCapture() {
  assert.equal(proof.network, Networks.TESTNET);
  assert.equal(proof.asset, assets.USDC.topic);
  assert.equal(proof.assetContract, assets.USDC.contract);
  assert.equal(proof.settlementHash, settlementHash);
  assert.notEqual(payer, owner);
  assert.equal(invoices.length, 3);
  assert.equal(new Set(invoices.map(b => b.id)).size, 3);
  for (const { id, destination, dueStroops, afterLedger } of invoices) {
    assert.deepEqual(invoice(receiver, id), { id, destination, dueStroops });
    assert.ok(deployment.ledger <= afterLedger && afterLedger <= observations[0].ledger);
  }
  assert.equal(transfers.length, payments.length);
  assert.equal(observations.length, payments.length + 1);
  assert.equal(new Set(transfers.map(t => t.event.id)).size, payments.length);
  assert.equal(new Set(transfers.map(t => t.event.txHash)).size, payments.length);
  const received = invoices.map(() => 0n);
  const events = invoices.map(() => []);
  for (const [step, observation] of observations.entries()) {
    if (step) {
      const transfer = transfers[step - 1];
      const [index, amount] = payments[step - 1];
      const { event } = transfer;
      assert.ok(observations[step - 1].ledger < event.ledger && event.ledger <= observation.ledger);
      assert.deepEqual(merchantTransfer(receiver, owner, invoices, transfer, 'USDC'),
        { kind: 'payment', from: payer, id: invoices[index].id, amount });
      received[index] += amount;
      events[index].push(event.id);
    }
    const sum = received.reduce((a, b) => a + b);
    assert.equal(observation.receiverStroops, String(sum));
    assert.equal(observation.payerStroops, String(2n * due - sum));
    assert.equal(observation.ownerStroops, '0');
    assert.deepEqual(observation.invoices, invoices.map(({ id, dueStroops }, i) => {
      const receivedStroops = String(received[i]);
      const { status, outstandingStroops } = totals({ dueStroops, receivedStroops });
      return { id, receivedStroops, status, outstandingStroops, eventIds: events[i] };
    }));
  }
  assert.ok(observations.at(-1).ledger <= restart.ledger && restart.ledger <= replay.ledger);
  assert.equal(replay.fromLedger, observations[0].ledger + 1);
  assert.deepEqual(replay.seen, transfers.map(t => t.event.id));
  assert.deepEqual(restart.invoices, observations.at(-1).invoices);
  assert.deepEqual(replay.invoices, restart.invoices);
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
  assert.equal(tx.operations[0].source ?? source, source);
  return { func: tx.operations[0].func, result };
}

async function checkTestnet() {
  const head = await testnetHead();
  assert.ok(head.oldestLedger <= deployment.ledger, 'RPC history expired; use --offline');
  assert.ok(head.latestLedger >= replay.ledger);
  for (const point of [restart, replay]) assert.equal(await ledgerHash(rpc, point.ledger), point.hash);
  const deployed = await transaction(deployment.hash, deployment.ledger, owner);
  const creation = deployed.func.createContractV2;
  const meta = xdr.TransactionMeta.fromXdr(deployed.result.resultMetaXdr, 'base64');
  assert.equal(scValToNative(meta.v4.sorobanMeta.returnValue), receiver);
  assert.equal(hex(creation.executable.wasmHash.value), settlementHash);
  const [boundOwner, asset, workspace] = creation.constructorArgs.map(v => scValToNative(v));
  assert.deepEqual([boundOwner, asset, hex(workspace)], [owner, proof.assetContract, proof.workspace]);
  const scanned = await confirmedTransfers(rpc, receiver, deployment.ledger, replay.ledger, owner, 'USDC');
  assert.deepEqual(scanned, transfers.map(({ event, tx }) => ({ event, tx })));
  for (const [i, { event, feeStroops }] of transfers.entries()) {
    const [index, amount] = payments[i];
    const { func, result } = await transaction(event.txHash, event.ledger, payer);
    assert.equal(xdr.TransactionResult.fromXdr(result.resultXdr, 'base64').feeCharged.toString(), feeStroops);
    const call = func.invokeContract;
    assert.equal(Address.fromScAddress(call.contractAddress).toString(), proof.assetContract);
    assert.equal(call.functionName.toString(), 'transfer');
    assert.deepEqual(call.args.map(v => scValToNative(v)), [payer, invoices[index].destination, amount]);
  }
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--offline'), 'Usage: check-usdc.mjs [--offline]');
checkCapture();
if (args.length) console.log('Historical USDC capture only; network finality not checked.');
else {
  await checkTestnet();
  console.log('Stellar testnet verified the receiver deployment and all three memo-free USDC transfers.');
}
for (const step of observations) {
  console.log(`Ledger ${step.ledger}: ${step.invoices.map((b, i) => `${invoices[i].number} ${b.status}`).join(', ')}`);
}
console.log('Restart and replay snapshots agree: 10 test USDC received, 5 outstanding. No payout in this capture.');
