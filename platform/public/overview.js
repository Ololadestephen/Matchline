const assetOf = bill => bill.asset ?? 'XLM';
const issuedFor = (state, asset) => state.invoices.filter(b => b.issued && assetOf(b) === asset);
const receiverFor = (state, asset) => state.receivers?.[asset] ?? (asset === 'XLM' ? state.merchant : null);
const count = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const sum = (rows, key) => rows.reduce((total, row) => total + BigInt(row[key]), 0n);
const day = 86400000;
const dateLabel = (date, monthly = false) => date.toLocaleDateString('en-US', {
  timeZone: 'UTC', month: 'short', ...(monthly ? { year: 'numeric' } : { day: 'numeric' }),
});

// Calendar buckets include the current (partial) UTC day or month.
function activity(receipts, today, period) {
  const monthly = period === '12mo';
  const length = monthly ? 12 : period === '7d' ? 7 : 30;
  const key = date => date.toISOString().slice(0, monthly ? 7 : 10);
  const buckets = new Map();
  for (let offset = length - 1; offset >= 0; offset--) {
    const date = new Date(today);
    if (monthly) date.setUTCMonth(date.getUTCMonth() - offset, 1);
    else date.setUTCDate(date.getUTCDate() - offset);
    buckets.set(key(date), { label: dateLabel(date, monthly), amount: 0n, payments: 0 });
  }
  for (const receipt of receipts) {
    const bucket = buckets.get(key(receipt.date));
    if (!bucket) continue;
    bucket.amount += receipt.amount;
    bucket.payments++;
  }
  return [...buckets.values()];
}

function balances(state, open, today, overdue) {
  const names = new Map((state.clients ?? []).map(c => [c.id, c.name]));
  const clients = new Map();
  const ages = ['Current', '1 to 30 days', '31 to 60 days', '61 to 90 days', '91+ days']
    .map(label => ({ label, amount: 0n, invoices: 0 }));
  const late = [], upcoming = [];
  for (const bill of open) {
    const amount = BigInt(bill.outstandingStroops);
    const days = (today - Date.parse(bill.dueDate)) / day;
    const isLate = overdue(bill);
    (isLate ? late : upcoming).push({ bill, days });
    const bucket = ages[isLate ? Math.min(4, Math.ceil(days / 30)) : 0];
    bucket.amount += amount;
    bucket.invoices++;
    const id = bill.client;
    if (!clients.has(id)) clients.set(id, {
      id, name: names.get(id) ?? bill.customer, invoices: 0, amount: 0n, late: 0n,
    });
    const client = clients.get(id);
    client.invoices++;
    client.amount += amount;
    if (isLate) client.late += amount;
  }
  return {
    ages, late, upcoming,
    clients: [...clients.values()].sort((a, b) => a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1),
  };
}

// Convert only a bounded percentage, never a monetary amount, to floating point.
const percent = (part, total) => total ? Number(part * 10000n / total) / 100 : 0;

function chart(buckets, period, format, icon) {
  const peak = buckets.reduce((max, b) => b.amount > max ? b.amount : max, 0n);
  const select = `<select id="overview-period" aria-label="Payment activity period">
    ${[['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['12mo', 'Last 12 months']].map(([key, label]) =>
      `<option value="${key}"${period === key ? ' selected' : ''}>${label}</option>`).join('')}
  </select>`;
  const start = buckets[0].label, end = buckets.at(-1).label;
  const title = `<div class="spread"><h2>Payment activity</h2>${select}</div>`;
  if (!peak) return `${title}<div class="ov-quiet">${icon('received')}
    <strong>No payments recorded</strong><p>${start} to ${end} · UTC</p></div>`;
  const unit = period === '12mo' ? 'month' : 'day';
  const active = buckets.filter(b => b.payments);
  return `${title}
    <div class="ov-volume"><strong>${format(sum(buckets, 'amount'))}</strong>
      <span>${count(buckets.reduce((n, b) => n + b.payments, 0), 'payment')} · UTC</span></div>
    <div class="ov-chart">
      ${active.length > 1 ? `<div class="ov-peak">Peak ${unit} · ${format(peak)}</div>` : ''}
      <svg class="ov-plot" viewBox="0 0 ${buckets.length * 20} 100" preserveAspectRatio="none" aria-hidden="true">
        ${[0, 25, 50, 75, 100].map(y => `<line x2="100%" y1="${y}" y2="${y}"/>`).join('')}
        ${buckets.map(({ label, amount }, i) => {
          if (!amount) return '';
          const height = Math.max(0.5, percent(amount, peak));
          return `<rect x="${i * 20 + 3}" y="${100 - height}" width="14" height="${height}" rx="2">
            <title>${label} · ${format(amount)}</title></rect>`;
        }).join('')}
      </svg>
      <div class="spread ov-ticks"><span>${start}</span><span>${buckets[Math.floor(buckets.length / 2)].label}</span><span>${end}</span></div>
    </div>
    <details><summary>Payments by ${unit}</summary>
      ${active.map(b => `<p class="spread"><span>${b.label} · ${count(b.payments, 'payment')}</span><b>${format(b.amount)}</b></p>`).join('')}
    </details>`;
}

function collection(billed, applied, format) {
  const rate = percent(applied, billed);
  const label = !billed ? 'N/A' : !rate && applied ? '&lt;0.01%' : `${rate}%`;
  return `<h2>Collection rate</h2>
    <div class="ov-rate-row">
      <div class="ov-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="53"/>
          <circle cx="60" cy="60" r="53" pathLength="100" stroke-dasharray="${rate} 100" transform="rotate(-90 60 60)"/>
        </svg>
        <div><strong>${label}</strong><span>Collected</span></div>
      </div>
      ${billed ? `<div class="ov-values">
        <p class="spread"><span>Allocated</span><b>${format(applied)}</b></p>
        <p class="spread"><span>Invoiced</span><b>${format(billed)}</b></p>
      </div>` : '<p class="subtle">Calculated once an invoice is issued.</p>'}
    </div>`;
}

function aging(ages, outstanding, format) {
  return `<h2>Balance aging</h2><div class="ov-ages">${ages.map(({ label, amount, invoices }) =>
    `<div>
      <p class="spread"><span>${label} <small>(${invoices})</small></span><b>${format(amount)}</b></p>
      <svg width="100%" height="6" aria-hidden="true"><rect width="${percent(amount, outstanding)}%" height="6" rx="3"/></svg>
    </div>`).join('')}</div>
    <p class="subtle">Days past due · Invoice counts in parentheses</p>`;
}

export function reconciliation(state, asset) {
  const bills = issuedFor(state, asset);
  const rows = [];
  for (const bill of bills) {
    let remaining = BigInt(bill.dueStroops);
    for (const payment of bill.payments.toSorted((a, b) => String(a.eventId).localeCompare(String(b.eventId)))) {
      const amount = BigInt(payment.amount);
      const applied = amount < remaining ? amount : remaining;
      remaining -= applied;
      rows.push({ payment, bill, amount, applied, remaining, review: amount - applied });
    }
  }
  for (const payment of state.unmatched ?? []) {
    if (payment.amount == null || (payment.sentAsset ?? assetOf(payment)) !== asset) continue;
    const amount = BigInt(payment.amount);
    rows.push({ payment, amount, applied: 0n, review: amount });
  }
  rows.sort((a, b) => String(a.payment.eventId).localeCompare(String(b.payment.eventId)));
  const received = sum(rows, 'amount');
  const review = sum(rows, 'review');
  const outstanding = sum(bills, 'outstandingStroops');
  const allocated = sum(bills, 'dueStroops') - outstanding;
  return { rows, received, allocated, review, outstanding, unexplained: received - allocated - review };
}

const receiptExport = '<button class="btn secondary" type="button" data-action="journal">Receipt CSV</button>';

function reconciliationPanel(state, asset, format, number, esc) {
  const { rows, received, allocated, review, outstanding, unexplained } = reconciliation(state, asset);
  if (!rows.length && !allocated) return '';
  const timeline = state.demo ? rows.map(({ payment, bill, amount, remaining }) =>
    `<li><a href="#receipts/${esc(payment.eventId)}"${bill ? '' : ' class="review-link"'}>
      <strong>${bill ? esc(number(bill)) : 'Unmatched'} · ${format(amount)}</strong>
      <span>${bill ? remaining ? format(remaining) + ' left' : 'Paid' : payment.reason === 'unknown muxed ID' ? 'Unknown invoice ID' : esc(payment.reason)}</span>
    </a></li>`).join('') : '';
  return `<section class="sheet reconciliation${state.demo ? ' ov-band' : ''}" aria-label="Payment reconciliation">
    <div class="spread"><h2>${format(received)} received ${unexplained ? '≠' : '='} ${format(allocated)} allocated + ${format(review)} requiring review</h2>
      ${!state.demo ? receiptExport : asset === 'XLM' && state.replay?.length ?
        '<button class="btn small" type="button" data-action="replay" aria-haspopup="dialog">Replay payments</button>' : ''}</div>
    <p${unexplained ? ' class="late"' : ''}>${format(unexplained)} unexplained · ${format(outstanding)} outstanding <a href="#receipts">View receipts</a></p>
    ${timeline ? `<ol>${timeline}</ol>` : ''}
  </section>`;
}

export function receiptRows(state, asset) {
  const header = ['Network', 'Asset', 'Invoice', 'Muxed ID', 'Received', 'Allocated', 'Review', 'Reason',
    'Payer', 'Ledger', 'Transaction hash', 'Event ID', 'Time (UTC)', 'Receiver asset'];
  return [header, ...reconciliation(state, asset).rows.map(({ payment, bill, amount, applied, review }) =>
    ['Stellar Testnet', asset, bill ? `${bill.profile?.prefix || 'INV'}-${String(bill.number).padStart(4, '0')}` : '',
      bill?.id ?? payment.muxedId ?? '', decimal(amount), decimal(applied), decimal(review),
      payment.reason || (review ? 'Excess' : ''), payment.payer, payment.ledger, payment.txHash,
      payment.eventId, payment.time, assetOf(payment)])];
}

export function overview(state, { esc, money, icon, number, avatar, overdue, heading, link, onboarding, syncLine },
  asset = 'XLM', period = '30d') {
  const receiver = receiverFor(state, asset);
  const date = state.demo ? receiver.checked : new Date().toISOString();
  const today = new Date(date.slice(0, 10));
  const assets = new Set(['XLM', ...Object.keys(state.receivers ?? {}), ...state.invoices.map(assetOf), asset]);
  const issued = issuedFor(state, asset);
  const open = issued.filter(b => BigInt(b.outstandingStroops) > 0n)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const outstanding = sum(open, 'outstandingStroops');
  const { ages, late, upcoming, clients } = balances(state, open, today, overdue);
  const receipts = issued.flatMap(bill => bill.payments.map(p => ({
    bill, amount: BigInt(p.amount), date: new Date(p.time),
  }))).sort((a, b) => b.date - a.date);
  const month = receipts.filter(r => r.date.getUTCMonth() === today.getUTCMonth() &&
    r.date.getUTCFullYear() === today.getUTCFullYear());
  const format = amount => esc(money(amount, asset));
  const panel = reconciliationPanel(state, asset, format, number, esc);
  const actions = `<div class="actions ov-actions">
    <select id="overview-asset" aria-label="Overview asset">
      ${[...assets].map(code => `<option value="${esc(code)}"${code === asset ? ' selected' : ''}>${esc(code)}</option>`).join('')}
    </select>
    ${issued.length ? `<button type="button" class="btn ghost" data-action="export" title="Export all issued ${esc(asset)} invoices">Invoice CSV</button>` : ''}
    ${state.demo ? (panel ? receiptExport : '') : link('new', `${icon('plus')}New invoice`)}
  </div>`;
  const more = (route, text) => `<a class="ov-more" href="#${route}">${text}</a>`;
  const row = (route, name, detail, amount, caption = '') =>
    `<a class="ov-row" href="#${esc(route)}">${avatar(name)}
      <span><strong>${esc(name)}</strong><small>${detail}</small></span>
      <span><strong>${format(amount)}</strong>${caption && `<small>${caption}</small>`}</span></a>`;

  // Workspace setup or a quiet asset: focused start, never a wall of zeros.
  const drafts = state.invoices.filter(b => !b.issued && assetOf(b) === asset);
  const sync = receiver?.receiver ? syncLine(receiver) : '';
  if (!issued.length) {
    const first = !state.invoices.some(b => b.issued);
    return `${heading('Overview', actions)}<div class="ov-start">
      ${panel}
      ${onboarding(first)}
      ${sync}
      ${drafts.length ? `<section class="sheet ov-drafts"><div class="spread"><h2>Recent drafts</h2>${more('invoices/Draft', 'All drafts')}</div>
        <div>${drafts.slice(0, 3).map(bill => row(`invoice/${bill.key}`, bill.customer, esc(number(bill)), bill.dueStroops, 'Draft')).join('')}</div></section>` : ''}
    </div>`;
  }

  const billed = sum(issued, 'dueStroops');
  const applied = billed - outstanding;
  const excess = sum(issued, 'receivedStroops') - applied;
  const clientRows = rows => rows.map(c => row(`client/${c.id}`, c.name, count(c.invoices, 'open invoice'), c.amount,
    c.late ? `<span class="late">${format(c.late)} overdue</span>` : '')).join('');
  const chip = days => days > 0 ? `<span class="ov-chip late">${count(days, 'day')} late</span>` :
    days === 0 ? '<span class="ov-chip today">Due today</span>' : '';
  const followUp = (list, title, limit, filter) => `<div class="ov-follow-group"><h3>${title}</h3>
    ${list.slice(0, limit).map(({ bill, days }) => row(`invoice/${bill.key}`, bill.customer,
      `${esc(number(bill))} · ${esc(bill.status)}`, bill.outstandingStroops,
      chip(days) || `Due ${dateLabel(new Date(bill.dueDate))}`)).join('')}
    ${list.length > limit ? more(`invoices/${filter}`, `View all ${filter.toLowerCase()}`) : ''}</div>`;
  const metric = (route, symbol, label, value, caption) =>
    `<a href="#${route}"><span>${icon(symbol)}${label}</span><strong>${format(value)}</strong><small>${caption}</small></a>`;

  return `${heading('Overview', actions)}
    <div class="ov-dashboard">
    ${panel}
    ${state.demo ? '' : `<div class="overview ov-band${late.length ? ' has-late' : ''}">
      ${metric('invoices/Outstanding', 'paper', 'Outstanding', outstanding, count(open.length, 'open invoice'))}
      ${metric('receipts', 'received', 'Received this month', sum(month, 'amount'), `${count(month.length, 'payment')} · UTC`)}
      ${metric('invoices/Overdue', 'time', 'Overdue', outstanding - ages[0].amount, count(late.length, 'late invoice'))}
      <svg class="ov-waves" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 30q150-22 300 0t300 0 300 0 300 0" fill="none"/>
        <path d="M0 37q200-16 400 0t400 0 400 0" fill="none"/>
      </svg>
    </div>`}
    ${sync || `<p class="ov-unlinked">No ${esc(asset)} receiver connected. <a href="#settlement/${esc(asset)}">View settlement</a></p>`}
    <div class="ov-grid ov-panels${state.demo ? ' ov-demo' : open.length > 2 ? ' ov-busy' : ''}">
      ${open.length || excess ? `<section class="sheet ov-follow"><div class="spread"><h2>Follow up</h2>${open.length ? more('activity/reminders', 'Reminders') : more('invoices', 'View invoices')}</div>
        ${excess ? `<a class="late ov-excess" href="#invoices/Overpaid">Review ${format(excess)} in excess payments</a>` : ''}
        ${late.length ? followUp(late, 'Oldest overdue', 3, 'Overdue') : ''}
        ${upcoming.length ? followUp(upcoming, 'Due next', 2, 'Outstanding') : ''}
      </section>` : ''}
      ${state.demo ? '' : `<section class="sheet ov-recent"><div class="spread"><h2>Recent receipts</h2>${more('activity/payments', 'All payments')}</div>
        <div>${receipts.slice(0, 4).map(({ bill, date, amount }) => row(`invoice/${bill.key}`, bill.customer,
          esc(number(bill)), amount, `${dateLabel(date)}, ${date.getUTCFullYear()}`)).join('') ||
          `<p class="subtle ov-hint">No ${esc(asset)} receipts yet.</p>`}</div>
      </section>`}
      <section class="sheet ov-activity">${chart(activity(receipts, today, period), period, format, icon)}</section>
      <section class="sheet ov-rate">${collection(billed, applied, format)}</section>
    </div>
    ${open.length ? `<details class="sheet ov-reports"><summary>Client balances and aging</summary>
      <div class="ov-grid">
        <section><div class="spread"><h2>Client balances</h2>${more('clients', 'Clients')}</div>
          <div>${clientRows(clients)}</div></section>
        <section>${aging(ages, outstanding, format)}</section>
      </div></details>` : ''}
    </div>`;
}

function csvCell(value) {
  // Quoting alone does not stop a spreadsheet interpreting a name as a formula.
  const text = String(value).replace(/[\r\n\t]/g, ' ').replaceAll('"', '""');
  return `"${/^\s*[=+\-@＝＋－＠]/u.test(text) ? "'" : ''}${text}"`;
}

function decimal(stroops) {
  const digits = BigInt(stroops).toString().padStart(8, '0');
  return `${digits.slice(0, -7)}.${digits.slice(-7)}`;
}

export function downloadCSV(state, asset = 'XLM', journal = false) {
  if (journal) return downloadRows(receiptRows(state, asset), asset, 'receipts');
  const checked = receiverFor(state, asset)?.checked;
  const rows = [['Invoice', 'Client', 'Asset', 'Issued (UTC)', 'Due date', 'Status', 'Invoiced',
    'Received', 'Outstanding', 'Excess', 'Payments', 'Last verified (UTC)']];
  for (const b of issuedFor(state, asset)) {
    rows.push([`${b.profile?.prefix || 'INV'}-${String(b.number).padStart(4, '0')}`, b.customer, asset, b.issued, b.dueDate, b.status,
      decimal(b.dueStroops), decimal(b.receivedStroops), decimal(b.outstandingStroops),
      decimal(b.overpaidStroops), b.payments.length, checked || 'Never']);
  }
  downloadRows(rows, asset, 'invoices');
}

function downloadRows(rows, asset, kind) {
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const file = new Blob(['\uFEFF', csv, '\r\n'], { type: 'text/csv;charset=utf-8' });
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(file);
  anchor.download = `matchline-${asset}-${kind}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
}
