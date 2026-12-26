import assert from 'node:assert/strict';
import { Networks } from '@stellar/stellar-sdk';
import { invoice } from '../invoices.mjs';
import {
  depositEvidence,
  merchantTransfer,
  totals,
  type Checked,
  type AssetCode,
} from '../reconciliation/domain.ts';
import { assets } from './public/assets.js';

type Route = { id: string; destination: string; dueStroops: string; afterLedger: number };
type Scope = { network: string; receiver: string; owner: string };

// Reconstruct one receiver's inbound asset from raw confirmations. Never seed
// balances from bills, stored reasons, or the materialized transfer-to-bill join.
export function rebuild(scope: Scope, asset: AssetCode, routes: Route[], events: Checked[]) {
  const { network, receiver, owner } = scope;
  assert.equal(network, Networks.TESTNET);
  const balances = new Map<string, bigint>();
  for (const route of routes) {
    assert.equal(invoice(receiver, route.id).destination, route.destination);
    assert.match(route.dueStroops, /^[1-9]\d*$/);
    assert.ok(Number.isSafeInteger(route.afterLedger) && route.afterLedger > 0);
    assert.ok(!balances.has(route.id));
    balances.set(route.id, 0n);
  }
  const seen = new Map<string, Checked>();
  const journal = [];
  let received = 0n,
    review = 0n,
    allocated = 0n,
    outstanding = 0n;
  for (const checked of events.toSorted((a, b) => a.event.id.localeCompare(b.event.id))) {
    const { event } = checked;
    assert.match(event.id, /^\d{19}-\d{10}$/);
    assert.equal(BigInt(event.id.split('-')[0]) >> 32n, BigInt(event.ledger));
    const prior = seen.get(event.id);
    if (prior) {
      assert.deepEqual(checked, prior, 'Conflicting event');
      continue;
    }
    seen.set(event.id, checked);
    const result = merchantTransfer(receiver, owner, routes, checked, asset);
    const deposit = depositEvidence(receiver, checked);
    if (!deposit || event.contractId !== assets[asset].contract) continue;
    received += BigInt(deposit.amount);
    let invoiceId = null;
    if (typeof result === 'string') review += BigInt(deposit.amount);
    else {
      assert.equal(result.kind, 'payment');
      invoiceId = result.id;
      balances.set(result.id, balances.get(result.id)! + result.amount);
    }
    journal.push({
      eventId: event.id,
      invoiceId,
      ...deposit,
      reason: typeof result === 'string' ? result : null,
    });
  }
  const invoices = routes.map(({ id, dueStroops }) => {
    const receivedStroops = balances.get(id)!.toString();
    const summary = totals({ receivedStroops, dueStroops });
    outstanding += BigInt(summary.outstandingStroops);
    allocated += BigInt(dueStroops) - BigInt(summary.outstandingStroops);
    review += BigInt(summary.overpaidStroops);
    return { id, receivedStroops, ...summary };
  });
  const unexplained = received - allocated - review;
  assert.equal(unexplained, 0n, 'Unbalanced receipt journal');
  return { journal, invoices, received, allocated, review, unexplained, outstanding };
}
