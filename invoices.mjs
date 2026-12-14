import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  Address,
  Asset,
  Networks,
  StrKey,
  encodeMuxedContractAddress,
  xdr,
} from '@stellar/stellar-sdk';

export const sac = Asset.native().contractId(Networks.TESTNET);
export const due = 50_000_000n;

function randomId() {
  return randomBytes(8).readBigUInt64BE().toString();
}

export function invoice(receiver, id = randomId()) {
  assert.equal(typeof id, 'string');
  assert.match(id, /^(0|[1-9][0-9]{0,19})$/);
  const destination = encodeMuxedContractAddress(receiver, id);
  const encoded = new Address(destination).toScVal().toXdr('base64');
  const decoded = xdr.ScVal.fromXdr(encoded, 'base64');
  assert.equal(Address.fromScVal(decoded).toString(), destination);
  const mux = decoded.address.muxedContract;
  assert.equal(StrKey.encodeContract(mux.contractId.value), receiver);
  assert.equal(mux.id.toString(), id);
  return { id, destination, dueStroops: due.toString() };
}

export function validatePair(pair) {
  assert.equal(pair.network, Networks.TESTNET);
  assert.equal(pair.assetContract, sac);
  assert.notEqual(pair.receiver, sac);
  assert.ok(StrKey.isValidEd25519PublicKey(pair.payer));
  assert.ok(Number.isSafeInteger(pair.afterLedger) && pair.afterLedger > 0);
  assert.notEqual(pair.A.id, pair.B.id);
  for (const row of [pair.A, pair.B]) {
    assert.deepEqual(row, invoice(pair.receiver, row.id));
  }
}
