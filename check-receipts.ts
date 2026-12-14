import assert from 'node:assert/strict';
import { Address, nativeToScVal } from '@stellar/stellar-sdk';
import pair from './evidence/invoices.json' with { type: 'json' };
import third from './evidence/invoice-c.json' with { type: 'json' };
import b from './evidence/receipt.json' with { type: 'json' };
import c from './evidence/receipt-c.json' with { type: 'json' };
import archive from './evidence/reconciliation-bc.json' with { type: 'json' };
import { invoice, sac, validatePair } from './invoices.mjs';
import { balance, classify, type Row, type Transfer } from './reconciliation/domain.ts';
import { ledgerHash, testnetHead } from './reconciliation/sync.ts';
import { endpoint, rpc } from './rpc.mjs';

const receipts = [b, c];

function checkCapture() {
  validatePair(pair);
  assert.deepEqual(b.invoices, pair);
  assert.deepEqual(c.invoice, third.C);
  assert.deepEqual(third.C, { ...invoice(pair.receiver, third.C.id), afterLedger: third.anchor.sequence });
  assert.equal(new Set([pair.A.id, pair.B.id, third.C.id]).size, 3);
  assert.ok(b.event.ledger < third.C.afterLedger);
  const rows: Row[] = [
    { label: 'A', ...pair.A, afterLedger: pair.afterLedger, receivedStroops: '0' },
    { label: 'B', ...pair.B, afterLedger: pair.afterLedger, receivedStroops: '0' },
    { label: 'C', ...third.C, receivedStroops: '0' },
  ];
  const events = receipts.map(({ event, transaction, decoded }, index) => {
    const row = rows[index + 1];
    const amount = index === 0 ? '50000000' : '30000000';
    assert.match(event.id, /^\d{19}-\d{10}$/);
    assert.equal(BigInt(event.id.split('-')[0]) >> 32n, BigInt(event.ledger));
    const tx = { ...transaction, txHash: transaction.hash };
    assert.deepEqual(classify(pair, rows, { event, tx }), { id: row.id, amount: BigInt(amount) });
    assert.deepEqual(decoded, {
      kind: 'transfer', from: pair.payer, to: pair.receiver, asset: 'native',
      amountStroops: amount, to_muxed_id: row.id,
    });
    row.receivedStroops = amount;
    return { id: event.id, ledger: event.ledger, txHash: event.txHash, invoiceId: row.id, amount, reason: null };
  });
  assert.deepEqual(events, archive.events);
  const totals = rows.map(balance);
  assert.deepEqual(totals, archive.invoices);
  assert.deepEqual(
    totals.map(({ status, receivedStroops, outstandingStroops }) => ({ status, receivedStroops, outstandingStroops })),
    [b.A, b.B, c.C],
  );
}

async function checkNetwork() {
  // Freeze the original proof window, not the merchant's current balances.
  const startLedger = pair.afterLedger + 1;
  const endLedger = c.event.ledger + 1;
  const head = await testnetHead();
  assert.ok(startLedger >= head.oldestLedger, 'Proof expired from RPC; use --offline for historical checks');
  assert.ok(endLedger - startLedger <= 10000 && endLedger <= head.latestLedger + 1);
  const transfer = nativeToScVal('transfer', { type: 'symbol' }).toXdr('base64');
  const recipient = new Address(pair.receiver).toScVal().toXdr('base64');
  const [hash, page, transactions] = await Promise.all([
    ledgerHash(rpc, third.anchor.sequence),
    rpc('getEvents', {
      startLedger, endLedger,
      filters: [{ type: 'contract', contractIds: [sac], topics: [[transfer, '*', recipient, '*']] }],
      pagination: { limit: 3 },
    }),
    Promise.all(receipts.map(r => rpc('getTransaction', { hash: r.transaction.hash }))),
  ]);
  assert.equal(hash, third.anchor.hash, 'Ledger history changed');
  assert.ok(page.oldestLedger <= startLedger && page.latestLedger >= endLedger - 1);
  assert.equal(page.events.length, 2, 'Expected exactly two receiver transfers in the recorded window');
  for (const [i, { event }] of receipts.entries()) {
    const tx = transactions[i];
    assert.equal(tx.status, 'SUCCESS');
    assert.equal(tx.txHash, event.txHash);
    assert.equal(tx.ledger, event.ledger);
    const live: Transfer = page.events[i];
    assert.deepEqual(live, event, `RPC event differs from ${event.id}`);
  }
  console.log(`Live read-only verification: ${endpoint}, ledgers ${startLedger}-${endLedger - 1}`);
}

const args = process.argv.slice(2);
assert.ok(!args.length || (args.length === 1 && args[0] === '--offline'), 'Usage: check-receipts.ts [--offline]');
checkCapture();
if (args.length) console.log('Historical evidence only. Network finality was not checked.');
else await checkNetwork();
for (const { label, status, receivedStroops, outstandingStroops } of archive.invoices) {
  console.log(`${label}: ${status}, received ${receivedStroops}, outstanding ${outstandingStroops} stroops`);
}
