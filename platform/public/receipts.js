import { assets } from './assets.js';
import { stale as delayedCheck } from './stellar.js';

const assetOf = item => item?.asset || 'XLM';
const isHash = value => /^[a-f0-9]{64}$/i.test(String(value ?? ''));
export const shortId = value => {
  const text = String(value ?? '');
  return text.length > 14 ? `${text.slice(0, 8)}…${text.slice(-5)}` : text;
};
const timestamp = value => value ? new Date(value).toLocaleString() : 'Time not recorded';
const percent = (part, total) => {
  const num = BigInt(part), den = BigInt(total);
  if (den <= 0n) return 0;
  const clamped = num >= den ? den : num < 0n ? 0n : num;
  return Number((clamped * 1000n) / den) / 10;
};
const explorerUrl = hash => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function detailRow(label, value, { esc, code }, copyLabel = '') {
  if (value === null || value === undefined || value === '') return '';
  return `<div class="proof-row"><dt>${esc(label)}</dt><dd>${copyLabel ? code(String(value), copyLabel) : `<code>${esc(value)}</code>`}</dd></div>`;
}

// Shared confirmed-transfer receipt card used on checkout, invoice detail,
// merchant receipts, client history and settlement payout history.
export function receiptCard(transfer, options, helpers) {
  const opts = typeof options === 'boolean' ? { payout: options } : (options ?? {});
  const { payout = false, bill = null, merchant = null, index = 0, total = 0, showInvoice = false } = opts;
  const { esc, money, icon, number } = helpers;
  const asset = assetOf(transfer);
  const spec = assets[asset] ?? assets.XLM;
  const verifiedHash = isHash(transfer.txHash);
  const stepTag = !payout && total > 1 ? `<span class="receipt-seq">Payment ${index + 1} of ${total}</span>` : '';
  const verb = payout ? 'collected' : 'received';
  const statusTag = payout ? 'Payout · Testnet' : 'Confirmed · Testnet';

  const summaryItems = [];
  if (payout) {
    if (merchant?.receiver) summaryItems.push(['From receiver', shortId(merchant.receiver), merchant.receiver]);
    if (merchant?.owner) summaryItems.push(['To payout account', shortId(merchant.owner), merchant.owner]);
  } else {
    if (transfer.payer) summaryItems.push(['Paid by', shortId(transfer.payer), transfer.payer]);
    if (bill && total > 1) {
      const paid = bill.payments.slice(0, index + 1).reduce((sum, p) => sum + BigInt(p.amount), 0n);
      const left = BigInt(bill.dueStroops) - paid;
      summaryItems.push(['After this payment', left > 0n ? money(left.toString(), asset) + ' left' :
        left === 0n ? 'Paid' : money((-left).toString(), asset) + ' excess', '']);
    }
    if (showInvoice && bill) summaryItems.push(['Invoice', `${number(bill)} · ${bill.customer}`, '']);
    if (bill?.id) summaryItems.push(['Invoice ID', bill.id, '']);
  }
  summaryItems.push(['Ledger', `${transfer.ledger} · ${timestamp(transfer.time)}`, '']);

  const routingNote = payout
    ? 'Sent to the fixed payout account.'
    : bill?.id
      ? `Matched ${number(bill)} by its Stellar invoice ID. No memo required.`
      : '';

  const details = [
    payout
      ? detailRow('From receiver contract', merchant?.receiver, helpers, 'Copy receiver') +
        detailRow('To permanent payout account', merchant?.owner, helpers, 'Copy payout account')
      : detailRow('Payer account', transfer.payer, helpers, 'Copy payer'),
    !payout && bill?.destination ? detailRow('Invoice address (W-address)', bill.destination, helpers, 'Copy address') : '',
    !payout && bill?.id ? detailRow('Decoded invoice ID (to_muxed_id)', bill.id, helpers, 'Copy invoice ID') : '',
    !payout && merchant?.receiver ? detailRow('Shared receiver contract', merchant.receiver, helpers, 'Copy receiver') : '',
    detailRow(`${asset} asset contract`, spec.contract, helpers, 'Copy contract'),
    spec.issuer ? detailRow('Testnet USDC issuer', spec.issuer, helpers, 'Copy issuer') : '',
    verifiedHash
      ? detailRow('Transaction hash', transfer.txHash, helpers, 'Copy transaction')
      : detailRow('Transaction', transfer.txHash, helpers),
    detailRow('Ledger event ID', transfer.eventId, helpers, 'Copy event ID'),
    detailRow('Ledger confirmed', `${transfer.ledger} · ${timestamp(transfer.time)}`, helpers),
  ].filter(Boolean).join('');

  return `<article class="transfer receipt-card${payout ? ' is-payout' : ''}" data-event="${esc(transfer.eventId)}">
    <div class="receipt-top">
      <div class="receipt-headline">
        <strong class="receipt-amount">${icon('check')}${esc(money(transfer.amount, asset))} ${verb}</strong>
        <span class="receipt-pill">${esc(statusTag)}</span>
        ${stepTag}
      </div>
      ${verifiedHash ? `<a target="_blank" rel="noreferrer" class="txlink" href="${explorerUrl(transfer.txHash)}">Stellar Expert</a>` : ''}
    </div>
    <dl class="receipt-facts">
      ${summaryItems.map(([label, display, title]) =>
        `<div><dt>${esc(label)}</dt><dd${title ? ` title="${esc(title)}"` : ''}>${esc(display)}</dd></div>`).join('')}
    </dl>
    <details class="receipt-evidence">
      <summary>Verify on Stellar</summary>
      <div class="receipt-evidence-body">
        ${routingNote ? `<p class="receipt-why">${esc(routingNote)}</p>` : ''}
        <dl>${details}</dl>
      </div>
    </details>
  </article>`;
}

// Unmatched deposit card. Never counted toward any invoice balance.
export function unmatchedCard(event, merchant, helpers) {
  const { esc, money } = helpers;
  const receiverAsset = assetOf(event);
  const sentAsset = event.sentAsset || receiverAsset;
  const wrongAsset = Boolean(event.sentAsset && event.sentAsset !== receiverAsset);
  const amountLabel = event.amount == null ? 'Amount unknown' : `${money(event.amount, sentAsset)} sent`;
  const verifiedHash = isHash(event.txHash);
  const reason = event.reason || 'No matching invoice';
  const custodyNote = wrongAsset
    ? `Sent to the ${receiverAsset} receiver, which can only pay out ${receiverAsset}. Not credited to any invoice. This deposit may not be withdrawable.`
    : 'Not credited to any invoice. Review the destination and invoice ID before taking action.';

  const details = [
    detailRow('Payer account', event.payer, helpers, 'Copy payer'),
    detailRow('Receiver contract', merchant?.receiver, helpers, 'Copy receiver'),
    event.muxedId ? detailRow('Unassigned invoice ID', event.muxedId, helpers) : '',
    detailRow('Reason not credited', reason, helpers),
    verifiedHash
      ? detailRow('Transaction hash', event.txHash, helpers, 'Copy transaction')
      : detailRow('Transaction', event.txHash, helpers),
    detailRow('Ledger event ID', event.eventId, helpers, 'Copy event ID'),
    detailRow('Ledger observed', `${event.ledger} · ${timestamp(event.time)}`, helpers),
  ].filter(Boolean).join('');

  return `<article class="transfer receipt-card is-unmatched" data-event="${esc(event.eventId)}">
    <div class="receipt-top">
      <div class="receipt-headline">
        <strong class="receipt-amount unmatched-amount">${esc(amountLabel)}</strong>
        <span class="receipt-pill unmatched-pill">Unmatched · Not credited</span>
      </div>
      ${verifiedHash ? `<a target="_blank" rel="noreferrer" class="txlink" href="${explorerUrl(event.txHash)}">Stellar Expert</a>` : ''}
    </div>
    <dl class="receipt-facts">
      <div><dt>Reason</dt><dd>${esc(reason)}</dd></div>
      ${event.payer ? `<div><dt>From</dt><dd title="${esc(event.payer)}">${esc(shortId(event.payer))}</dd></div>` : ''}
      <div><dt>Receiver currency</dt><dd>${esc(receiverAsset)}</dd></div>
      <div><dt>Ledger</dt><dd>${esc(event.ledger)} · ${esc(timestamp(event.time))}</dd></div>
    </dl>
    <p class="receipt-why unmatched-why">${esc(custodyNote)}</p>
    <details class="receipt-evidence">
      <summary>Inspect transfer details</summary>
      <div class="receipt-evidence-body"><dl>${details}</dl></div>
    </details>
  </article>`;
}

// Plain-language payment proof section rendered on issued invoices (both public
// checkout and merchant invoice detail). Never overwrites verified receipts when
// tracking is delayed.
export function invoiceProofSection(bill, merchant, { payment = false, pending = false, stale = delayedCheck }, helpers) {
  if (!bill.issued) return '';
  const { esc, money, icon, number } = helpers;
  const asset = assetOf(bill);
  const delayed = Boolean(merchant?.receiver && !merchant?.historical && stale(merchant));
  const historical = Boolean(merchant?.historical);
  const payments = bill.payments ?? [];
  const ref = number(bill);
  const paid = bill.outstandingStroops === '0';
  const overpaid = BigInt(bill.overpaidStroops || '0') > 0n;
  const partial = !paid && BigInt(bill.receivedStroops || '0') > 0n;

  if (!payments.length) {
    let pill = 'Awaiting payment';
    let pillClass = 'is-awaiting';
    let headline = 'No confirmed payment yet';
    let explanation = `Waiting for ${asset} on invoice ID ${bill.id}.`;
    if (pending) {
      pill = 'Pending confirmation';
      pillClass = 'is-pending';
      headline = 'Payment submitted. Waiting for ledger confirmation';
      explanation = 'Checking the original transaction. Do not pay again.';
    } else if (delayed) {
      pill = 'Tracking delayed';
      pillClass = 'is-stale';
      headline = merchant.ledger ? `No verified payment up to ledger ${merchant.ledger}` : 'No verified payment yet';
      explanation = 'Refresh before paying. A recent payment may still be pending.';
    }
    return `<section class="proof-section" id="payment-proof" aria-label="Payment status">
      <div class="proof-head">
        <h2>Payment status</h2>
        <span class="proof-state ${pillClass}">${esc(pill)}</span>
      </div>
      <div class="proof-banner ${pillClass}">
        <strong>${esc(headline)}</strong>
        <p>${esc(explanation)}</p>
      </div>
    </section>`;
  }

  const payers = [...new Set(payments.map(p => p.payer).filter(Boolean))];
  const latest = payments.at(-1);
  const payerDisplay = payers.length === 1 ? shortId(payers[0]) : payers.length > 1 ? `${payers.length} payers` : 'Recorded in ledger';
  const payerTitle = payers.length === 1 ? payers[0] : '';

  let bannerClass = 'is-confirmed';
  let stateLabel = delayed ? 'Last verified · Tracking delayed' : historical ? 'Recorded testnet proof' : 'Confirmed on Stellar testnet';
  let stateClass = delayed ? 'is-stale' : 'is-confirmed';
  let headline = `Paid in full · ${money(bill.receivedStroops, asset)}`;
  let explanation = `Matched ${ref} by its Stellar invoice ID (${bill.id}) across ${plural(payments.length, 'confirmed transfer')}.`;

  if (overpaid) {
    bannerClass = 'is-overpaid';
    headline = `Overpaid by ${money(bill.overpaidStroops, asset)}`;
    explanation = `${money(bill.receivedStroops, asset)} confirmed against ${money(bill.dueStroops, asset)} due for invoice ID ${bill.id}. Review the excess separately. Collection does not issue an automatic refund.`;
  } else if (partial) {
    bannerClass = 'is-partial';
    headline = `${money(bill.receivedStroops, asset)} of ${money(bill.dueStroops, asset)} received`;
    explanation = `${money(bill.outstandingStroops, asset)} still owed on ${ref}. Use the same invoice address for the balance.`;
  }

  const pct = partial ? percent(bill.receivedStroops, bill.dueStroops) : paid ? 100 : 0;
  const progress = partial ? `<div class="proof-progress" aria-label="${pct}% of invoice received">
    <svg class="proof-bar" width="100%" height="8" aria-hidden="true">
      <rect class="proof-bar-track" width="100%" height="8" rx="4"/>
      <rect class="proof-bar-fill" width="${pct}%" height="8" rx="4"/>
    </svg>
    <div class="spread"><span>${esc(money(bill.receivedStroops, asset))} received (${pct}%)</span><strong>${esc(money(bill.outstandingStroops, asset))} remaining</strong></div>
  </div>` : '';

  const staleNotice = delayed
    ? `<p class="proof-stale-note">Verified through ledger ${esc(merchant.ledger)}. Refresh for newer transfers.</p>`
    : '';

  return `<section class="proof-section" id="payment-proof" aria-label="Payment receipts and proof">
    <div class="proof-head">
      <h2>Payment receipts</h2>
      <span class="proof-state ${stateClass}">${!delayed ? icon('check') : icon('time')}${esc(stateLabel)}</span>
    </div>
    ${paid && !overpaid && !delayed ? '' : `<div class="proof-banner ${bannerClass}">
      <strong>${esc(headline)}</strong>
      <p>${esc(explanation)}</p>
      ${progress}
      <dl class="proof-summary-grid">
        <div><dt>Paid by</dt><dd${payerTitle ? ` title="${esc(payerTitle)}"` : ''}>${esc(payerDisplay)}</dd></div>
        <div><dt>Applied to</dt><dd>${esc(ref)} · ${esc(bill.customer)}</dd></div>
        <div><dt>Latest ledger</dt><dd>${esc(latest.ledger)} · ${esc(timestamp(latest.time))}</dd></div>
      </dl>
      ${staleNotice}
    </div>`}
    <div class="proof-cards">
      ${payments.map((p, index) => receiptCard(p, { bill, merchant, index, total: payments.length, payment }, helpers)).join('')}
    </div>
  </section>`;
}

// Right-column verification panel on public checkout once an invoice has no
// remaining balance (Paid or Overpaid). Replaces the active payment prompt so a
// viewer sees clear confirmation instead of an invitation to pay again.
export function checkoutProofAside(bill, merchant, { stale = delayedCheck }, helpers) {
  const { esc, money, number } = helpers;
  const asset = assetOf(bill);
  const spec = assets[asset] ?? assets.XLM;
  const delayed = Boolean(merchant?.receiver && !merchant?.historical && stale(merchant));
  const historical = Boolean(merchant?.historical);
  const overpaid = BigInt(bill.overpaidStroops || '0') > 0n;
  const payments = bill.payments ?? [];
  const latest = payments.at(-1);
  const verifiedHash = latest && isHash(latest.txHash);
  const payers = [...new Set(payments.map(p => p.payer).filter(Boolean))];
  const payerText = payers.length === 1 ? shortId(payers[0]) : payers.length > 1 ? `${payers.length} payers` : 'Verified on ledger';

  return `<section class="proof-aside ${overpaid ? 'is-overpaid' : 'is-confirmed'}" aria-label="Payment verification summary">
    ${historical ? '' : `<span class="proof-kicker">Stellar testnet · ${esc(asset)}</span>`}
    <h2>${overpaid ? 'Excess received' : 'Paid in full'}</h2>
    <p>${overpaid
      ? `${esc(money(bill.receivedStroops, asset))} was confirmed against ${esc(money(bill.dueStroops, asset))} due. Do not send another payment.`
      : `${esc(money(bill.receivedStroops, asset))} received for ${esc(number(bill))}. Do not pay again.`}</p>
    ${delayed ? `<p class="proof-aside-stale">Tracking delayed. Last verified at ledger ${esc(merchant.ledger)}.</p>` : ''}
    <dl class="proof-aside-facts">
      <div><dt>Paid by</dt><dd>${esc(payerText)}</dd></div>
      <div><dt>Transfers</dt><dd>${payments.length}</dd></div>
      <div class="fact-wide"><dt>Invoice ID</dt><dd><code>${esc(bill.id)}</code></dd></div>
      ${latest ? `<div class="fact-wide"><dt>Latest ledger</dt><dd>${esc(latest.ledger)} · ${esc(timestamp(latest.time))}</dd></div>` : ''}
    </dl>
    <div class="actions">
      ${verifiedHash ? `<a class="btn primary" target="_blank" rel="noreferrer" href="${explorerUrl(latest.txHash)}">Verify on Stellar Expert</a>` : ''}
      <button type="button" class="btn secondary" data-action="proof-jump">See receipt details</button>
    </div>
  </section>
  <details class="proof-routing">
    <summary>Verification &amp; routing details</summary>
    <dl>
      ${detailRow('Invoice address (paid, do not resend)', bill.destination, helpers, 'Copy address')}
      ${detailRow('Decoded invoice ID', bill.id, helpers, 'Copy invoice ID')}
      ${detailRow('Issued', bill.issued, helpers)}
      ${detailRow('Shared receiver contract', merchant?.receiver, helpers, 'Copy receiver')}
      ${detailRow('Fixed payout account', merchant?.owner, helpers, 'Copy payout account')}
      ${detailRow(`${asset} asset contract`, spec.contract, helpers, 'Copy contract')}
      ${spec.issuer ? detailRow('Testnet USDC issuer', spec.issuer, helpers, 'Copy issuer') : ''}
    </dl>
  </details>`;
}

// Merchant #receipts page with asset/status filters, search, and clean
// separation between confirmed invoice receipts and unmatched deposits.
export function receiptsResults(state, helpers, query = '', assetFilter = 'All assets', statusFilter = 'All statuses') {
  const { esc, money, avatar, number, badge, empty, receiver } = helpers;
  const q = query.toLowerCase().trim();
  const records = state.invoices
    .flatMap(b => (b.payments ?? []).map((p, i) => ({ b, p, index: i, total: b.payments.length })))
    .sort((a, b) => b.p.ledger - a.p.ledger || String(b.p.eventId).localeCompare(String(a.p.eventId)));

  const filtered = records.filter(({ b, p }) => {
    const asset = assetOf(p);
    if (assetFilter !== 'All assets' && asset !== assetFilter) return false;
    if (statusFilter !== 'All statuses' && b.status !== statusFilter) return false;
    if (!q) return true;
    return `${b.customer} ${number(b)} ${b.id ?? ''} ${p.payer ?? ''} ${p.txHash ?? ''} ${p.eventId ?? ''}`
      .toLowerCase().includes(q);
  });

  if (!records.length) {
    return empty('No confirmed transfers',
      'After an invoice receives a payment on Stellar testnet, you’ll see who paid, how much cleared, and the verifiable ledger receipt here.',
      helpers.link('invoices', 'View invoices'));
  }
  if (!filtered.length) {
    return empty('No matching receipts', 'Try another search, currency or invoice status.',
      '<button type="button" class="btn secondary" data-action="clear-filters">Clear filters</button>');
  }

  return filtered.map(({ b, p, index, total }) => {
    const asset = assetOf(p);
    const m = receiver(asset);
    const progress = b.status === 'Partial'
      ? `${money(b.receivedStroops, asset)} of ${money(b.dueStroops, asset)} · ${money(b.outstandingStroops, asset)} remaining`
      : b.status === 'Overpaid'
        ? `${money(b.receivedStroops, asset)} of ${money(b.dueStroops, asset)} · ${money(b.overpaidStroops, asset)} excess`
        : `${money(b.dueStroops, asset)} invoice paid in full`;
    return `<section class="sheet receipt-entry">
      <div class="receipt-entry-head">
        <a class="receipt-link" href="#invoice/${esc(b.key)}">
          ${avatar(b.customer)}
          <span class="receipt-entry-meta">
            <b>${esc(b.customer)} · ${esc(number(b))}</b>
            <small>${esc(progress)}</small>
          </span>
          ${badge(b)}
        </a>
      </div>
      ${receiptCard(p, { bill: b, merchant: m, index, total }, helpers)}
    </section>`;
  }).join('');
}

export function receiptsPage(state, helpers) {
  const { heading, syncLine, totalsByAsset, receiver, esc } = helpers;
  const records = state.invoices.flatMap(b => (b.payments ?? []).map(p => ({ b, p })));
  const unmatched = state.unmatched ?? [];
  const receivers = Object.values(state.receivers ?? { XLM: state.merchant });
  const assetFilters = ['All assets', ...Object.keys(assets)];
  const statusFilters = ['All statuses', 'Paid', 'Partial', 'Overpaid'];

  const summary = records.length || unmatched.length ? `<div class="summary-band receipts-band">
    <div>
      <span>Confirmed invoice payments · ${records.length}</span>
      <strong>${records.length ? esc(totalsByAsset(records.map(r => r.p), 'amount')) : 'None yet'}</strong>
    </div>
    ${unmatched.length ? `<button type="button" class="unmatched-jump" data-action="scroll-unmatched">${esc(plural(unmatched.length, 'unmatched transfer'))}</button>` : ''}
  </div>` : '';

  const controls = records.length ? `<div class="receipts-controls"><div class="filters">
    ${helpers.searchBox('Find client, invoice, payer or tx')}
    <select id="receipt-asset" aria-label="Filter receipts by asset">${assetFilters.map(v => `<option>${v}</option>`).join('')}</select>
    <select id="receipt-status" aria-label="Filter receipts by invoice status">${statusFilters.map(v => `<option>${v}</option>`).join('')}</select>
  </div></div>` : '';

  const unmatchedSection = unmatched.length ? `<section class="unmatched-section" id="unmatched-transfers" aria-label="Unmatched transfers">
    <div class="unmatched-head">
      <h2>Unmatched transfers</h2>
      <p class="subtle">Excluded from invoice totals.</p>
    </div>
    <div class="stack">
      ${unmatched.map(e => unmatchedCard(e, receiver(assetOf(e)), helpers)).join('')}
    </div>
  </section>` : '';

  return `${heading('Receipts')}
    ${summary}
    ${receivers.map(syncLine).join('')}
    ${controls}
    <div class="stack" id="results">${receiptsResults(state, helpers)}</div>
    ${unmatchedSection}`;
}

export function revealReceipt(root, eventId) {
  const card = [...root.querySelectorAll('.receipt-card[data-event]')].find(el => el.dataset.event === eventId);
  if (!card) return false;
  const target = card.closest('.receipt-entry') ?? card;
  const evidence = card.querySelector('.receipt-evidence');
  evidence.open = true;
  target.classList.add('selected-receipt');
  evidence.querySelector('summary').focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start', behavior: 'instant' });
  return true;
}
