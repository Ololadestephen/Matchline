import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Account,
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
} from '@stellar/stellar-sdk';
import receipt from './evidence/receipt.json' with { type: 'json' };
import { due, sac } from './invoices.mjs';
import { prove } from './proof.mjs';

// Unsigned offline fixture. Reuse the recorded event data, not a signed envelope.
function fixture(destination = receipt.invoices.B.destination) {
  const pair = structuredClone(receipt.invoices);
  const call = new Contract(sac).call(
    'transfer',
    new Address(pair.payer).toScVal(),
    new Address(destination).toScVal(),
    nativeToScVal(due, { type: 'i128' }),
  );
  const tx = new TransactionBuilder(new Account(pair.payer, '1'), {
    fee: '100',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(call)
    .setTimeout(0)
    .build();
  const hash = Buffer.from(tx.hash()).toString('hex');
  const event = { ...structuredClone(receipt.event), txHash: hash };
  const transaction = {
    status: 'SUCCESS',
    txHash: hash,
    ledger: event.ledger,
    envelopeXdr: tx.toXDR(),
  };
  return { pair, hash, transaction, events: [event] };
}

function check({ pair, hash, transaction, events }) {
  return prove(pair, hash, transaction, events);
}

test('offline fixture: v30 event without legacy flag clears only B', () => {
  const f = fixture();
  assert.ok(!('inSuccessfulContractCall' in f.events[0]));
  const result = check(f);
  assert.deepEqual(result.A, {
    status: 'Awaiting',
    receivedStroops: '0',
    outstandingStroops: '50000000',
  });
  assert.deepEqual(result.B, {
    status: 'Paid',
    receivedStroops: '50000000',
    outstandingStroops: '0',
  });
  assert.equal(result.decoded.to_muxed_id, f.pair.B.id);
});

for (const status of ['FAILED', 'NOT_FOUND', 'PENDING']) {
  test(`offline fixture: rejects ${status}`, () => {
    const f = fixture();
    f.transaction.status = status;
    assert.throws(() => check(f));
  });
}

test('offline fixture: a transfer addressed to A cannot prove B', () => {
  const f = fixture(receipt.invoices.A.destination);
  assert.throws(() => check(f));
});

test('offline fixture: rejects equal amount with A ID in event', () => {
  const f = fixture();
  f.events[0].value = nativeToScVal(
    { amount: due, to_muxed_id: BigInt(f.pair.A.id) },
    { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } },
  ).toXdr('base64');
  assert.throws(() => check(f));
});

test('offline fixture: fails closed on an ambiguous scan', () => {
  const f = fixture();
  f.events.push(f.events[0]);
  assert.throws(() => check(f));
});
