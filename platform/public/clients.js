import { reminder } from './activity.js';
import { assets } from './assets.js';

const assetOf = bill => bill.asset ?? 'XLM';

export function clientAccount(invoices, id, overdue) {
  const bills = invoices.filter(bill => bill.client === id);
  const issued = bills.filter(bill => bill.issued);
  const open = issued.filter(bill => BigInt(bill.outstandingStroops) > 0n)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const payments = issued.flatMap(bill => bill.payments.map(payment => ({ bill, payment })))
    .sort((a, b) => b.payment.ledger - a.payment.ledger || b.payment.eventId.localeCompare(a.payment.eventId));
  const balances = Object.keys(assets).flatMap(asset => {
    const rows = issued.filter(bill => assetOf(bill) === asset);
    if (!rows.length) return [];
    const sum = (key, list = rows) => list.reduce((n, bill) => n + BigInt(bill[key]), 0n);
    return [{ asset, invoiced: sum('dueStroops'), received: sum('receivedStroops'),
      outstanding: sum('outstandingStroops'), late: sum('outstandingStroops', rows.filter(overdue)),
      excess: sum('overpaidStroops') }];
  });
  return { bills, open, payments, balances };
}

function directoryRow(c, { open, drafts }, { esc, icon, avatar, overdue, totalsByAsset }) {
  const late = open.filter(overdue).length;
  const status = late ? `<span class="late">${late} overdue</span>` :
    open.length ? `${open.length} open` : drafts ? `${drafts} draft${drafts === 1 ? '' : 's'}` : 'No balance';
  return `<a class="row client-row" href="#client/${c.id}">${avatar(c.name)}
    <span class="row-main"><strong>${esc(c.name)}</strong><span class="client">${esc(c.email || 'No email')}</span></span>
    <span class="money"><strong>${open.length ? totalsByAsset(open, 'outstandingStroops') : ''}</strong><span>${status}</span></span>
    <span class="chevron">${icon('next')}</span></a>`;
}

export function clientResults(state, helpers, query = '', filter = 'All clients') {
  const { empty, overdue } = helpers;
  const groups = new Map(state.clients.map(c => [c.id, { open: [], drafts: 0 }]));
  for (const bill of state.invoices) {
    const group = groups.get(bill.client);
    if (!group) continue;
    if (!bill.issued) group.drafts++;
    else if (BigInt(bill.outstandingStroops) > 0n) group.open.push(bill);
  }
  const rows = state.clients.filter(c => {
    if (query && !`${c.name} ${c.email}`.toLowerCase().includes(query)) return false;
    const { open } = groups.get(c.id);
    if (filter === 'Outstanding') return open.length > 0;
    if (filter === 'Overdue') return open.some(overdue);
    return true;
  });
  return rows.map(c => directoryRow(c, groups.get(c.id), helpers)).join('') ||
    empty('No matching clients', 'Try another search or filter.');
}

export function clientDirectory(state, helpers) {
  const { heading, icon, link, searchBox, empty } = helpers;
  const addAction = state.demo ? '' : link('client', `${icon('plus')}Add client`);
  if (!state.clients.length) return `${heading('Clients', '')}<div id="results">${empty('Keep your clients together',
    'Create a client to track invoices, payments and reminders in one place.', addAction)}</div>`;
  return `${heading('Clients', addAction)}
    <div class="client-register"><div class="filters">${searchBox('Search by name or email')}
      <select id="client-filter" aria-label="Filter clients">${['All clients', 'Outstanding', 'Overdue'].map(v => `<option>${v}</option>`).join('')}</select></div>
      <div class="stack list" id="results">${clientResults(state, helpers)}</div></div>`;
}

function balanceLedger(balances, { esc, money }) {
  if (!balances.length) return `<div class="client-balances-empty"><p>No issued invoices yet.</p><p class="subtle">Balances appear once this client’s first invoice is issued on Stellar testnet.</p></div>`;
  const format = (value, asset) => esc(money(value, asset));
  return `<div class="client-balances-head"><h3>All-time balances</h3><span>Stellar testnet</span></div>
    <div class="client-balance-rows">${balances.map(({ asset, invoiced, received, outstanding, late, excess }) => `
      <div class="client-balance">
        <strong class="balance-asset">${esc(asset)}</strong>
        <dl>
          <div><dt>Invoiced</dt><dd>${format(invoiced, asset)}</dd></div>
          <div><dt>Received</dt><dd>${format(received, asset)}</dd></div>
          <div><dt>Outstanding</dt><dd class="${outstanding ? 'has-balance' : ''}">${format(outstanding, asset)}</dd></div>
          <div><dt>Overdue</dt><dd class="${late ? 'is-late' : ''}">${format(late, asset)}</dd></div>
        </dl>
        ${excess ? `<p class="balance-excess">Includes ${format(excess, asset)} in excess payments.</p>` : ''}
      </div>`).join('')}
    </div>`;
}

export function clientProfile(state, client, tab, helpers) {
  const { esc, icon, avatar, overdue, back, link, money, number, copy, invoiceRow, receipt, syncLine, empty } = helpers;
  const { bills, open, payments, balances } = clientAccount(state.invoices, client.id, overdue);
  const late = open.filter(overdue).length;
  const receiverFor = asset => state.receivers?.[asset] ?? (asset === 'XLM' ? state.merchant : null);
  const syncs = balances.flatMap(({ asset }) => {
    const receiver = receiverFor(asset);
    return receiver?.receiver ? [syncLine(receiver)] : [];
  }).join('');
  const id = client.id;
  const tabs = [
    ['', 'Invoices', bills.length],
    ['payments', 'Payments', payments.length],
    ['reminders', 'Reminders', open.length],
  ];
  const current = tab || '';
  const content = () => {
    if (current === 'payments') {
      return payments.length ? `<div class="stack client-history">${payments.map(({ bill, payment }) =>
        `<section class="sheet"><a class="receipt-link" href="#invoice/${bill.key}">${avatar(bill.customer)}<b>${esc(number(bill))}</b>${icon('next')}</a>${receipt(payment, { bill })}</section>`).join('')}</div>` :
        empty('No payments yet', 'Confirmed testnet payments from this client will appear here with their receipts.');
    }
    if (current === 'reminders') {
      const delayedHint = open.some(bill => {
        const receiver = receiverFor(assetOf(bill));
        return receiver && helpers.stale(receiver);
      }) ? `<p class="subtle">Some balances are delayed. Refresh before sharing a reminder.</p>` : '';
      return open.length ? `${delayedHint}<div class="stack client-history">${open.map(bill => `
        <section class="sheet client-reminder"><a class="receipt-link" href="#invoice/${bill.key}">${avatar(bill.customer)}<b>${esc(number(bill))}</b>${icon('next')}</a>
          <p class="reminder-balance"><strong>${esc(money(bill.outstandingStroops, assetOf(bill)))}</strong> remaining ·
            ${overdue(bill) ? `<span class="late">overdue since</span>` : 'due'} ${esc(new Date(`${bill.dueDate}T00:00:00Z`).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }))}</p>
          ${reminder(state, bill, helpers)}</section>`).join('')}</div>` :
        empty('No reminders due', 'Reminders are available for issued invoices with a balance.');
    }
    return bills.length ? `<div class="stack list client-history">${bills.map(invoiceRow).join('')}</div>` :
      empty('No invoices yet', 'Create a draft for this client to get started.');
  };
  return `${back('clients', 'Clients')}
    <div class="client-heading"><div class="client-title">${avatar(client.name)}<h1>${esc(client.name)}</h1></div>
      ${state.demo ? '' : `<div class="actions"><a class="btn secondary" href="#client/${id}/edit">${icon('profile')}Edit client</a>${link(`new/${id}`, `${icon('plus')}New invoice`)}</div>`}</div>
    <div class="client-account">
      <div class="client-contact">
        <h3>Private contact</h3>
        ${client.email ? `<div class="contact-line"><span>${esc(client.email)}</span>${copy(client.email, 'Copy email')}</div>` :
          '<p class="subtle">No email saved.</p>'}
        ${client.billingAddress ? `<small class="contact-label">Saved billing address</small><p class="preline contact-address">${esc(client.billingAddress)}</p>` :
          '<p class="subtle">No billing address saved.</p>'}
        <p class="subtle contact-note">${icon('lock')} Contact details stay private. A saved address is shared on an invoice only when you copy it onto a draft.</p>
      </div>
      <div class="client-balances">${balanceLedger(balances, helpers)}</div>
    </div>
    ${syncs ? `<div class="client-sync">${syncs}</div>` : ''}
    <div role="navigation" aria-label="Client sections" class="activity-tabs client-tabs">
      ${tabs.map(([key, label, count]) => `<a href="#client/${id}${key ? '/' + key : ''}" ${current === key ? 'aria-current="page"' : ''}>${label} <span${key === 'reminders' && late ? ' class="late-count"' : ''}>${count}</span></a>`).join('')}
    </div>
    ${content()}`;
}
