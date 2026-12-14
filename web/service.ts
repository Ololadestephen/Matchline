import assert from 'node:assert/strict';
import archiveImport from '../evidence/reconciliation-bc.json' with { type: 'json' };
import receiptBImport from '../evidence/receipt.json' with { type: 'json' };
import receiptCImport from '../evidence/receipt-c.json' with { type: 'json' };
import type { Extra, Pair, Transfer } from '../reconciliation/domain.ts';
import { sync, type Anchor, type Read } from '../reconciliation/sync.ts';
import type { EventRecord, Snapshot, Store } from '../reconciliation/store.ts';

type InvoiceView = Snapshot['invoices'][number];
type Archive = {
  invoices: InvoiceView[];
  events: Omit<EventRecord, 'ledgerClosedAt'>[];
  runs: { checkpoint: Snapshot['checkpoint'] }[];
};

const archive = archiveImport as unknown as Archive;
const receiptB = receiptBImport as unknown as { invoices: Pair; event: Transfer };
const receiptC = receiptCImport as unknown as { invoice: Extra; event: Transfer };

export function parseAmount(value: unknown) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,7})?$/.test(value)) {
    throw Error('Enter a positive amount with up to 7 decimal places.');
  }
  const [whole, part = ''] = value.split('.');
  const amount = BigInt(whole) * 10000000n + BigInt(part.padEnd(7, '0'));
  if (amount <= 0n || amount > 9223372036854775807n) throw Error('Amount outside the test XLM range.');
  return amount;
}

export class Service {
  readonly store: Store;
  readonly demo: boolean;
  readonly options: { read?: Read; initialAnchor?: Anchor };
  private active?: Promise<void>;
  private checked = 0;

  constructor(store: Store, demo: boolean, options: { read?: Read; initialAnchor?: Anchor } = {}) {
    this.store = store;
    this.demo = demo;
    this.options = options;
    if (demo) assert.deepEqual(store.pair, receiptB.invoices, 'Demo store does not match the archived pair');
  }

  refresh(force = false): Promise<void> {
    if (this.active) return this.active;
    if (!force && Date.now() - this.checked < 15000) return Promise.resolve();
    this.active = sync(this.store, this.options)
      .then(() => {})
      .finally(() => {
        this.checked = Date.now();
        this.active = undefined;
      });
    return this.active;
  }

  async create(label: unknown, amount: unknown) {
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 48 || /[\u0000-\u001f\u007f]/.test(label)) {
      throw Error('Use a label of 1 to 48 characters.');
    }
    const stroops = parseAmount(amount);
    await this.refresh(true);
    return this.store.createInvoice(label.trim(), stroops, this.store.point().revision);
  }

  view(scope: 'merchant' | 'demo' | string) {
    const { checkpoint: p, invoices, events } = this.store.snapshot();
    const { payer, receiver, assetContract } = this.store.pair;
    const historical = this.demo && !p.lastSuccess;
    const stale = Boolean(p.error);
    const source = historical
      ? 'historical'
      : stale
        ? 'stale'
        : this.active
          ? 'checking'
          : this.checked && p.lastSuccess && Date.now() - this.checked < 60000
            ? 'online'
            : 'saved';
    const rows = historical ? archive.invoices : invoices;
    const receipts = historical
      ? archive.events.map(e => ({
          ...e,
          ledgerClosedAt: e.id === receiptB.event.id ? receiptB.event.ledgerClosedAt : receiptC.event.ledgerClosedAt,
        }))
      : events;
    const baseIds = [this.store.pair.A.id, this.store.pair.B.id];
    if (this.demo) baseIds.push(receiptC.invoice.id);
    const visible = rows.filter(row => scope === 'merchant' || (scope === 'demo' ? baseIds.includes(row.id) : row.id === scope));
    const payments = receipts.filter(e => e.invoiceId !== null && visible.some(row => row.id === e.invoiceId));
    const last = historical ? archive.runs.at(-1)!.checkpoint : p;
    return {
      source,
      checking: Boolean(this.active),
      ledger: last.lastSuccess ? last.ledger : null,
      lastSuccess: last.lastSuccess,
      receiver,
      payer,
      assetContract,
      merchant: scope === 'merchant',
      demo: this.demo,
      invoices: visible,
      payments,
      unmatched: scope === 'merchant' ? events.filter(e => e.reason !== null) : [],
    };
  }
}
