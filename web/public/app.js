const $ = (s) => document.querySelector(s);
const { mode, share } = document.documentElement.dataset;
const [, page, id] = location.pathname.split('/');
const merchant = mode === 'merchant' && page !== 'demo';
const home = page === 'demo' ? '/demo' : '/';
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function xlm(v) {
  const n = BigInt(v);
  const f = String(n % 10000000n)
    .padStart(7, '0')
    .replace(/0+$/, '');
  return String(n / 10000000n) + (f ? '.' + f : '');
}
const client = { A: 'Kite Studio', B: 'Orbit Works', C: 'Clover & Co.' };
const title = (row) => (['A', 'B', 'C'].includes(row.label) ? `Invoice ${row.label}` : row.label);
const payLink = (row) => `${share}/pay/${row.id}`;
const endpoint = '/api/invoices' + (id ? '/' + id : '');
let data;

const maxStroops = 9223372036854775807n;
let inFlight;
let checking = false;
let manualController;
let manualBefore;
let structureSignature = '';
let recheckTimer;
let toastTimer;
const htmlCache = new WeakMap();
function setHTML(el, html) {
  if (htmlCache.get(el) !== html) {
    el.innerHTML = html;
    htmlCache.set(el, html);
  }
}
let creating = false;
let formError = '';
let draft = { label: '', amount: '' };
let composerState = { type: 'form' };

const paths = {
  check:
    '<path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  clock:
    '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3.4 2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  partial:
    '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 4.8a7.2 7.2 0 0 1 0 14.4Z" fill="currentColor" opacity=".75"/>',
  over: '<path d="M12 4 21 20H3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9v5M12 17h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  arrow:
    '<path d="M4 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  chevron:
    '<path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  link: '<path d="M9.5 14.5 14.5 9.5M8 11l-2.2 2.2a4 4 0 0 0 5.7 5.7l2.2-2.2M16 13l2.2-2.2a4 4 0 0 0-5.7-5.7L10.3 7.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  plus: '<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  refresh:
    '<path d="M19 12a7 7 0 1 1-2.05-4.95M19 4v5h-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  external:
    '<path d="M8 5H5.5A1.5 1.5 0 0 0 4 6.5v12A1.5 1.5 0 0 0 5.5 20h12a1.5 1.5 0 0 0 1.5-1.5V16M14 4h6v6M20 4 10.5 13.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  back: '<path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}
function tile(label) {
  if (label === 'A')
    return `<span class="tile tile-a" aria-hidden="true"><svg viewBox="0 0 28 28"><g fill="none" stroke="#e76f24" stroke-width="2.5" stroke-linecap="round"><path d="M14 4v20"/><path d="M14 4v20" transform="rotate(30 14 14)"/><path d="M14 4v20" transform="rotate(60 14 14)"/><path d="M14 4v20" transform="rotate(90 14 14)"/><path d="M14 4v20" transform="rotate(120 14 14)"/><path d="M14 4v20" transform="rotate(150 14 14)"/></g><circle cx="14" cy="14" r="3.2" fill="#e76f24"/></svg></span>`;
  if (label === 'B')
    return `<span class="tile tile-b" aria-hidden="true"><svg viewBox="0 0 28 28"><g fill="none" stroke="#315ec9" stroke-width="2.3"><ellipse cx="14" cy="14" rx="10" ry="5.2" transform="rotate(-28 14 14)"/><ellipse cx="14" cy="14" rx="10" ry="5.2" transform="rotate(28 14 14)"/></g></svg></span>`;
  if (label === 'C')
    return `<span class="tile tile-c" aria-hidden="true"><svg viewBox="0 0 28 28"><g fill="#139b78"><ellipse cx="14" cy="8" rx="4.7" ry="5.4"/><ellipse cx="14" cy="20" rx="4.7" ry="5.4"/><ellipse cx="8" cy="14" rx="5.4" ry="4.7"/><ellipse cx="20" cy="14" rx="5.4" ry="4.7"/></g><circle cx="14" cy="14" r="3" fill="#d8f5e7"/></svg></span>`;
  return `<span class="tile tile-custom" aria-hidden="true"><svg viewBox="0 0 28 28"><path d="M8 3.8h12v20.4l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5Z" fill="none" stroke="#2f6e8e" stroke-width="1.9" stroke-linejoin="round"/><path d="M11 9h6M11 13h6M11 17h4" stroke="#2f6e8e" stroke-width="1.8" stroke-linecap="round"/></svg></span>`;
}
function hrefFor(path) {
  return merchant ? path : `${share}${path}`;
}
function shortId(value) {
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-5)}` : value;
}
function statusIcon(status) {
  return status === 'Paid'
    ? 'check'
    : status === 'Partial'
      ? 'partial'
      : status === 'Overpaid'
        ? 'over'
        : 'clock';
}
function badge(status) {
  return `<span class="badge ${esc(status.toLowerCase())}">${icon(statusIcon(status))}${esc(status)}</span>`;
}
function fmtTime(value) {
  if (!value) return 'never';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? esc(value)
    : date
        .toISOString()
        .replace('T', ' ')
        .replace(/\.\d{3}Z/, ' UTC');
}
function amountLines(row) {
  const due = xlm(row.dueStroops),
    received = xlm(row.receivedStroops),
    outstanding = xlm(row.outstandingStroops);
  if (row.status === 'Paid') return [`${due} test XLM`, 'Paid in full'];
  if (row.status === 'Partial')
    return [`${received} of ${due} test XLM`, `${outstanding} test XLM outstanding`];
  if (row.status === 'Overpaid')
    return [`${received} test XLM`, `${xlm(row.overpaidStroops)} test XLM overpaid`];
  return [`${due} test XLM`, `${outstanding} test XLM outstanding`];
}
function validAmount(value) {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,11})(\.[0-9]{1,7})?$/.test(value)) return false;
  const [whole, part = ''] = value.split('.');
  const amount = BigInt(whole) * 10000000n + BigInt(part.padEnd(7, '0'));
  return amount > 0n && amount <= maxStroops;
}
function query(force = false) {
  const params = new URLSearchParams();
  if (page === 'demo') params.set('demo', '1');
  if (force) params.set('check', '1');
  const qs = params.toString();
  return endpoint + (qs ? `?${qs}` : '');
}
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}
function netMarkup(d, unavailable = false) {
  if (unavailable)
    return `<span class="netdot" aria-hidden="true"></span><span>Connection unavailable</span>`;
  const state = d?.source || 'loading';
  const online = state === 'online';
  const text =
    {
      online: 'Testnet online',
      checking: 'Checking testnet',
      stale: 'Testnet stale',
      historical: 'Historical demo',
      saved: 'Saved state',
      loading: 'Checking testnet',
    }[state] || 'Saved state';
  return `<span class="netdot${online ? ' online' : ''}" aria-hidden="true"></span><span>${text}</span>`;
}
function setDocumentTitle(d) {
  const row = id && d?.invoices?.[0];
  const name = row
    ? title(row)
    : page === 'welcome'
      ? 'Welcome'
      : page === 'receipts'
        ? 'Receipts'
        : page === 'demo'
          ? 'Demo invoices'
          : 'Invoices';
  document.title = `${name} · Matchline`;
}
function renderHeader(d, unavailable = false) {
  document.body.dataset.page = page || 'workbench';
  setHTML($('#network'), netMarkup(d, unavailable));
  const nav = $('nav');
  if (mode === 'public' && id) {
    setHTML(nav, '');
    return;
  }
  if (page === 'welcome') {
    setHTML(
      nav,
      `<a href="#how">How it works</a><a href="${esc(share)}/receipts">Receipts</a><a class="primary" href="${esc(share)}/demo">Open app</a>`,
    );
    return;
  }
  const invoicesHref = merchant ? home : `${share}/demo`;
  const receiptsHref = merchant ? '/receipts' : `${share}/receipts`;
  const invoiceCurrent = !id && page !== 'receipts' ? ' aria-current="page"' : '';
  const receiptCurrent = page === 'receipts' ? ' aria-current="page"' : '';
  setHTML(
    nav,
    `<a href="${esc(invoicesHref)}"${invoiceCurrent}>Invoices</a><a href="${esc(receiptsHref)}"${receiptCurrent}>Receipts</a>`,
  );
}
function renderNotice(d) {
  const box = $('#notice');
  if (page === 'welcome') {
    setHTML(box, '');
    return;
  }
  const retry = checking
    ? '<span>Checking…</span>'
    : '<button type="button" class="btn small secondary" data-check>Retry</button>';
  const seen = d.lastSuccess
    ? ` Last success: ledger ${esc(d.ledger ?? 'unknown')}, ${fmtTime(d.lastSuccess)}.`
    : '';
  if (d.source === 'historical') {
    const text = d.checking
      ? 'Loading saved demo while we check testnet.'
      : 'Showing retained historical demo evidence. Live testnet is unavailable.';
    setHTML(box, `<div class="notice info">${icon('clock')}<span>${text}${seen}</span>${retry}</div>`);
  } else if (d.source === 'stale')
    setHTML(
      box,
      `<div class="notice">${icon('clock')}<span>Synchronization is stale.${seen}</span>${retry}</div>`,
    );
  else if (d.source === 'saved')
    setHTML(
      box,
      `<div class="notice info">${icon('clock')}<span>Showing saved local state, not a current network check.${seen}</span>${retry}</div>`,
    );
  else setHTML(box, '');
}
function renderSync(d) {
  if (page === 'welcome') {
    setHTML($('#sync'), '');
    return;
  }
  const retry =
    (d.source === 'stale' || d.source === 'saved' || d.source === 'historical') && !checking
      ? '<button type="button" data-check>Retry</button>'
      : '';
  const ledger = d.ledger === null ? 'not scanned' : `ledger ${esc(d.ledger)}`;
  setHTML(
    $('#sync'),
    `${icon('refresh')}<span>${d.checking ? 'Checking now' : d.source === 'online' ? 'Synced' : 'Last available'} · ${ledger} · ${fmtTime(d.lastSuccess)}</span>${retry}`,
  );
}
function captureViewState() {
  const active = document.activeElement;
  const field =
    active instanceof HTMLInputElement && active.closest('#composer')
      ? { id: active.id, selectionStart: active.selectionStart, selectionEnd: active.selectionEnd }
      : null;
  return { openDetails: [...document.querySelectorAll('#content details')].map((el) => el.open), field };
}
function restoreViewState(state) {
  document.querySelectorAll('#content details').forEach((el, index) => {
    if (state.openDetails[index]) el.open = true;
  });
  if (!state.field) return;
  const field = document.getElementById(state.field.id);
  if (!(field instanceof HTMLInputElement)) return;
  field.focus();
  try {
    field.setSelectionRange(state.field.selectionStart, state.field.selectionEnd);
  } catch {}
}
function render(d, forceStructure = false) {
  data = d;
  setDocumentTitle(d);
  renderHeader(d);
  renderNotice(d);
  renderSync(d);
  const composerDisabled = creating || d.source === 'stale' || d.source === 'historical';
  const signature = JSON.stringify([
    d.invoices,
    d.payments,
    d.unmatched,
    d.source === 'online',
    composerDisabled,
    checking,
    d.merchant,
    d.demo,
    d.receiver,
    d.payer,
    d.assetContract,
  ]);
  if (!forceStructure && signature === structureSignature) return;
  const viewState = captureViewState();
  structureSignature = signature;
  if (page === 'welcome') renderWelcome();
  else if (id) renderDetail(d);
  else if (page === 'receipts') renderReceipts(d);
  else if (page === '' || page === 'demo') renderWorkbench(d);
  else renderNotFound();
  restoreViewState(viewState);
}
function rowHtml(row) {
  const [amount, sub] = amountLines(row);
  const hasPayments = data.payments.some((event) => event.invoiceId === row.id);
  const href = hrefFor(`${hasPayments ? '/receipt' : '/pay'}/${row.id}`);
  const subline = ['A', 'B', 'C'].includes(row.label) ? client[row.label] : `Invoice ${shortId(row.id)}`;
  return `<a class="row" href="${esc(href)}">
    ${tile(row.label)}
    <span class="row-main"><strong>${esc(title(row))}</strong><span class="client">${esc(subline)}</span></span>
    <span class="money"><strong>${esc(amount)}</strong><span>${esc(sub)}</span></span>
    ${badge(row.status)}
    <span class="chevron">${icon('chevron')}</span>
  </a>`;
}
function renderWorkbench(d) {
  setHTML(
    $('#intro'),
    `<h1>Two invoices. Same amount.</h1><p>Each invoice has its own address. Funds go to the same merchant contract.</p>`,
  );
  const rows = d.invoices.map(rowHtml).join('');
  const invoiceB = d.invoices.find((item) => item.label === 'B');
  const bPaid = invoiceB && d.payments.some((event) => event.invoiceId === invoiceB.id);
  const cta =
    !merchant && invoiceB
      ? `<div class="cta-row"><a class="btn primary" href="${esc(hrefFor(`${bPaid ? '/receipt' : '/pay'}/${invoiceB.id}`))}">Open invoice B${icon('arrow')}</a></div>`
      : '';
  setHTML(
    $('#content'),
    rows
      ? `${rows}${cta}`
      : `<div class="empty"><strong>No invoices in this view.</strong><span>Check synchronization and try again.</span></div>`,
  );
  renderComposer(d);
}
function renderComposer(d) {
  const box = $('#composer');
  if (!merchant || page !== '') {
    setHTML(box, '');
    return;
  }
  if (composerState.type === 'success') {
    const row = composerState.row;
    setHTML(
      box,
      `<section class="panel" aria-labelledby="created-title">
      <h2 id="created-title">Invoice created</h2>
      <div class="created">
        <div><strong>${esc(row.label)}</strong><div class="created-amount">${esc(xlm(row.dueStroops))} test XLM</div></div>
        <div class="actions">
          <button type="button" class="btn secondary" data-copy="${esc(payLink(row))}">${icon('copy')}Copy checkout link</button>
          <a class="btn secondary" href="${esc(payLink(row))}">Open checkout${icon('arrow')}</a>
          <button type="button" class="btn ghost" data-new-invoice>${icon('plus')}New invoice</button>
        </div>
      </div>
    </section>`,
    );
    return;
  }
  const disabled = creating || d.source === 'stale' || d.source === 'historical';
  setHTML(
    box,
    `<section class="panel" aria-labelledby="new-invoice-title">
    <h2 id="new-invoice-title">New invoice</h2>
    <form id="create-form" novalidate>
      <div class="field"><label for="invoice-label">Label</label><input id="invoice-label" name="label" maxlength="48" placeholder="e.g. Studio Pine" autocomplete="off" value="${esc(draft.label)}"${disabled ? ' disabled' : ''}></div>
      <div class="field"><label for="invoice-amount">Amount</label><div class="inputwrap"><input class="amount-input" id="invoice-amount" name="amount" inputmode="decimal" placeholder="0.00" autocomplete="off" value="${esc(draft.amount)}"${disabled ? ' disabled' : ''}><span class="unit">XLM</span></div></div>
      <button class="btn" type="submit"${disabled ? ' disabled' : ''}><span>${creating ? 'Creating…' : 'Create invoice'}</span>${icon('plus')}</button>
    </form>
    <div class="form-error${formError ? ' show' : ''}" role="alert">${esc(formError)}</div>
    <p class="helper">Use a fictitious label. The payer will see it at checkout.</p>
  </section>`,
  );
}
function renderReceipts(d) {
  setHTML($('#intro'), `<h1>Receipts.</h1><p>Confirmed testnet transfers matched by invoice identifier.</p>`);
  setHTML($('#composer'), '');
  if (!d.payments.length) {
    setHTML(
      $('#content'),
      `<div class="empty"><strong>No confirmed payments.</strong><span>Transfers appear here after ledger confirmation.</span></div>${unmatchedHtml(d)}`,
    );
    return;
  }
  const rows = d.payments
    .map((event) => {
      const invoiceRow = d.invoices.find((row) => row.id === event.invoiceId);
      const label = invoiceRow ? title(invoiceRow) : `Invoice ${shortId(event.invoiceId || '')}`;
      const clientName =
        invoiceRow && ['A', 'B', 'C'].includes(invoiceRow.label)
          ? client[invoiceRow.label]
          : 'Invoice payment';
      return `<a class="row" href="${esc(hrefFor(`/receipt/${event.invoiceId}`))}#event-${esc(event.id)}">
      ${tile(invoiceRow?.label || '')}
      <span class="row-main"><strong>${esc(label)}</strong><span class="client">${esc(clientName)}</span></span>
      <span class="money"><strong>${esc(xlm(event.amount))} test XLM</strong><span>Ledger ${esc(event.ledger)} · ${esc(fmtTime(event.ledgerClosedAt))}</span></span>
      <span class="badge paid">${icon('check')}Confirmed</span>
      <span class="chevron">${icon('chevron')}</span>
    </a>`;
    })
    .join('');
  setHTML($('#content'), `${rows}${unmatchedHtml(d)}`);
}
function unmatchedHtml(d) {
  if (!d.merchant || !d.unmatched.length) return '';
  return `<section class="unmatched" aria-labelledby="unmatched-title"><h2 id="unmatched-title">Unmatched</h2>${d.unmatched.map((event) => `<div class="unmatched-card"><strong>Rejected testnet event.</strong> ${esc(event.reason)} · ledger ${esc(event.ledger)} · transaction ${esc(event.txHash)}</div>`).join('')}</section>`;
}
function copyLine(label, value, button = `Copy`) {
  return `<div class="copyline"><code aria-label="${esc(label)}">${esc(value)}</code><button type="button" class="btn small secondary" data-copy="${esc(value)}">${icon('copy')}${esc(button)}</button></div>`;
}
function metrics(row) {
  const excess =
    row.status === 'Overpaid'
      ? `<div class="metric"><span>Excess</span><strong>${esc(xlm(row.overpaidStroops))} test XLM</strong></div>`
      : '';
  return `<div class="amountgrid">
    <div class="metric"><span>Received</span><strong>${esc(xlm(row.receivedStroops))} test XLM</strong></div>
    <div class="metric"><span>Due</span><strong>${esc(xlm(row.dueStroops))} test XLM</strong></div>
    <div class="metric"><span>Remaining</span><strong>${esc(xlm(row.outstandingStroops))} test XLM</strong></div>
    ${excess}
  </div><p class="subtle">${esc(xlm(row.receivedStroops))} of ${esc(xlm(row.dueStroops))} test XLM received · ${esc(xlm(row.outstandingStroops))} test XLM outstanding</p>`;
}
function evidenceHtml(row, d) {
  if (!d.payments.length)
    return `<div class="empty"><strong>No confirmed payment.</strong><span>This receipt has no finalized matching transfer.</span></div>`;
  return `<section class="evidence" aria-labelledby="evidence-title"><h2 class="sectiontitle" id="evidence-title">Ledger evidence</h2>${d.payments
    .map((event, index) => {
      const lead =
        row.label === 'B' && index === 0
          ? `<p class="explain"><strong>This transfer named invoice B.</strong> Matchline uses the invoice identifier encoded in the destination, not an amount-only match.</p>`
          : `<p class="explain">This transfer named invoice ${esc(row.label)} through its muxed destination. Matchline does not use amount-only matching.</p>`;
      return `<article class="transfer" id="event-${esc(event.id)}">
      <div class="transfer-top"><strong>${esc(xlm(event.amount))} test XLM</strong><span class="badge paid">${icon('check')}Confirmed</span><a class="txlink" href="https://stellar.expert/explorer/testnet/tx/${esc(event.txHash)}" target="_blank" rel="noreferrer">Explorer${icon('external')}</a></div>
      ${lead}
      <div class="meta"><span>${esc(fmtTime(event.ledgerClosedAt))}</span><span>Ledger ${esc(event.ledger)}</span><span>Invoice ${esc(row.id)}</span></div>
      <details><summary>Technical details</summary><dl>
        <dt>Transaction hash</dt><dd>${esc(event.txHash)}</dd>
        <dt>Event ID</dt><dd>${esc(event.id)}</dd>
        <dt>Asset contract</dt><dd>${esc(d.assetContract)}</dd>
        <dt>Receiver contract</dt><dd>${esc(d.receiver)}</dd>
        <dt>Payer</dt><dd>${esc(d.payer)}</dd>
        <dt>Muxed destination</dt><dd>${esc(row.destination)}</dd>
        <dt>Invoice identifier</dt><dd>${esc(row.id)}</dd>
      </dl></details>
    </article>`;
    })
    .join('')}</section>`;
}
function guideHtml(row, d) {
  if (!['Awaiting', 'Partial'].includes(row.status)) return '';
  if (d.source !== 'online')
    return '<p class="subtle">Check the latest balance before paying. Payment instructions require a current testnet connection.</p>';
  const alias = d.demo ? 'matchline-m1' : 'demo',
    dir = d.demo ? 'testnet' : 'demo';
  const cmd = `stellar --no-cache --config-dir "$PWD/.local/${dir}" contract invoke --network testnet --source ${alias} --id ${d.assetContract} --send=no -- transfer --from ${d.payer} --to ${row.destination} --amount ${row.outstandingStroops}`;
  const check = checking
    ? `<div class="pending">${icon('refresh')}<span>Checking payment. Please wait before paying again.</span><button type="button" class="btn small ghost" data-cancel-check>Cancel checking</button></div>`
    : `<button type="button" class="btn secondary" data-check>${icon('refresh')}Check payment</button>`;
  return `<section class="panel paypanel" aria-labelledby="pay-guide-title">
    <h2 id="pay-guide-title">Run the test payment</h2>
    <p class="payintro">Fixed remaining amount: <strong>${esc(xlm(row.outstandingStroops))} test XLM</strong>.</p>
    <div class="payfacts">
      <div><span>Invoice ID</span><code>${esc(row.id)}</code></div>
      <div><span>Receiver contract</span><code>${esc(d.receiver)}</code></div>
    </div>
    <p>Supported public payer</p>
    <div class="copyline"><code>${esc(d.payer)}</code><button type="button" class="btn small secondary" data-copy="${esc(d.payer)}">${icon('copy')}Copy payer</button></div>
    <ol>
      <li>Use Stellar CLI 30.0.1 from the checkout with this disposable payer. Other payer transfers will not be credited; the network does not prevent them.</li>
      <li>Run the simulation first. Simulation moves nothing.</li>
      <li>Compare the receiver contract and invoice ID above. Only after explicit approval, change <strong>--send=no</strong> to <strong>--send=yes</strong> once.</li>
      <li>Look up the original hash on Stellar Expert (testnet) and check payment here. Do not pay again while the result is unknown.</li>
    </ol>
    <div class="pay-actions"><button type="button" class="btn secondary" data-copy="${esc(cmd)}">${icon('copy')}Copy simulation</button>${check}</div>
    <details class="command-details"><summary>Simulation command</summary><code>${esc(cmd)}</code></details>
  </section>`;
}
function renderDetail(d) {
  const row = d.invoices[0];
  if (!row) {
    renderNotFound();
    return;
  }
  setHTML($('#intro'), '');
  setHTML($('#composer'), '');
  const clientName = ['A', 'B', 'C'].includes(row.label) ? client[row.label] : `Invoice ${shortId(row.id)}`;
  const back = merchant
    ? `<a class="backlink" href="${page === 'receipt' ? '/receipts' : home}">${icon('back')}${page === 'receipt' ? 'Back to receipts' : 'Back to invoices'}</a>`
    : page === 'receipt'
      ? `<a class="backlink" href="${esc(share)}/demo">${icon('back')}View demo invoices</a>`
      : '';
  const merchantCopy = merchant
    ? `<button type="button" class="btn small secondary" data-copy="${esc(payLink(row))}">${icon('link')}Copy checkout link</button>`
    : '';
  const receiptLink =
    d.payments.length && page === 'pay'
      ? `<a class="btn small ghost" href="${esc(hrefFor(`/receipt/${row.id}`))}">View receipt${icon('arrow')}</a>`
      : '';
  const checkoutLink =
    page === 'receipt'
      ? `<a class="btn small secondary" href="${esc(hrefFor(`/pay/${row.id}`))}">View checkout${icon('arrow')}</a>`
      : '';
  const evidence = page === 'receipt' ? evidenceHtml(row, d) : '';
  const actionContent = `${merchantCopy}${receiptLink}${checkoutLink}`;
  const detailActions = actionContent ? `<div class="actions">${actionContent}</div>` : '';
  setHTML(
    $('#content'),
    `${back}<article class="detail-card">
    <div class="detail-head">${tile(row.label)}<div class="detail-title"><h1>${esc(title(row))}</h1><p>${esc(clientName)}</p></div>${badge(row.status)}</div>
    ${metrics(row)}
    <div class="warning">${icon('over')}<span>Testnet only. Test XLM sent here cannot be withdrawn.</span></div>
    ${evidence}
    <section><h2 class="sectiontitle">Invoice address</h2>${copyLine('Muxed invoice address', row.destination, 'Copy address')}</section>
    ${detailActions}
    ${page === 'pay' ? guideHtml(row, d) : ''}
  </article>`,
  );
}
function renderWelcome() {
  setHTML(
    $('#intro'),
    `<section class="landing-hero"><h1>Every payment finds its invoice.</h1><p class="subhead">Give each invoice its own Stellar address. Even when amounts match, only the right invoice clears.</p><a class="btn primary" href="${esc(share)}/demo">Open demo${icon('arrow')}</a><div class="caption">Stellar testnet · No real funds</div></section>`,
  );
  setHTML($('#composer'), '');
  setHTML(
    $('#content'),
    `<section class="explainer" id="how" aria-label="How it works">
    <div class="explain-card"><h2>Two invoices. One receiver.</h2><p>Invoice A and invoice B can request the same amount. Each still receives a different muxed destination, while funds settle to one shared merchant contract.</p></div>
    <div class="explain-card"><h2>The transfer carries the answer.</h2><p>Matchline reads the confirmed Stellar event and decodes the invoice identifier. Equal amounts do not clear the wrong invoice.</p></div>
  </section>
  <section class="faq" aria-label="Questions">
    <details><summary>What does a receipt prove?</summary><p>A receipt shows the confirmed transfer event, ledger, transaction hash, decoded invoice identifier and destination. It does not prove production payment or access to real funds.</p></details>
    <details><summary>Can my wallet pay this?</summary><p>Only the listed testnet payer using Stellar CLI has been verified. Matchline never asks for a secret key.</p></details>
    <details><summary>Are test funds real?</summary><p>No. This is Stellar testnet only. Test XLM sent to the receiver cannot be withdrawn and has no value.</p></details>
  </section>`,
  );
}
function renderNotFound() {
  structureSignature = '';
  document.body.dataset.page = 'notfound';
  document.title = 'Not found · Matchline';
  setHTML($('#intro'), '');
  setHTML($('#notice'), '');
  setHTML($('#composer'), '');
  setHTML($('#sync'), '');
  setHTML(
    $('#content'),
    `<div class="notfound"><h1>Invoice not found.</h1><p>The requested page or invoice is not available in this view.</p><a class="btn primary" href="${esc(merchant ? home : `${share}/demo`)}">Open invoices</a></div>`,
  );
}
function renderLoadError() {
  structureSignature = '';
  document.title = 'Connection unavailable · Matchline';
  renderHeader(undefined, true);
  setHTML($('#intro'), '');
  setHTML($('#composer'), '');
  setHTML($('#sync'), '');
  setHTML(
    $('#content'),
    `<div class="empty"><strong>Invoices unavailable.</strong><span>The local reconciliation service could not be read.</span><div class="cta-row"><button type="button" class="btn primary" data-check>${checking ? 'Checking…' : 'Retry'}</button></div></div>`,
  );
}
function requestSignal(manual) {
  const timeout = AbortSignal.timeout(45000);
  return manual && manualController ? AbortSignal.any([manualController.signal, timeout]) : timeout;
}
function totalOutstanding(view) {
  return view.invoices.reduce((sum, row) => sum + BigInt(row.outstandingStroops), 0n);
}
function amountKey(view) {
  return view.invoices.map((row) => `${row.id}:${row.receivedStroops}:${row.outstandingStroops}`).join('|');
}
function announceManualResult(before, next) {
  if (!before || next.source !== 'online') return;
  if (totalOutstanding(next) < totalOutstanding(before)) toast('Payment confirmed');
  else if (
    next.invoices.some((row) => ['Awaiting', 'Partial'].includes(row.status)) &&
    amountKey(next) === amountKey(before)
  )
    toast('No new payment found');
  else toast('Balance refreshed');
}
function degraded(view) {
  return { ...view, source: view.source === 'historical' ? 'historical' : 'stale', checking: false };
}
async function performLoad(force, manual) {
  const response = await fetch(query(force), { credentials: 'omit', signal: requestSignal(manual) });
  if (response.status === 404) {
    checking = false;
    manualBefore = undefined;
    data = null;
    renderNotFound();
    return;
  }
  if (!response.ok) throw new Error(`API ${response.status}`);
  const next = await response.json();
  if (manual) {
    checking = false;
    announceManualResult(manualBefore, next);
    manualBefore = undefined;
  }
  data = next;
  render(next);
  if (next.checking) scheduleRecheck(1400);
}
async function load(force = false, manual = false) {
  if (inFlight) {
    if (!force) return inFlight;
    try {
      await inFlight;
    } catch {}
  }
  const run = (async () => {
    try {
      await performLoad(force, manual);
    } catch (err) {
      const cancelled = manual && manualController?.signal.aborted;
      if (cancelled) {
        checking = false;
        manualBefore = undefined;
        if (data) render(data, true);
        return;
      }
      if (manual) {
        checking = false;
        manualBefore = undefined;
        toast('Check unavailable. Try again.');
      }
      if (data) {
        data = degraded(data);
        render(data, true);
      } else {
        renderLoadError();
      }
    }
  })();
  inFlight = run;
  try {
    return await run;
  } finally {
    if (inFlight === run) inFlight = undefined;
  }
}
function scheduleRecheck(delay) {
  clearTimeout(recheckTimer);
  recheckTimer = setTimeout(() => {
    if (document.visibilityState === 'visible' && !checking && !creating) void load(true);
  }, delay);
}
async function beginCheck() {
  if (checking) return;
  checking = true;
  manualBefore = data ? structuredClone(data) : undefined;
  if (data) render(data, true);
  else renderLoadError();
  manualController = new AbortController();
  await load(true, true);
}
async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    const field = document.createElement('textarea');
    field.readOnly = true;
    field.value = text;
    field.setAttribute('aria-label', 'Select and copy');
    field.className = 'copy-fallback';
    button.insertAdjacentElement('afterend', field);
    field.focus();
    field.select();
    field.addEventListener('blur', () => field.remove(), { once: true });
    toast('Press Ctrl+C or Cmd+C to copy');
  }
}
document.addEventListener('click', (event) => {
  const copy = event.target.closest('[data-copy]');
  if (copy) {
    void copyText(copy.getAttribute('data-copy'), copy);
    return;
  }
  if (event.target.closest('[data-check]')) {
    void beginCheck();
    return;
  }
  if (event.target.closest('[data-cancel-check]')) {
    manualController?.abort();
    checking = false;
    manualBefore = undefined;
    if (data) render(data, true);
    return;
  }
  if (event.target.closest('[data-new-invoice]')) {
    composerState = { type: 'form' };
    draft = { label: '', amount: '' };
    formError = '';
    if (data) render(data, true);
  }
});
document.addEventListener('input', (event) => {
  if (event.target?.id === 'invoice-label') draft.label = event.target.value;
  if (event.target?.id === 'invoice-amount') draft.amount = event.target.value;
});
document.addEventListener('submit', async (event) => {
  if (event.target?.id !== 'create-form') return;
  event.preventDefault();
  if (creating) return;
  const label = draft.label.trim();
  const amount = draft.amount.trim();
  draft.label = label;
  draft.amount = amount;
  formError = '';
  if (!label || label.length > 48 || /[\u0000-\u001f\u007f]/.test(label))
    formError = 'Use a fictitious label of 1 to 48 characters.';
  else if (!validAmount(amount)) formError = 'Enter a positive amount with at most 7 decimal places.';
  if (formError) {
    render(data, true);
    return;
  }
  creating = true;
  render(data, true);
  try {
    const response = await fetch('/api/invoices', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label, amount }),
    });
    if (response.status === 201) {
      composerState = { type: 'success', row: await response.json() };
      draft = { label: '', amount: '' };
      formError = '';
      toast('Invoice created');
      void load();
    } else if (response.status === 409) {
      formError = 'That label already exists. Choose a different fictitious label.';
    } else if (response.status === 503) {
      checking = false;
      if (data) data = degraded(data);
      formError = 'Synchronization is unavailable. Retry after the read-only testnet connection recovers.';
    } else {
      formError = 'Check the label and amount, then try again.';
    }
  } catch {
    formError = 'The local API could not be reached. Check that npm start is still running.';
  } finally {
    creating = false;
    if (data) render(data, true);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !checking && !creating) void load(true);
});
setInterval(() => {
  if (document.visibilityState === 'visible' && !checking && !creating) void load(true);
}, 25000);
renderHeader(undefined);
void load();
