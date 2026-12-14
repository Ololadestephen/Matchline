import test from 'node:test';
import assert from 'node:assert/strict';
import { Networks, StrKey } from '@stellar/stellar-sdk';
import { due, invoice, sac, validatePair } from './invoices.mjs';

const receiver = StrKey.encodeContract(new Uint8Array(32).fill(42));
const payer = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));

function fixturePair(idA = '9007199254740993', idB = '9007199254740994') {
  return {
    network: Networks.TESTNET,
    assetContract: sac,
    receiver,
    payer,
    afterLedger: 123456,
    A: invoice(receiver, idA),
    B: invoice(receiver, idB),
  };
}

test('invoice preserves decimal uint64 IDs and creates distinct W destinations', () => {
  const ids = ['0', '1', '9007199254740993', '18446744073709551615'];
  const destinations = new Set();

  for (const id of ids) {
    const row = invoice(receiver, id);
    assert.equal(row.id, id);
    assert.equal(row.dueStroops, due.toString());
    assert.ok(row.destination.startsWith('W'));
    destinations.add(row.destination);
  }

  assert.equal(destinations.size, ids.length);
});

test('invoice rejects non-canonical, out-of-range, and non-string IDs', () => {
  for (const id of ['-1', '01', '18446744073709551616', 123]) {
    assert.throws(() => invoice(receiver, id));
  }
});

test('validatePair accepts equal-amount invoices with adjacent IDs above the safe JS integer range', () => {
  const pair = fixturePair();
  assert.ok(BigInt(pair.A.id) > BigInt(Number.MAX_SAFE_INTEGER));
  assert.equal(BigInt(pair.B.id) - BigInt(pair.A.id), 1n);
  assert.equal(pair.A.dueStroops, pair.B.dueStroops);
  assert.doesNotThrow(() => validatePair(pair));
});

test('validatePair rejects duplicate IDs', () => {
  const pair = fixturePair();
  pair.B.id = pair.A.id;
  assert.throws(() => validatePair(pair));
});

test('validatePair rejects swapped W destinations', () => {
  const pair = fixturePair();
  const destination = pair.A.destination;
  pair.A.destination = pair.B.destination;
  pair.B.destination = destination;
  assert.throws(() => validatePair(pair));
});

test('validatePair rejects a modified amount', () => {
  const pair = fixturePair();
  pair.A.dueStroops = '1';
  assert.throws(() => validatePair(pair));
});

test('validatePair rejects a non-test network', () => {
  const pair = fixturePair();
  pair.network = Networks.PUBLIC;
  assert.throws(() => validatePair(pair));
});

test('validatePair rejects the wrong SAC contract', () => {
  const pair = fixturePair();
  pair.assetContract = StrKey.encodeContract(new Uint8Array(32).fill(43));
  assert.throws(() => validatePair(pair));
});
