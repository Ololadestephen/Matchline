import assert from 'node:assert/strict';
import test from 'node:test';
import proof from '../evidence/reconciliation-release.json' with { type: 'json' };
import settlement from '../evidence/settlement.json' with { type: 'json' };
import { merchantTransfer } from '../reconciliation/domain.ts';
import { rebuild } from './journal.ts';
import { invoice } from '../invoices.mjs';

const { events, steps, unknown, receiver, owner, workspace, journal } = proof;
const routes = steps[0].invoices;
const project = (input = events) => rebuild(proof, 'XLM', routes, input);
test('Testnet release gate: independent rebuild matches each persisted checkpoint and receipt', () => {
  assert.ok(
    settlement.merchants.some(
      (m) => m.receiver === receiver && m.owner === owner && m.workspace === workspace,
    ),
  );
  assert.equal(steps.length, 5);
  assert.equal(events.length, 4);
  assert.equal(new Set(events.map((e) => e.event.txHash)).size, 4);
  assert.deepEqual(
    routes.map((r) => r.dueStroops),
    ['50000000', '50000000'],
  );
  const [a, b] = routes;
  assert.deepEqual(
    journal.map((r) => r.invoiceId),
    [b.id, b.id, a.id, null],
  );
  assert.deepEqual(
    journal.map((r) => r.amount),
    ['30000000', '20000000', '50000000', '10000000'],
  );
  assert.notEqual(journal[0].payer, journal[1].payer);
  assert.equal(journal[3].reason, 'unknown muxed ID');
  assert.equal(invoice(receiver, unknown.id).destination, unknown.destination);
  const unassigned = merchantTransfer(
    receiver,
    owner,
    [{ id: unknown.id, afterLedger: steps[0].ledger }],
    events[3],
  );
  assert.ok(typeof unassigned !== 'string' && unassigned.kind === 'payment' && unassigned.id === unknown.id);
  for (const [i, step] of steps.entries()) {
    assert.match(step.hash, /^[a-f0-9]{64}$/);
    if (i)
      assert.ok(
        steps[i - 1].ledger < events[i - 1].event.ledger && events[i - 1].event.ledger <= step.ledger,
      );
    const rebuilt = project(events.slice(0, i));
    assert.deepEqual(rebuilt.journal, journal.slice(0, i));
    assert.equal(step.unmatched, i === 4 ? 1 : 0);
    assert.deepEqual(
      step.invoices,
      rebuilt.invoices.map(({ receivedStroops, outstandingStroops, status }, j) => ({
        ...routes[j],
        receivedStroops,
        outstandingStroops,
        status,
      })),
    );
  }
  const full = project();
  assert.deepEqual(project([...events.toReversed(), ...events]), full);
  assert.deepEqual(
    [full.received, full.allocated, full.review, full.unexplained, full.outstanding],
    [110000000n, 100000000n, 10000000n, 0n, 0n],
  );
});
test('distinct event indexes in one transaction survive replay; conflicting copies fail', () => {
  const first = events[0];
  const second = { ...first, event: { ...first.event, id: first.event.id.slice(0, -1) + '1' } };
  const result = project([first, second, second]);
  assert.equal(result.journal.length, 2);
  assert.equal(result.received, 60000000n);
  assert.equal(result.allocated, 50000000n);
  assert.equal(result.review, 10000000n);
  assert.throws(() => project([first, { ...first, tx: { ...first.tx, status: 'FAILED' } }]), /Conflicting/);
  assert.throws(() => rebuild({ ...proof, network: 'other' }, 'XLM', routes, events));
});
