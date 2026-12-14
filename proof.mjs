import assert from 'node:assert/strict';
import { Address, Networks, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { due, sac, validatePair } from './invoices.mjs';

function decode(encoded) {
  return xdr.ScVal.fromXdr(encoded, 'base64');
}

// This is deliberately a one-payment proof, not a general-purpose ledger sync.
export function prove(pair, hash, transaction, events) {
  validatePair(pair);
  assert.equal(transaction.status, 'SUCCESS');
  assert.equal(transaction.txHash, hash);
  assert.ok(transaction.ledger > pair.afterLedger);
  const tx = TransactionBuilder.fromXDR(transaction.envelopeXdr, Networks.TESTNET);
  assert.equal(Buffer.from(tx.hash()).toString('hex'), hash);
  assert.equal(tx.source, pair.payer);
  assert.equal(tx.memo.type, 'none');
  assert.equal(tx.operations.length, 1);
  const call = tx.operations[0].func.invokeContract;
  assert.equal(Address.fromScAddress(call.contractAddress).toString(), sac);
  assert.equal(call.functionName.toString(), 'transfer');
  assert.deepEqual(call.args.map(v => scValToNative(v)), [pair.payer, pair.B.destination, due]);

  assert.equal(events.length, 1, 'Expected exactly one transfer to this receiver');
  const [event] = events;
  assert.equal(event.type, 'contract');
  assert.equal(event.contractId, sac);
  assert.equal(event.txHash, hash);
  assert.equal(event.ledger, transaction.ledger);
  assert.ok(typeof event.id === 'string' && event.id.length > 0);
  const topics = event.topic.map(decode);
  assert.deepEqual(topics.map(v => v.type), ['scvSymbol', 'scvAddress', 'scvAddress', 'scvString']);
  const [kind, from, to, asset] = topics.map(v => scValToNative(v));
  assert.deepEqual([kind, from, to, asset], ['transfer', pair.payer, pair.receiver, 'native']);

  const data = decode(event.value);
  assert.equal(data.type, 'scvMap');
  assert.deepEqual(data.map.map(({ key, val }) => [key.type, scValToNative(key), val.type]), [
    ['scvSymbol', 'amount', 'scvI128'],
    ['scvSymbol', 'to_muxed_id', 'scvU64'],
  ]);
  const { amount, to_muxed_id: id } = scValToNative(data);
  assert.equal(amount, due);

  function allocate(row) {
    const received = row.id === id.toString() ? amount : 0n;
    return {
      status: received === due ? 'Paid' : 'Awaiting',
      receivedStroops: received.toString(),
      outstandingStroops: (due - received).toString(),
    };
  }
  const A = allocate(pair.A);
  const B = allocate(pair.B);
  assert.equal(A.status, 'Awaiting');
  assert.equal(B.status, 'Paid');
  return {
    notice: 'Historical Stellar testnet evidence. Test XLM sent here cannot be withdrawn.',
    invoices: pair,
    transaction: { hash, status: transaction.status, ledger: transaction.ledger, memo: tx.memo.type },
    event,
    decoded: { kind, from, to, asset, amountStroops: amount.toString(), to_muxed_id: id.toString() },
    A, B,
  };
}
