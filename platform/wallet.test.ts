import assert from 'node:assert/strict';
import test from 'node:test';
import * as sdk from '@stellar/stellar-sdk';
import proof from '../evidence/settlement.json' with { type: 'json' };
import {
  checkWallet, confirmation, inspectSimulation, intentFor, operation, signReviewed, verifyEnvelope,
} from './public/stellar.js';

const [first, second] = proof.merchants;
const merchant = { ...first, id: first.workspace, checked: new Date().toISOString() };
const checkout = { merchant, invoice: first.invoices[0], sac: proof.assetContract };
const payment = intentFor(sdk, checkout, first.payer);
const settlement = intentFor(sdk, { ...checkout, invoice: null }, first.owner);
const wallet = {
  getAddress: async () => ({ address: first.payer }),
  getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: sdk.Networks.TESTNET }),
};

function unsigned(intent: typeof payment) {
  return new sdk.TransactionBuilder(new sdk.Account(intent.source, '1'), {
    fee: '100', networkPassphrase: sdk.Networks.TESTNET,
  }).addOperation(operation(sdk, intent)).setTimeout(180).build();
}

test('browser builds one exact unsigned native payment, including the full u64, with no memo', () => {
  const tx = unsigned(payment);
  assert.equal(tx.memo.type, 'none');
  assert.equal(tx.signatures.length, 0);
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeInvokeContract');
  const call = op.func.invokeContract;
  assert.equal(sdk.Address.fromScAddress(call.contractAddress).toString(), checkout.sac);
  assert.equal(call.functionName.toString(), 'transfer');
  assert.deepEqual(call.args.map(v => sdk.scValToNative(v)), [first.payer, checkout.invoice.destination, 50000000n]);
  assert.throws(() => intentFor(sdk, { ...checkout, invoice: first.invoices[1] }, first.payer), /No payable/);
  assert.throws(() => intentFor(sdk, { ...checkout, merchant: { ...merchant, stale: 1 } }, first.payer), /stale/);
  assert.throws(() => intentFor(sdk, { ...checkout, merchant: { ...merchant, receiver: second.receiver } }, first.payer), /invoice address/);
});

test('deployment pins the owner, native SAC and workspace; a different owner cannot collect', () => {
  const setup = { merchant: { id: merchant.id }, sac: checkout.sac, settlementHash: proof.settlementHash };
  const intent = intentFor(sdk, setup, first.owner);
  const op = unsigned(intent).operations[0];
  assert.ok(op.type === 'invokeHostFunction' && op.func.type === 'hostFunctionTypeCreateContractV2');
  const { executable, constructorArgs } = op.func.createContractV2;
  assert.ok(executable.type === 'contractExecutableWasm');
  assert.equal(Buffer.from(executable.wasmHash.value).toString('hex'), proof.settlementHash);
  const args = constructorArgs.map(v => sdk.scValToNative(v));
  assert.deepEqual([args[0], args[1], Buffer.from(args[2]).toString('hex')], [first.owner, checkout.sac, merchant.id]);
  assert.throws(() => intentFor(sdk, { ...checkout, invoice: null }, second.owner), /fixed payout/);
  const collect = unsigned(settlement).operations[0];
  assert.ok(collect.type === 'invokeHostFunction' && collect.func.type === 'hostFunctionTypeInvokeContract');
  assert.equal(collect.func.invokeContract.functionName.toString(), 'settle');
  assert.deepEqual(collect.func.invokeContract.args, []);
});

test('simulation must preserve invoice routing and the exact payout account and amount', () => {
  const decode = (encoded: string) => sdk.xdr.ScVal.fromXdr(encoded, 'base64');
  function fixture(event: typeof first.payment, retval: sdk.xdr.ScVal) {
    return {
      transactionData: {}, result: { retval, auth: [{ credentials: { type: 'sorobanCredentialsSourceAccount' } }] },
      events: [{ inSuccessfulContractCall: true, event: {
        type: { name: 'contract' }, contractId: { value: sdk.StrKey.decodeContract(event.contractId) },
        body: { v0: { topics: event.topic.map(decode), data: decode(event.value) } },
      } }],
    };
  }
  const sent = fixture(first.payment, sdk.xdr.ScVal.scvVoid());
  const intent = intentFor(sdk, { ...checkout, invoice: { ...first.invoices[1], outstandingStroops: '50000000' } }, first.payer);
  assert.deepEqual(inspectSimulation(sdk, intent, sent), { amount: '50000000', receiver: first.receiver });
  assert.throws(() => inspectSimulation(sdk, payment, sent), /invoice ID/);
  assert.throws(() => inspectSimulation(sdk, { ...intent, amount: '1' }, sent), /amount/);
  const payout = fixture(first.payout, decode(first.payout.value));
  assert.deepEqual(inspectSimulation(sdk, settlement, payout), { amount: '50000000', receiver: first.receiver });
  assert.throws(() => inspectSimulation(sdk, { ...settlement, owner: second.owner }, payout), /accounts/);
  assert.throws(() => inspectSimulation(sdk, settlement, fixture(first.payout, sdk.nativeToScVal(0n, { type: 'i128' }))), /No test XLM/);
});

test('reject wrong network, changed balance, missing signature, and swapped transaction', async () => {
  await assert.rejects(checkWallet(sdk, { ...wallet, getNetwork: async () => ({ network: 'PUBLIC' }) }, first.payer), /testnet/);
  const tx = unsigned(payment);
  const review = { intent: payment, hash: Buffer.from(tx.hash()).toString('hex'), xdr: tx.toXDR(), expires: Date.now() / 1000 + 90 };
  const response = { signedTxXdr: tx.toXDR(), signerAddress: first.payer };
  assert.throws(() => verifyEnvelope(sdk, review, response), /valid account signature/);
  assert.throws(() => verifyEnvelope(sdk, review, { ...response, signedTxXdr: unsigned(settlement).toXDR() }), /changed/);
  await assert.rejects(signReviewed(sdk, wallet, review, async () => ({
    ...checkout, invoice: { ...checkout.invoice, outstandingStroops: '10000000' },
  })), /changed/);
  await assert.rejects(signReviewed(sdk, { ...wallet, signTransaction: async () => ({ error: {} }) }, review, async () => checkout), /cancelled/);
});

test('unknown submission stays pending until found or proved expired within retained history', async () => {
  const record = { hash: first.payment.txHash, kind: 'pay', expires: 2000 };
  const lookup = (result: object) => confirmation(sdk, { getTransaction: async () => result }, record);
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 1900, oldestLedgerCloseTime: 500 }), 'pending');
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 2100, oldestLedgerCloseTime: 2000 }), 'pending');
  assert.equal(await lookup({ status: 'NOT_FOUND', latestLedgerCloseTime: 2100, oldestLedgerCloseTime: 500 }), 'expired');
  await assert.rejects(lookup({ status: 'SUCCESS', txHash: first.payout.txHash }), /different transaction/);
  assert.equal(await lookup({ status: 'FAILED', txHash: record.hash }), 'failed');
});
