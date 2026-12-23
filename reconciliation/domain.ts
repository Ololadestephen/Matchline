import assert from 'node:assert/strict';
import { Networks, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { invoice } from '../invoices.mjs';
import { assets } from '../platform/public/assets.js';

export type AssetCode = keyof typeof assets;

export type Seed = ReturnType<typeof invoice>;
export type Pair = {
  network: string;
  assetContract: string;
  receiver: string;
  payer: string;
  afterLedger: number;
  A: Seed;
  B: Seed;
};
export type Extra = Seed & { afterLedger: number };
export type Transfer = {
  id: string;
  txHash: string;
  ledger: number;
  ledgerClosedAt: string;
  type: string;
  contractId: string;
  topic: string[];
  value: string;
};
export type Confirmation = {
  status: string;
  txHash?: string;
  ledger?: number;
};
export type Checked = { event: Transfer; tx: Confirmation };
export type Row = Seed & {
  label: string;
  afterLedger: number;
  receivedStroops: string;
};

export function totals(row: Pick<Row, 'dueStroops' | 'receivedStroops'>) {
  const paid = BigInt(row.receivedStroops);
  const due = BigInt(row.dueStroops);
  const status = paid === 0n ? 'Awaiting' : paid < due ? 'Partial' : paid === due ? 'Paid' : 'Overpaid';
  return {
    status,
    outstandingStroops: (paid < due ? due - paid : 0n).toString(),
    overpaidStroops: (paid > due ? paid - due : 0n).toString(),
  };
}

export function balance(row: Row) {
  return { ...row, ...totals(row) };
}

export type Allocation = { id: string; amount: bigint };

type Binding = Pick<Pair, 'network' | 'receiver'> & { payer: string | null };

function sacTransfer({ event: e, tx }: Checked, code: AssetCode) {
  assert.ok(typeof e.id === 'string' && e.id.length > 0 && Number.isSafeInteger(e.ledger) && e.ledger > 0);
  assert.match(e.txHash, /^[0-9a-f]{64}$/);
  if (tx.status !== 'SUCCESS' && tx.status !== 'FAILED') {
    throw Error(`Transaction not finalized: ${e.txHash}`);
  }
  assert.equal(tx.txHash, e.txHash, 'Transaction hash mismatch');
  assert.equal(tx.ledger, e.ledger, 'Transaction ledger mismatch');
  if (tx.status === 'FAILED') return 'failed transaction';
  const expected = assets[code];
  if (e.type !== 'contract' || e.contractId !== expected.contract) return 'wrong asset or event type';

  const topics = e.topic.map(s => xdr.ScVal.fromXdr(s, 'base64'));
  if (
    topics.length !== 4 ||
    topics[0].type !== 'scvSymbol' ||
    topics[1].type !== 'scvAddress' ||
    topics[2].type !== 'scvAddress' ||
    topics[3].type !== 'scvString'
  ) {
    return 'wrong topics';
  }
  const [kind, from, to, asset] = topics.map(t => scValToNative(t));
  if (kind !== 'transfer' || asset !== expected.topic) {
    return code === 'XLM' ? 'not a native transfer' : 'wrong USDC transfer or issuer';
  }
  return { code, from, to, value: xdr.ScVal.fromXdr(e.value, 'base64') };
}

type Routes = (Pick<Row, 'id' | 'afterLedger'> & { asset?: AssetCode })[];

function parseMuxedMap(v: xdr.ScVal): { amount: bigint; id: string } | string {
  if (v.type !== 'scvMap' || !v.map) return 'missing muxed ID';
  if (v.map.length !== 2) return 'invalid transfer fields';
  const [amount, id] = v.map;
  const validKeys = amount.key.type === 'scvSymbol' && scValToNative(amount.key) === 'amount' &&
    id.key.type === 'scvSymbol' && scValToNative(id.key) === 'to_muxed_id';
  if (!validKeys || amount.val.type !== 'scvI128' || id.val.type !== 'scvU64') {
    return 'invalid transfer fields';
  }
  const value: bigint = scValToNative(amount.val);
  if (value <= 0n) return 'nonpositive amount';
  return { amount: value, id: id.val.value.toString() };
}

function allocate(pair: Binding, rows: Routes, ledger: number, transfer: ReturnType<typeof sacTransfer>): Allocation | string {
  if (typeof transfer === 'string') return transfer;
  const { from, to, value: v } = transfer;
  if (to !== pair.receiver) return 'wrong receiver';
  if (!StrKey.isValidEd25519PublicKey(from) || (pair.payer !== null && from !== pair.payer)) return 'unsupported payer';
  const parsed = parseMuxedMap(v);
  if (typeof parsed === 'string') return parsed;
  const row = rows.find(r => r.id === parsed.id && (r.asset === undefined || r.asset === transfer.code));
  if (!row) return 'unknown muxed ID';
  if (ledger <= row.afterLedger) return 'before invoice';
  return { id: row.id, amount: parsed.amount };
}

export function classify(pair: Binding, rows: Routes, checked: Checked) {
  assert.equal(pair.network, Networks.TESTNET);
  return allocate(pair, rows, checked.event.ledger, sacTransfer(checked, 'XLM'));
}

// A valid deposit can fail invoice matching. Retain the sender and amount for
// investigation, but never present a malformed or failed transfer as received.
export function depositEvidence(receiver: string, checked: Checked) {
  const code = checked.event.contractId === assets.USDC.contract ? 'USDC' : 'XLM';
  const transfer = sacTransfer(checked, code);
  if (typeof transfer === 'string' || transfer.to !== receiver) return;
  const { value } = transfer;
  const fields = value.type === 'scvMap' ? value.map?.filter(({ key }) =>
    key.type === 'scvSymbol' && scValToNative(key) === 'amount') : undefined;
  const amount = fields?.length === 1 ? fields[0].val : value;
  if (amount.type !== 'scvI128') return;
  const units: bigint = scValToNative(amount);
  if (units > 0n) return { payer: transfer.from, amount: units.toString() };
}

export function merchantTransfer(receiver: string, owner: string, rows: Routes, checked: Checked, asset: AssetCode = 'XLM') {
  const other = asset === 'USDC' ? 'XLM' : 'USDC';
  const code = checked.event.contractId === assets[other].contract ? other : asset;
  const transfer = sacTransfer(checked, code);
  if (typeof transfer === 'string') return transfer;
  if (code !== asset) {
    return transfer.to === receiver ? `wrong asset: ${code} sent to ${asset} receiver` : 'wrong payout asset';
  }
  // settle() sends to an ordinary account, not a muxed invoice destination.
  if (transfer.from === receiver) {
    if (transfer.to !== owner || transfer.value.type !== 'scvI128') return 'invalid payout destination or amount';
    const amount: bigint = scValToNative(transfer.value);
    if (amount <= 0n) return 'nonpositive payout';
    return { kind: 'payout' as const, amount, from: receiver };
  }
  const allocation = allocate({ network: Networks.TESTNET, receiver, payer: null }, rows, checked.event.ledger, transfer);
  return typeof allocation === 'string' ? allocation : { kind: 'payment' as const, ...allocation, from: transfer.from };
}
