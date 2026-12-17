import { createWallet } from './wallet.js';
import { assets } from './assets.js';
import { overview, downloadCSV } from './overview.js';
import { activity, unreadIds, reminder, reminderText } from './activity.js';
import { clientDirectory, clientProfile, clientResults } from './clients.js';
import { profileForm, bindProfile, readProfile, extraFields, readExtras, draftTotals,
  adjustments, brandHeader, invoiceNotes } from './branding.js';

const $ = (selector) => document.querySelector(selector);
const esc = (text) => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const payment = location.pathname.startsWith('/pay/');
const endpoint = payment ? location.pathname : '/session';
const number = bill => `${bill.profile?.prefix || 'INV'}-${String(bill.number).padStart(4, '0')}`;
const today = () => new Date().toISOString().slice(0, 10);
const overdue = bill => bill.issued && bill.dueDate < today() && bill.outstandingStroops !== '0';
const sum = (bills, key) => bills.reduce((n, bill) => n + BigInt(bill[key]), 0n);
const units = decimal => {
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(decimal)) throw Error('Check the unit price.');
  const [whole, fraction = ''] = decimal.split('.');
  return BigInt(whole + fraction.padEnd(7, '0'));
};
function money(stroops, asset = 'XLM') {
  const amount = BigInt(stroops);
  const fraction = String(amount % 10000000n).padStart(7, '0').replace(/0+$/, '');
  return `${(amount / 10000000n).toLocaleString('en-US')}${fraction ? '.' + fraction : ''} ${asset}`;
}
const assetOf = b => b.asset ?? 'XLM';
const receiver = asset => payment ? state.merchant : state.receivers?.[asset] ?? (asset === 'XLM' ? state.merchant : {});
const assetOptions = selected => Object.keys(assets).map(a =>
  `<option ${selected === a ? 'selected' : ''}>${a}</option>`).join('');
const totalsByAsset = (rows, key) => [...new Set(rows.map(assetOf))].map(asset =>
  money(sum(rows.filter(row => assetOf(row) === asset), key), asset)).join(' · ') || 'No balance';
const paths = {
  plus: 'M12 5v14M5 12h14',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  back: 'M20 12H4m6 6-6-6 6-6',
  copy: 'M9 8h11v13H9zM5 16H4V3h11v1',
  next: 'm9 5 7 7-7 7',
  remove: 'm6 6 12 12M18 6 6 18',
  check: 'm4 12 5 5L20 6',
  refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
  paper: 'M5 3h14v18l-3-2-4 2-4-2-3 2V3zm4 5h6m-6 4h4',
  moon: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
  sun: 'M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  down: 'M12 4v16m-6-6 6 6 6-6',
  menu: 'M3 7h18M3 12h18M3 17h18',
  stellar: 'M5 14a8 8 0 0 1 12-9M19 10a8 8 0 0 1-12 9M2 15 22 4M2 20 22 9',
  chain: 'm10 14 4-4m-6 1-3 3a4 4 0 1 0 5 5l3-3m-2-8 3-3a4 4 0 1 1 5 5l-3 3',
  external: 'M5 19 19 5M7 5h12v12',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  lock: 'M5 10h14v11H5zm3 0V7a4 4 0 1 1 8 0v3m-4 4v3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  people: 'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 20a8 6 0 0 1 16 0M18 5q5 3 0 6m1 4q3 1 3 5',
  wallet: 'M3 8h18v12H3V7l14-4v5m4 4h-5v4h5',
  received: 'M5 5v14h14M5 19 19 5',
  logout: 'M10 4H4v16h6m0-8h11m-5-5 5 5-5 5',
  eye: 'M2 12q10-16 20 0-10 16-20 0Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  overview: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  bell: 'M5 11a7 7 0 0 1 14 0v3l2 4H3l2-4zm5 10h4M12 2v2',
  profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 6 0 0 1 16 0',
};
const icon = key => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const back = (route, label) => `<a class="backlink" href="#${route}">${icon('back')}${esc(label)}</a>`;
const link = (route, label) => `<a class="btn primary" href="#${route}">${label}</a>`;
const badge = b => `<span class="badge ${b.status.toLowerCase()}">${b.status === 'Paid' ? icon('check') : ''}${b.status}</span>`;
const input = (name, label, attributes, value = '') => `<label>${label}<input name="${name}" ${attributes} value="${esc(value)}"></label>`;
const copy = (value, label) => `<button type="button" class="btn secondary small" data-copy="${esc(value)}">${icon('copy')}${label}</button>`;
const code = (value, label = 'Copy') => `<div class="copyline"><code>${esc(value)}</code>${copy(value, label)}</div>`;
const avatar = name => `<span class="tile tile-${['a','b','c'][name.codePointAt(0) % 3]}" aria-hidden="true">${esc([...name][0].toUpperCase())}</span>`;
const empty = (title, text, action = '') => `<div class="empty">${icon('paper')}<strong>${title}</strong><p>${text}</p>${action}</div>`;
const route = () => location.hash.slice(1).split('/');
const main = $('#view');
$('#theme').innerHTML = icon('moon') + icon('sun');
$('.network').insertAdjacentHTML('afterbegin', icon('stellar'));
let state, pending = false, messageTimer, refreshing = false;
let selectedAsset, period = '30d';
const helpers = { esc, money, icon, number, avatar, overdue, heading, link, onboarding, syncLine, input, copy, stale, back, invoiceRow, searchBox, empty, receipt, totalsByAsset };
const wallet = createWallet({
  api, esc, xlm: money, toast, reload, render,
  state: () => !state || payment ? state : {
    ...state, asset: selectedAsset, merchant: receiver(selectedAsset), sac: assets[selectedAsset].contract,
  },
  visible: () => payment || route()[0] === 'settlement',
  checkout: payment ? endpoint : null,
});

function notice(text = '') {
  $('#alert').textContent = text;
  if (text) $('#alert').scrollIntoView({ block: 'nearest' });
}
function toast(text) {
  clearTimeout(messageTimer);
  $('#toast').textContent = text;
  $('#toast').classList.add('show');
  messageTimer = setTimeout(() => $('#toast').classList.remove('show'), 2500);
}

async function api(path, data) {
  const headers = { 'Content-Type': 'application/json' };
  if (state?.merchant.id) headers['X-Workspace'] = state.merchant.id;
  const response = await fetch(`/api${path}`, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
    credentials: payment ? 'omit' : 'same-origin', signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  if (response.status === 401 && path !== '/login') return null;
  if (!response.ok) throw Error(result.error || 'Request failed.');
  return result;
}

const sections = { how: 'How it works', example: 'Example', faq: 'FAQ' };
const homeRoute = page => !payment && (!page || Object.hasOwn(sections, page));
const navigation = Object.entries(sections).map(([id, label]) => `<a href="#${id}">${label}</a>`).join('');
function landing() {
  const start = state ? link('overview', `Open workspace ${icon('arrow')}`) : link('signup', `Create a workspace ${icon('arrow')}`);
  return `<section class="landing-hero">
    <p class="network">${icon('stellar')}Stellar testnet</p>
    <h1>Know who paid.<br>See who <span>owes you.<svg viewBox="0 0 350 21" preserveAspectRatio="none" aria-hidden="true"><path d="M4 16Q145-5 344 12M48 17Q200 4 302 15"/></svg></span></h1>
    <p class="subhead">Create invoices, share a private payment link, and track what’s still owed. No more matching payments by hand.</p>
    <div class="actions">${start}
      <a class="btn secondary" href="#example">See an example ${icon('down')}</a></div>
    <p class="caption">Testnet only · XLM and experimental USDC · No real funds</p>
  </section>
  <section class="example sheet" id="example" aria-label="Recorded testnet example">
    <div class="spread"><h2>Invoices</h2><span class="sample-label">${icon('time')}Recorded testnet example</span></div>
    <div class="sample-row labels"><span>Client</span><span>Invoice</span><span>Amount</span><span>Status</span></div>
    ${['Harbor Studio', 'Pine & Co.'].map((name, i) => `<details class="sample">
      <summary class="sample-row"><strong><span class="stamp">${i ? '<svg viewBox="0 0 28 28"><path d="m13 2-9 13h4l-5 8h20l-5-8h4Z"/></svg>' : '<svg viewBox="0 0 28 28"><path d="M2 19 13 3v16Zm14-13 9 13h-9ZM3 21h22l-4 4H7Z"/></svg>'}</span>${name}</strong>
        <span>INV-000${i+1}</span><b>5 XLM</b>${badge({status:i ? 'Paid' : 'Awaiting'})}${icon('next')}</summary>
      <p>${i ? '5 XLM received. The transfer in ledger 6260414 carried invoice ID 10250470455958144631.' :
        '5 XLM outstanding. No transfer carried this invoice’s ID, 9381128077377884442.'}</p></details>`).join('')}
    <div class="proof spread"><span>Same amount. Different addresses. Only the second invoice cleared.</span>
      <a target="_blank" rel="noreferrer" href="https://stellar.expert/explorer/testnet/tx/b13782e64b34d04671044d09d51bee3ed3a54825f61f332b4fd58e8e1ec14817">View transfer ${icon('external')}</a></div>
    <small>Illustrative client names. Payment recorded on December 15, 2026.</small>
  </section>
  <section id="how" class="story">
    <p class="kicker">How it works</p><h2>From first draft to final receipt.</h2>
    <ol>${[
      ['paper', 'Itemize your work', 'Choose a client, add line items in test XLM or USDC and set a due date. Save the draft until you’re ready.'],
      ['chain', 'Share one private link', 'Each issued invoice gets its own Stellar address. Your client can open the checkout without an account.'],
      ['check', 'Watch the balance change', 'Matchline checks the invoice ID on every transfer, even for partial payments. Each receipt links back to Stellar.'],
    ].map(([symbol, title, text]) => `<li>${icon(symbol)}<h3>${title}</h3><p>${text}</p></li>`).join('')}</ol>
  </section>
  <section class="faq" id="faq">
    <div><p class="kicker">FAQ</p><h2>Before you start</h2></div>
    <div>
      <details><summary>Is this for real payments?</summary><p>No. Matchline runs only on Stellar testnet. Test XLM has no monetary value. Use sample client details, not sensitive billing information.</p></details>
      <details><summary>Do I need a wallet to create invoices?</summary><p>You can add clients and save drafts with a business name, username and password. Before issuing an invoice, connect a receiver tied to your testnet payout account.</p></details>
      <details><summary>How does a client pay?</summary><p>Send the checkout link privately. Anyone with it can read the invoice. Clients can pay with Stellar CLI or try the experimental Varial browser wallet flow.</p></details>
      <details><summary>What if two clients owe the same amount?</summary><p>Each invoice has a different address. The transfer carries the invoice ID, so a payment to one address won’t clear the other invoice.</p></details>
      <details><summary>Who can collect the funds?</summary><p>Each asset has a separate receiver with a fixed payout account. Only its owner can collect. Never share a wallet secret with Matchline.</p></details>
    </div>
  </section>
  <section class="closing"><h2>${state ? 'Back to your workspace.' : 'Start with your first invoice.'}</h2>
    ${state ? start : link('signup', `Get started ${icon('arrow')}`)}</section>
  <footer><a class="brand" href="/"><img src="/mark.svg" alt="" width="30" height="30">Matchline</a>
    ${navigation}<span>Stellar testnet only</span></footer>`;
}

function accountView(signup) {
  return `<section class="welcome">
    <form class="sheet auth" method="post" data-form="${signup ? 'signup' : 'login'}">
      <div class="auth-title"><img src="/mark.svg" width="46" height="46" alt="">
        <h1>${signup ? 'Create your workspace' : 'Welcome back'}</h1>
        <p>${signup ? 'Draft your first invoice without a wallet.' : 'Sign in to your Matchline workspace.'}</p>
      </div>
      ${signup ? input('name', 'Business name', 'required maxlength="80" autocomplete="organization" placeholder="Studio name"') : ''}
      ${input('login', 'Username', 'required minlength="3" maxlength="40" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Your username"')}
      <div class="password">
        ${input('password', 'Password', `type="password" required minlength="12" maxlength="256" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'At least 12 characters' : 'Your password'}"`)}
        <button type="button" data-action="reveal" class="icon-btn" aria-label="Show password" aria-pressed="false">${icon('eye')}</button>
      </div>
      ${signup ? '<p class="hint">Save your login somewhere safe. Password recovery isn’t available yet.</p>' : ''}
      <button class="btn primary" type="submit">${signup ? 'Create workspace' : 'Sign in'}${icon('arrow')}</button>
      <p>${signup ? 'Already have a workspace? <a href="#login">Sign in</a>' : 'New to Matchline? <a href="#signup">Create a workspace</a>'}</p>
    </form>
    <small>${icon('stellar')} Stellar testnet only. Use sample client details.<br>Never enter a wallet secret.</small>
  </section>`;
}

function syncLine(merchant) {
  if (!merchant.receiver) return '';
  const time = merchant.checked ? new Date(merchant.checked).toLocaleString() : 'Never';
  return `<div class="sync ${stale(merchant) ? 'delayed' : ''}" data-asset="${assetOf(merchant)}">
    <span>${assetOf(merchant)} · ${stale(merchant) ? 'Updates delayed. Last verified' : 'Last checked'}: ${esc(time)} · Ledger ${merchant.ledger}</span>
    <button class="btn small ghost" data-action="refresh">${icon('refresh')}Refresh</button></div>`;
}
function stale(merchant) {
  return merchant.stale || !merchant.checked || Date.now() - Date.parse(merchant.checked) > 90000;
}
function heading(title, action = '') {
  return `<div class="heading"><div><p class="eyebrow">${avatar(state.merchant.name)}${esc(state.merchant.name)}</p><h1>${title}</h1></div>${action}</div>`;
}
const dueDate = bill => new Date(`${bill.dueDate}T00:00:00Z`).toLocaleDateString('en', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
function invoiceRow(b) {
  const balance = !b.issued || b.outstandingStroops === '0' || b.outstandingStroops === b.dueStroops
    ? (b.status === 'Overpaid' ? `${money(b.overpaidStroops, b.asset)} excess` : '')
    : `${money(b.outstandingStroops, b.asset)} outstanding`;
  return `<a class="row register-row" href="#invoice/${b.key}">
    <span class="cell-client">${avatar(b.customer)}<span class="row-main"><strong>${esc(b.customer)}</strong>
    <span class="client">${number(b)}</span></span></span>
    <span class="cell-due${overdue(b) ? ' is-late' : ''}">${overdue(b) ? `<b class="late">Overdue · </b>` : ''}${dueDate(b)}</span>
    <span class="money"><strong>${money(b.dueStroops, b.asset)}</strong>${balance ? `<span>${balance}</span>` : ''}</span>
    ${badge(b)}<span class="chevron">${icon('next')}</span></a>`;
}
function onboarding(first = true) {
  const asset = selectedAsset;
  const draft = state.invoices.find(b => !b.issued && assetOf(b) === asset);
  const linked = Boolean(receiver(asset).receiver);
  const steps = [
    [draft ? 'Draft saved' : 'Create an invoice', draft ? `invoice/${draft.key}` : 'new', Boolean(draft)],
    [linked ? 'Payments enabled' : `Enable ${asset} payments`, `settlement/${asset}`, linked],
    ['Issue & share', draft && linked ? `invoice/${draft.key}` : '', false],
  ];
  const next = !draft ? 0 : !linked ? 1 : 2;
  return `<section class="ov-setup">
    <div class="ov-welcome"><div class="ov-art" aria-hidden="true"></div>
      <p class="ov-kicker">${icon('stellar')} ${esc(asset)} · Stellar testnet</p>
      <h2>${!first ? `No issued ${esc(asset)} invoices` : !draft ? 'Send your first invoice' : !linked ? 'Your draft is saved' : 'Ready to share?'}</h2>
      <p>${!draft ? 'Start with a private draft. No wallet needed.' : !linked ? `Enable ${esc(asset)} payments to issue your invoice.` : 'Review your draft before creating a private checkout link.'}</p></div>
    <div class="ov-checklist"><div class="spread"><h3>${first ? 'Workspace setup' : `${esc(asset)} setup`}</h3><span>${steps.filter(step => step[2]).length} of 3 complete</span></div>
      <ol>${steps.map(([title, path, done], i) => `<li><a ${path ? `href="#${path}"` : 'aria-disabled="true"'} ${i === next ? 'aria-current="step"' : ''} class="${done ? 'done' : ''}">
        <span aria-hidden="true">${done ? icon('check') : i + 1}</span>${title}${icon(path ? 'next' : 'lock')}</a></li>`).join('')}</ol>
      <a class="ov-more" href="#profile">${icon('profile')}Add your logo and billing details</a></div>
  </section>`;
}
function searchBox(label) {
  return `<label class="search">${icon('search')}<input type="search" id="search" aria-label="${label}" placeholder="${label}"></label>`;
}
function invoices() {
  const mine = state.invoices.filter(b => assetOf(b) === selectedAsset);
  const issued = mine.filter(b => b.issued);
  const outstanding = issued.filter(b => b.outstandingStroops !== '0');
  const late = issued.filter(overdue);
  const strip = issued.length ? `<div class="overview">
      ${[['Outstanding', 'time', outstanding], ['Received', 'received', issued.filter(b => b.payments.length)], ['Overdue', 'paper', late]].map(([label, symbol, bills]) =>
        `<button type="button" data-status="${label}">
          <span>${icon(symbol)}${label}</span><strong>${money(sum(bills, label === 'Received' ? 'receivedStroops' : 'outstandingStroops'), selectedAsset)}</strong>
          <small>${bills.length} invoice${bills.length === 1 ? '' : 's'}</small></button>`).join('')}
    </div>` : '';
  const register = `<div class="invoice-register"><div class="filters">${searchBox('Find a client or invoice')}
      <select id="filter" aria-label="Filter invoices">${['All invoices', 'Outstanding', 'Received', 'Overdue', 'Draft', 'Awaiting', 'Partial', 'Paid', 'Overpaid'].map(v => `<option>${v}</option>`).join('')}</select>
      <select id="sort" aria-label="Sort invoices"><option>Newest first</option><option>Due date</option><option>Largest balance</option></select></div>
      <div class="register-head" aria-hidden="true"><span>Client</span><span>Due date</span><span>Amount</span><span class="status-head">Status</span><span></span></div>
      <div class="stack list" id="results"></div></div>`;
  return `${heading('Invoices', `<div class="actions"><select id="invoice-asset" aria-label="Invoice asset">${assetOptions(selectedAsset)}</select>${mine.length ? link('new', `${icon('plus')}New invoice`) : ''}</div>`)}
    ${strip}${syncLine(receiver(selectedAsset))}
    ${mine.length ? register : empty(`No ${selectedAsset} invoices yet`, 'Save a draft in one testnet asset, then issue it to share a private checkout link.', link('new', `${icon('plus')}New ${selectedAsset} invoice`))}`;
}
function filter() {
  const q = $('#search').value.toLowerCase().trim();
  if (route()[0] === 'clients') {
    $('#results').innerHTML = clientResults(state, helpers, q, $('#client-filter')?.value ?? 'All clients');
    return;
  }
  const status = $('#filter').value;
  const rows = state.invoices.filter(b => assetOf(b) === selectedAsset && `${number(b)} ${b.customer}`.toLowerCase().includes(q) &&
    (status === 'All invoices' || status === b.status || (status === 'Overdue' && overdue(b)) ||
     (status === 'Received' && b.payments.length) ||
     (status === 'Outstanding' && b.issued && b.outstandingStroops !== '0')));
  if ($('#sort').value === 'Due date') rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  if ($('#sort').value === 'Largest balance') {
    const balance = b => b.issued ? BigInt(b.outstandingStroops) : 0n;
    rows.sort((a, b) => balance(a) === balance(b) ? 0 : balance(a) > balance(b) ? -1 : 1);
  }
  const html = rows.map(invoiceRow).join('');
  const head = $('.register-head');
  if (head) head.hidden = !html;
  $('#results').innerHTML = html || empty(`No matching ${selectedAsset} invoices`, 'Try another search or status.',
    '<button type="button" class="btn secondary" data-action="clear-filters">Clear filters</button>');
}

function clientForm(client) {
  const target = client ? `client/${client.id}` : 'clients';
  return `${back(target, client ? client.name : 'Clients')}<form class="sheet" method="post" data-form="client">
    <h1>${client ? 'Edit client' : 'New client'}</h1>
    ${clientFields(client)}
    <label>Saved billing address (optional)<textarea class="invoice-text" name="billingAddress" rows="3" maxlength="300">${esc(client?.billingAddress ?? '')}</textarea></label>
    <p class="subtle">${icon('lock')} Email stays private. The saved address appears on checkout only if you copy it onto an invoice. Existing invoices won’t change.</p>
    <div class="actions"><button class="btn primary">Save client</button><a class="cancel-link" href="#${target}">Cancel</a></div>
  </form>`;
}
function clientFields(client) {
  return `<div class="columns">${input('name','Client name','maxlength="80" required',client?.name)}
    ${input('email','Email (private, optional)','type="email" maxlength="160"',client?.email)}</div>`;
}
function itemRow(item = { description: '', price: '', quantity: 1 }) {
  return `<div class="item">
    ${input('description','Description','required maxlength="120" placeholder="Design services"',item.description)}
    ${input('quantity','Qty','type="number" required min="1" max="1000000" step="1"',item.quantity)}
    ${input('price','Unit price','inputmode="decimal" required placeholder="0.00" maxlength="20"',item.price)}
    <output class="line-amount" aria-hidden="true"></output>
    <button class="btn small ghost" type="button" aria-label="Remove item" data-action="remove">${icon('remove')}</button>
  </div>`;
}
function editor(bill, client, duplicate = false) {
  const selected = bill?.client || (state.clients.some(c => c.id === client) ? client : state.clients.length ? '' : 'new');
  const date = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const editing = bill && !duplicate;
  const title = duplicate ? `Copy ${number(bill)}` : editing ? `Edit ${number(bill)}` : 'New invoice';
  const cancel = bill ? `invoice/${bill.key}` : selected && selected !== 'new' ? `client/${selected}` : 'invoices';
  return `${back('invoices', 'Invoices')}
  <div class="spread draft-heading"><h1>${title}</h1>${badge({ status: 'Draft' })}</div>
  <form data-form="draft" method="post" class="draft-form">
    <div class="draft-layout">
      <div class="sheet draft-fields">
        <div class="columns draft-meta">
          <label>Bill to<select name="client" id="client" required>
            <option value="" disabled ${selected ? '' : 'selected'}>Choose a client</option>
            ${state.clients.map(c => `<option value="${c.id}" ${selected === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
            <option value="new" ${selected === 'new' ? 'selected' : ''}>+ New client</option></select></label>
          ${input('dueDate','Due date','type="date" required',duplicate ? nextDue(bill, date) : bill?.dueDate || date)}
          <label>Asset<select name="asset">${assetOptions(bill?.asset ?? selectedAsset)}</select></label>
        </div>
        <p class="subtle asset-hint">Prices use one testnet asset. Changing the asset doesn\u2019t convert prices.</p>
        <fieldset id="inline-client">${clientFields()}</fieldset>
        <div class="saved-address spread" hidden><p class="subtle">Include this client’s address on the invoice and checkout?</p><button type="button" class="btn small secondary" data-action="use-address">Use saved address</button></div>
        <h2 class="rule">Line items</h2>
        <div id="items">${bill ? bill.items.map(itemRow).join('') : itemRow()}</div>
        <div><button type="button" class="btn small secondary" data-action="add">${icon('plus')}Add item</button></div>
        ${extraFields(bill, state.profile, helpers)}
      </div>
      <aside class="sheet draft-summary">
        <div class="summary-head"><svg viewBox="0 0 120 14" preserveAspectRatio="none" aria-hidden="true"><path d="M0 9q15-8 30 0t30 0 30 0 30 0" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>
          <h2>Draft summary</h2></div>
        <dl class="summary-meta">
          <div><dt>Client</dt><dd id="summary-client"></dd></div>
          <div><dt>Due</dt><dd id="summary-due"></dd></div>
        </dl>
        <div id="draft-items" class="summary-items"></div>
        <div id="draft-breakdown"></div>
        <strong id="total" aria-live="polite"></strong>
        <button class="btn primary" type="submit">Save draft${icon('arrow')}</button>
        <a class="cancel-link" href="#${esc(cancel)}">Cancel</a>
        <p class="subtle">${icon('lock')} Drafts stay private until issued. Use sample client details.</p>
      </aside>
    </div>
  </form>`;
}
function nextDue(bill, fallback) {
  const interval = bill.extras?.interval;
  if (!interval) return fallback;
  const due = new Date(bill.dueDate);
  if (interval === 'weekly') due.setUTCDate(due.getUTCDate() + 7);
  else {
    const day = due.getUTCDate();
    due.setUTCMonth(due.getUTCMonth() + ({ monthly: 1, quarterly: 3, yearly: 12 })[interval], 1);
    const last = new Date(due);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    due.setUTCDate(Math.min(day, last.getUTCDate()));
  }
  return due.toISOString().slice(0, 10);
}
function updateEditor() {
  const inline = $('#inline-client');
  if (!inline) return;
  inline.disabled = inline.hidden = $('#client').value !== 'new';
  const lines = [...document.querySelectorAll('.item')];
  for (const row of lines) row.querySelector('button[data-action=remove]').disabled = lines.length === 1;
  const form = inline.form;
  const asset = form.elements.asset.value;
  const select = $('#client');
  const billing = form.elements.extraBilling;
  if (select.dataset.previous !== undefined && select.dataset.previous !== select.value) billing.value = '';
  select.dataset.previous = select.value;
  const address = state.clients.find(c => c.id === select.value)?.billingAddress;
  $('.saved-address').hidden = !address || billing.value === address;
  const clientName = select.value === 'new'
    ? inline.querySelector('[name=name]').value.trim() || 'New client'
    : select.value ? select.selectedOptions[0]?.textContent : '';
  $('#summary-client').textContent = clientName || 'Choose a client';
  const due = form.elements.dueDate.value;
  $('#summary-due').textContent = due ? new Date(`${due}T00:00:00Z`).toLocaleDateString('en', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }) : 'No due date';
  let subtotal = 0n;
  let anyPriced = false;
  const rows = [];
  try {
    for (const row of lines) {
      const priceInput = row.querySelector('[name=price]');
      const qty = row.querySelector('[name=quantity]');
      if (!qty.validity.valid || !Number.isSafeInteger(qty.valueAsNumber)) throw Error('Invalid quantity');
      const price = priceInput.value;
      if (price) anyPriced = true;
      const unit = units(price || '0');
      const quantity = qty.valueAsNumber;
      const amount = unit * BigInt(quantity);
      rows.push({ description: row.querySelector('[name=description]').value.trim(), quantity, unit, amount });
      row.querySelector('.line-amount').textContent = money(amount, asset);
      subtotal += amount;
    }
    if (subtotal > 9223372036854775807n) throw Error('The invoice is too large.');
    const { total, amounts } = draftTotals(form, subtotal);
    if (total > 9223372036854775807n) throw Error('The invoice is too large.');
    if (total <= 0n && anyPriced) throw Error('The total must be above zero.');
    $('#draft-breakdown').innerHTML = adjustments({ extras: amounts, asset }, helpers);
    $('#total').textContent = `Total: ${money(total, asset)}`;
    $('#draft-items').innerHTML = rows.map(row =>
      `<div class="summary-line"><span>${esc(row.description || 'Line item')}<small>${row.quantity} \u00d7 ${esc(money(row.unit, asset))}</small></span><strong>${esc(money(row.amount, asset))}</strong></div>`).join('');
  } catch {
    $('#draft-breakdown').innerHTML = '';
    $('#draft-items').innerHTML = '';
    $('#total').textContent = 'Check prices, quantities and rates';
    for (const row of lines) row.querySelector('.line-amount').textContent = '';
  }
}

function receipt(p, payout = false) {
  const m = receiver(assetOf(p));
  const parties = payout
    ? `<dt>From receiver</dt><dd>${esc(m.receiver)}</dd><dt>To owner</dt><dd>${esc(m.owner)}</dd>`
    : `<dt>From</dt><dd>${esc(p.payer)}</dd>`;
  return `<article class="transfer"><div class="spread"><strong>${icon('check')}${money(p.amount, p.asset)} ${payout ? 'collected' : 'received'}</strong>
    <a target="_blank" rel="noreferrer" class="txlink" href="https://stellar.expert/explorer/testnet/tx/${p.txHash}">Stellar Expert ${icon('external')}</a></div>
    <p class="subtle">Ledger ${p.ledger} · ${esc(new Date(p.time).toLocaleString())}</p>
    <details><summary>Transfer details</summary><dl>
      ${parties}<dt>Transaction</dt><dd>${code(p.txHash, 'Copy transaction')}</dd><dt>Event ID</dt><dd>${esc(p.eventId)}</dd>
    </dl></details></article>`;
}
function receipts() {
  const records = state.invoices.flatMap(b => b.payments.map(p => ({ b, p }))).sort((a, b) => b.p.ledger - a.p.ledger);
  return `${heading('Receipts')}${records.length ? `<div class="summary-band"><span>Confirmed payments · ${records.length}</span>
    <strong>${totalsByAsset(records.map(r => r.p), 'amount')}</strong></div>` : ''}
    ${Object.values(state.receivers ?? { XLM:state.merchant }).map(syncLine).join('')}<div class="stack">
    ${records.map(({ b, p }) => `<section class="sheet"><a class="receipt-link" href="#invoice/${b.key}">${avatar(b.customer)}<b>${esc(b.customer)} · ${number(b)}</b>${icon('next')}</a>${receipt(p)}</section>`).join('') ||
    empty('No confirmed transfers', 'After an invoice receives a payment, you’ll see the amount and Stellar transaction here.', link('invoices', 'View invoices'))}
    ${state.unmatched.length ? `<h2>Unmatched transfers</h2>${state.unmatched.map(e => `<div class="sheet">${esc(e.reason)} · Ledger ${e.ledger}
      <a href="https://stellar.expert/explorer/testnet/tx/${e.txHash}" target="_blank" rel="noreferrer">${e.txHash}</a></div>`).join('')}` : ''}
  </div>`;
}

function invoiceView(b) {
  const asset = assetOf(b);
  const m = receiver(asset);
  const notes = invoiceNotes(b, helpers);
  const hasAdjustments = [b.extras?.discount, b.extras?.tax].some(value => value && value !== '0');
  const format = n => money(n, asset);
  const url = !payment && b.token ? `${state.origin}/pay/${b.token}` : '';
  const paid = b.outstandingStroops === '0';
  const actions = b.issued ? `<p class="subtle">Anyone with this link can view the invoice. Share it only with your client.</p>
    <button type="button" class="btn primary" data-copy="${esc(url)}">${icon('copy')}Copy checkout link</button>
    <a class="btn secondary" href="${url}" target="_blank" rel="noreferrer">Open checkout ${icon('external')}</a>` :
    `<p class="subtle">Review the client and amount. Issuing locks the invoice and creates a private checkout link.</p>
    ${m.receiver ? `<button class="btn primary" data-action="issue">Issue invoice${icon('arrow')}</button>` : link(`settlement/${asset}`, `Enable ${asset} payments ${icon('arrow')}`)}
    <a class="btn secondary" href="#edit/${b.key}">Edit draft</a>`;
  const title = !b.issued ? 'Review draft' : !payment ? 'Private checkout' : paid ? 'No balance due' : 'Payment details';
  return `${payment ? `<div class="checkout-title">${icon('lock')} Private invoice</div>` : back('invoices', 'Invoices')}
    ${payment && !paid ? `<button type="button" class="btn primary jump-pay" data-action="pay-jump">${icon('down')}Jump to payment</button>` : ''}
    <div class="split invoice-layout">
    <article class="sheet document">
      <div class="spread"><div>${brandHeader({ ...b, merchantName: m.name }, helpers)}<h1>${number(b)}</h1></div>${badge(b)}</div>
      <div class="spread billto"><div><small>Bill to</small><h2>${!payment && b.client ? `<a class="billto-link" href="#client/${esc(b.client)}">${esc(b.customer)}</a>` : esc(b.customer)}</h2>
        ${notes.billing}</div>
        <div class="dates">${b.issued ? `<small>Issued</small><strong>${new Date(b.issued).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}</strong>` : ''}
        <small>${overdue(b) ? 'Overdue since' : 'Due date'}</small><strong class="${overdue(b) ? 'late' : ''}">${dueDate(b)}</strong></div></div>
      <div class="lines"><div class="subtle linehead"><span>Description</span><span>Amount</span></div>${b.items.map(item => `<div><span>${esc(item.description)}<small>${item.quantity} × ${format(units(item.price))}</small></span>
        <strong>${format(units(item.price) * BigInt(item.quantity))}</strong></div>`).join('')}</div>
      <div class="amountgrid">${hasAdjustments ? adjustments(b, helpers) : ''}${b.issued ? `<div class="metric"><span>Invoice total</span><strong>${format(b.dueStroops)}</strong></div>
        <div class="metric"><span>Received</span><strong>${format(b.receivedStroops)}</strong></div>` : ''}
        <div class="metric total"><span>${b.issued ? 'Outstanding' : 'Draft total'}</span><strong>${format(b.issued ? b.outstandingStroops : b.dueStroops)}</strong></div>
      </div>
      ${b.overpaidStroops !== '0' ? `<div class="warning">Overpaid by ${format(b.overpaidStroops)}. Review the excess before taking further action.</div>` : ''}
      ${notes.terms}
      ${b.note ? `<p class="invoice-note"><small>Note</small>${esc(b.note)}</p>` : ''}
      <p class="warning">Stellar testnet only. No real funds. ${asset === 'USDC' ? 'USDC is experimental. ' : ''}Only the merchant’s payout account can collect test ${asset}. Other assets sent here cannot be withdrawn.</p>
      ${b.payments.length ? `<h2>Payment receipts</h2>${b.payments.map(p => receipt(p)).join('')}` : ''}
      <div class="actions"><button class="btn secondary small" data-action="pdf">${icon('down')}Download PDF</button>
        <button class="btn ghost small" data-action="print">${icon('paper')}Print</button></div>
    </article>
    <aside class="sheet payment-tools">
      <h2>${title}</h2>
      ${!payment ? `${actions}<a class="btn secondary" href="#duplicate/${b.key}">${icon('copy')}${b.extras?.interval ? `Next ${b.extras.interval} draft` : 'Duplicate as draft'}</a>
        ${reminder(state, b, helpers)}` : ''}
      ${payment && (!stale(m) || wallet.unresolved()) ? wallet.panel() : ''}
      ${payment && !paid && !wallet.unresolved() ? payerGuide(b, m) : ''}
      ${b.issued ? `${syncLine(m)}
        <div><strong>Invoice address</strong>${code(b.destination, 'Copy address')}</div>
        <details><summary>Settlement details</summary><dl><dt>Issued</dt><dd>${esc(b.issued)}</dd>
          <dt>Invoice ID</dt><dd>${b.id}</dd><dt>Receiver</dt><dd>${m.receiver}</dd><dt>Fixed payout</dt><dd>${m.owner}</dd>
          <dt>${asset} contract</dt><dd>${assets[asset].contract}</dd>
          ${assets[asset].issuer ? `<dt>Testnet issuer</dt><dd>${assets[asset].issuer}</dd>` : ''}</dl></details>` : ''}
    </aside></div>`;
}

const cli = 'stellar --no-cache --config-dir "$PWD/.local/testnet-platform"';
function payerGuide(b, merchant) {
  if (stale(merchant)) return '<p>Wait for a current balance before paying. Do not repeat an uncertain payment.</p>';
  const command = `${cli} contract invoke --network testnet --source payer --id ${state.sac} --send=no -- transfer --from "$(${cli} keys address payer)" --to ${b.destination} --amount ${b.outstandingStroops}`;
  return `<details class="cli"><summary>Pay with Stellar CLI instead</summary>
    <p>Use your own funded, disposable Stellar CLI identity named <b>payer</b> in <code>.local/testnet-platform</code>. No memo. Use only one payment method.</p>
    <p>Simulate first. Verify the W-address, ${money(b.outstandingStroops, b.asset)} and invoice ID ${b.id}. Only if you intend to pay, replace <code>--send=no</code> with <code>--send=yes</code> once in your terminal.</p>
      ${code(command, 'Copy simulation')}
      <p>If submission times out, look up the original transaction before retrying. A receipt appears after confirmation.</p></details>`;
}
function settlement() {
  const asset = selectedAsset;
  const m = receiver(asset);
  const payouts = state.payouts.filter(p => assetOf(p) === asset);
  const deploy = `${cli} contract deploy --network testnet --source merchant --wasm target/wasm32v1-none/release/matchline_settlement.wasm --optimize=false -- --owner "$(${cli} keys address merchant)" --asset ${assets[asset].contract} --workspace ${m.id}`;
  return `${heading('Settlement', `<div class="asset-toggle">${Object.keys(assets).map(a =>
    `<a href="#settlement/${a}" ${asset === a ? 'aria-current="page"' : ''}>${a}${receiver(a).receiver ? icon('check') : ''}</a>`).join('')}</div>`)}
    ${asset === 'USDC' ? `<p class="warning asset-warning">Experimental · Test USDC requires an authorized trustline for Circle’s testnet issuer.
      Use test XLM for network fees only. Never pay a USDC invoice in XLM.</p>` : ''}
    <div class="split settlement">
    <section class="sheet">
    ${m.receiver ? `<h2>Verified receiver</h2>${syncLine(m)}
      <p>Only the fixed payout account can collect test ${asset}, including unmatched ${asset}. This address cannot pay out other assets.</p>
      <div>Receiver${code(m.receiver)}</div><div>Payout account${code(m.owner)}</div>
      </section><aside class="sheet">
      ${wallet.panel()}
      ${wallet.unresolved() ? '' : `<details class="cli"><summary>Collect with Stellar CLI instead</summary><p>Simulate with your merchant identity to see the available balance. To collect it, review the destination and change <code>--send=no</code> to <code>--send=yes</code> once. Collection does not change invoice receipts.</p>
      ${code(`${cli} contract invoke --network testnet --source merchant --id ${m.receiver} --send=no -- settle`, 'Copy simulation')}</details>`}
      </aside></div><section class="sheet payouts">
      <h2>Payout history</h2>
      <p class="subtle">Confirmed transfers from this receiver to your payout account since tracking began. This is not the available balance.</p>
      ${payouts.length ? payouts.map(p => receipt(p, true)).join('') : '<p>No confirmed payouts recorded.</p>'}</section>` :
    `<h2>Enable ${asset} payments</h2><p>Each invoice gets its own address. Payments in test ${asset} go to one receiver controlled by your wallet.</p>
     <ul class="steps">
       <li>${icon('wallet')}<div><strong>Choose a payout account</strong><p>Use a funded Stellar testnet account you control. You can’t change it later.</p></div></li>
       <li>${icon('lock')}<div><strong>Review before signing</strong><p>Check the owner and network. Matchline never needs your secret key.</p></div></li>
       <li>${icon('paper')}<div><strong>Issue your first invoice</strong><p>Once your receiver is verified, you can share private checkout links.</p></div></li>
     </ul></section><aside class="sheet">
     ${wallet.panel()}
     ${wallet.unresolved() ? '' : `<details class="cli"><summary>Advanced: Stellar CLI or existing receiver</summary>
     <details><summary>1. Build the settlement contract</summary><p>From the Matchline source directory, use Stellar CLI 30.0.1 and Rust 1.99.1 with the wasm32v1-none target.</p>
      ${code('stellar contract build --locked --package matchline-settlement')}<p>Expected WASM hash: <code>${state.settlementHash}</code></p></details>
     <details><summary>2. Deploy on Stellar testnet</summary>
      <p>Use a funded disposable identity named <b>merchant</b> in <code>.local/testnet-platform</code>. This command signs and deploys a new contract. Run it only after reviewing and approving this testnet action.</p>
      ${code(deploy, 'Copy deploy command')}<p>Workspace ID: <code>${m.id}</code></p></details>
     <form method="post" data-form="settlement"><h2>3. Verify and link</h2>
       <input type="hidden" name="asset" value="${asset}">
       ${input('owner', 'Public payout account', 'required placeholder="G..." maxlength="56" pattern="G[A-Z2-7]{55}"')}
       ${input('receiver', 'Deployed contract', 'required placeholder="C..." maxlength="56" pattern="C[A-Z2-7]{55}"')}
       <p class="warning">This binding is permanent. Use testnet public addresses only. Never paste a secret key.</p>
       <button class="btn primary">Verify receiver on testnet</button>
     </form></details>`}</aside></div>`}`;
}

function render() {
  const [page, key, tab] = route();
  const filters = [...document.querySelectorAll('.filters :is(input, select)')].map(el => [el.id, el.value]);
  const searchFocus = document.activeElement === $('#search');
  const sameRoute = main.dataset.route === location.hash;
  main.dataset.route = location.hash;
  const home = homeRoute(page);
  const merchant = !payment && !home && state?.merchant;
  if (merchant) {
    selectedAsset ??= state.profile?.preferredAsset ?? 'XLM';
    if (page === 'settlement' && Object.hasOwn(assets, key)) selectedAsset = key;
  }
  main.removeAttribute('aria-busy');
  $('nav').setAttribute('aria-label', merchant ? 'Workspace' : 'Main');
  $('nav').id = 'navigation';
  $('nav').innerHTML = merchant ? ['Overview','Invoices','Clients','Receipts','Settlement'].map((label, i) => {
    const active = ({ invoice: 'invoices', edit: 'invoices', new: 'invoices', duplicate: 'invoices', client: 'clients' })[page] || page || 'overview';
    return `<a href="#${label.toLowerCase()}" ${active === label.toLowerCase() ? 'aria-current="page"' : ''}>${icon(['overview','paper','people','check','wallet'][i])}${label}</a>`;
  }).join('') : home ? navigation : '';
  const count = merchant ? unreadIds(state).length : 0;
  $('#account').innerHTML = merchant ? `<a href="#activity" class="icon-btn activity-button" ${page === 'activity' ? 'aria-current="page"' : ''} aria-label="Activity, ${count} unread" title="Activity and reminders">${icon('bell')}${count ? `<b>${count > 99 ? '99+' : count}</b>` : ''}</a>
    <a href="#profile" class="icon-btn" ${page === 'profile' ? 'aria-current="page"' : ''} aria-label="Business profile" title="Business profile">${icon('profile')}</a>
    <button class="btn ghost small" aria-label="Sign out" data-action="logout">${icon('logout')}<span>Sign out</span></button>` :
    home ? `${state ? '<a class="workspace-link" href="#overview">Workspace</a>' : `<a href="#login">Sign in</a>${link('signup', 'Get started')}`}<button type="button" class="icon-btn menu" aria-controls="navigation" aria-expanded="false" aria-label="Menu" data-action="menu">${icon('menu')}</button>` :
    payment ? '' : page === 'signup' ? '<a class="btn ghost small" href="#login">Sign in</a>' : link('signup', 'Get started');
  $('nav').classList.remove('open');
  document.body.className = home ? 'home' : merchant ? 'merchant' : payment ? 'checkout' : 'entry';
  if (payment) main.innerHTML = invoiceView(state.invoice);
  else if (home) main.innerHTML = landing();
  else if (!state) main.innerHTML = accountView(page === 'signup');
  else {
    const bill = state.invoices.find(b => b.key === key);
    if (page === 'profile') {
      main.innerHTML = `${back('overview','Overview')}${profileForm(state.profile, helpers)}`;
      bindProfile($('[data-form=profile]'));
    } else if (page === 'activity') main.innerHTML = activity(state, helpers, key);
    else if (page === 'clients') main.innerHTML = clientDirectory(state, helpers);
    else if (page === 'client') {
      const client = key ? state.clients.find(c => c.id === key) : null;
      if (!key) main.innerHTML = clientForm(null);
      else if (client && tab === 'edit') main.innerHTML = clientForm(client);
      else if (client && (!tab || tab === 'payments' || tab === 'reminders')) {
        main.innerHTML = clientProfile(state, client, tab || '', helpers);
      } else main.innerHTML = `${back('clients', 'Clients')}${empty('Client not found', 'This client may have been removed. Check the client directory.', link('clients', 'View clients'))}`;
    }
    else if (page === 'receipts') main.innerHTML = receipts();
    else if (page === 'settlement') main.innerHTML = settlement();
    else if (page === 'invoice' && bill) {
      selectedAsset = assetOf(bill);
      main.innerHTML = invoiceView(bill);
    } else if (page === 'new' || (bill && (page === 'duplicate' || (page === 'edit' && !bill.issued)))) {
      main.innerHTML = editor(page === 'new' ? null : bill, key, page === 'duplicate');
      updateEditor();
    } else if (page === 'invoices') {
      main.innerHTML = invoices();
      if ($('#filter')) {
        if ([...$('#filter').options].some(opt => opt.value === key)) $('#filter').value = key;
        filter();
      }
    } else main.innerHTML = overview(state, helpers, selectedAsset, period);
  }
  document.title = `${home ? 'Invoices and payment tracking on Stellar testnet' : $('h1')?.innerText.replaceAll('\n', ' ') || 'Workspace'} · Matchline`;
  if (sameRoute && filters.length && $('#search')) {
    for (const [id, value] of filters) document.getElementById(id).value = value;
    filter();
    if (searchFocus) $('#search').focus({ preventScroll: true });
  }
  if (home && page) document.getElementById(page).scrollIntoView();
}
async function reload() {
  state = await api(endpoint);
  if (!state) selectedAsset = undefined;
  render();
}
function go(page) {
  notice();
  if (location.hash === `#${page}`) render();
  else location.hash = page;
}
async function run(button, action) {
  if (pending) return;
  pending = true;
  notice();
  if (button) button.disabled = true;
  try { await action(); }
  catch (error) { notice(error.message); }
  finally {
    pending = false;
    if (button) button.disabled = false;
  }
}
async function post(path, body) {
  const value = await api(path, body);
  if (!value) {
    state = null;
    render();
    throw Error('Your session ended. Please sign in again.');
  }
  return value;
}

document.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const fields = new FormData(form);
  const values = Object.fromEntries(fields);
  const [page, id] = route();
  const action = form.dataset.form;
  void run(event.submitter, async () => {
    if (action === 'login' || action === 'signup') {
      await post('/' + action, values);
      await reload();
      go('overview');
    } else if (action === 'profile') {
      const profile = await readProfile(form);
      await post('/profile', profile);
      selectedAsset = profile.preferredAsset;
      await reload();
      go('overview');
      toast('Business profile saved');
    } else if (action === 'client') {
      const saved = await post('/clients' + (id ? '/' + id : ''), values);
      await reload();
      go('client/' + saved.id);
      toast('Client saved');
    } else if (action === 'draft') {
      const items = fields.getAll('description').map((description, i) => ({
        description, quantity: Number(fields.getAll('quantity')[i]), price: fields.getAll('price')[i],
      }));
      const saved = await post('/drafts' + (page === 'edit' ? '/' + id : ''), {
        client: values.client === 'new' ? '' : values.client, name: values.name, email: values.email, items, dueDate: values.dueDate, note: values.note,
        asset: values.asset, extras: readExtras(form),
      });
      await reload();
      go('invoice/' + saved.key);
      toast('Draft saved');
    } else if (action === 'settlement') {
      await post('/settlement', values);
      await reload();
      toast('Receiver verified');
    }
  });
});
document.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'overview-period') period = value;
  else if (id === 'overview-asset' || id === 'invoice-asset') selectedAsset = value;
  else return;
  render();
  document.getElementById(id)?.focus({ preventScroll: true });
});
document.addEventListener('input', event => {
  if (event.target.closest('[data-form=draft]')) updateEditor();
  if (event.target.closest('.filters')) filter();
});
document.addEventListener('click', event => {
  if ($('nav.open') && !event.target.closest('.menu')) {
    $('nav').classList.remove('open');
    $('.menu').setAttribute('aria-expanded', 'false');
  }
  if (event.target.closest('.skip')) {
    event.preventDefault();
    main.focus();
    return;
  }
  const button = event.target.closest('button');
  if (!button || button.id === 'theme' || (button.form && button.type === 'submit')) return;
  if (button.dataset.wallet) return void run(button, () => wallet.act(button.dataset.wallet));
  const action = button.dataset.action;
  if (action === 'use-address') {
    const address = state.clients.find(c => c.id === $('#client').value)?.billingAddress;
    const field = button.form.elements.extraBilling;
    if (!address || (field.value.trim() && !window.confirm('Replace the billing address on this draft?'))) return;
    field.value = address;
    field.closest('details').open = true;
    updateEditor();
    field.focus();
    return;
  }
  if (action === 'export') return downloadCSV(state, selectedAsset);
  if (action === 'reveal') {
    const field = $('input[name=password]');
    field.type = field.type === 'password' ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(field.type === 'text'));
    return;
  }
  if (action === 'clear-filters') {
    $('#search').value = '';
    $('#filter').value = 'All invoices';
    filter();
    $('#search').focus();
    return;
  }
  if (button.dataset.status) {
    $('#filter').value = button.dataset.status;
    $('#search').value = '';
    filter();
    $('#filter').focus();
    return;
  }
  if (action === 'menu') {
    button.setAttribute('aria-expanded', String($('nav').classList.toggle('open')));
    return;
  }
  if (action === 'add' || action === 'remove') {
    if (action === 'add') {
      if ($('#items').children.length >= 30) return notice('Maximum 30 items.');
      $('#items').insertAdjacentHTML('beforeend', itemRow());
      $('#items').lastElementChild.querySelector('input').focus();
    } else button.closest('.item').remove();
    return updateEditor();
  }
  if (action === 'print') return window.print();
  if (action === 'pay-jump') {
    const target = $('.payment-tools');
    target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start' });
    target?.querySelector('button, summary, a')?.focus({ preventScroll: true });
    return;
  }
  void run(button, async () => {
    if (action === 'pdf') {
      const bill = payment ? state.invoice : state.invoices.find(b => b.key === route()[1]);
      const { downloadPDF } = await import('./pdf.js');
      await downloadPDF(bill, { money, number, units });
    } else if (action === 'read-all' || button.dataset.ack || button.dataset.unack) {
      const ids = action === 'read-all' ? unreadIds(state) : [button.dataset.ack || button.dataset.unack];
      for (let i = 0; i < ids.length; i += 100) {
        await post('/acknowledge', { ids: ids.slice(i, i + 100), read: !button.dataset.unack });
      }
      await reload();
      toast(button.dataset.unack ? 'Marked unread' : 'Activity updated');
    } else if (button.dataset.copy) {
      const preview = button.closest('.reminder-preview');
      if (preview) {
        const latest = await api('/session');
        const bill = latest?.invoices.find(b => b.key === preview.dataset.invoice);
        if (!bill || latest.merchant.id !== state.merchant.id || reminderText(latest, bill, helpers) !== button.dataset.copy) {
          await reload();
          throw Error('The payment information changed or is delayed. Review the latest balance before sharing.');
        }
      }
      try { await navigator.clipboard.writeText(button.dataset.copy); toast('Copied'); }
      catch { window.prompt('Copy this value:', button.dataset.copy); }
    } else if (action === 'logout') {
      await post('/logout', {});
      wallet.reset();
      state = null;
      selectedAsset = undefined;
      render();
      go('login');
    } else if (action === 'issue') {
      if (!window.confirm('Issue this invoice? Its contents and payment address will be fixed.')) return;
      const draft = state.invoices.find(bill => bill.key === route()[1]);
      await post('/issue/' + draft.key, { version: draft.version });
      await reload();
      toast('Invoice issued. Copy its checkout link.');
    } else if (action === 'refresh') {
      if (payment) await api(`${endpoint}?check=1`);
      else {
        const asset = button.closest('.sync')?.dataset.asset ?? button.dataset.asset;
        const codes = asset ? [asset] : Object.keys(assets).filter(a => receiver(a).receiver);
        for (const code of codes) await post('/refresh', { asset: code });
      }
      await reload();
      toast($('.sync.delayed') ? 'Waiting for testnet' : 'Balance refreshed');
    } else if (action === 'retry') await reload();
  });
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('nav.open')) {
    $('.menu').click();
    $('.menu').focus();
  }
});
window.addEventListener('hashchange', () => {
  notice();
  if (document.body.classList.contains('home') && Object.hasOwn(sections, route()[0])) {
    $('nav').classList.remove('open');
    $('.menu').setAttribute('aria-expanded', 'false');
    document.getElementById(route()[0]).scrollIntoView();
    return;
  }
  if (document.body.classList.contains('home') && state && !homeRoute(route()[0])) {
    location.reload();
    return;
  }
  if (!payment && route()[0] !== 'settlement') wallet.reset();
  const [page, id] = route();
  const switching = !payment && page === 'client' && $('.client-tabs') && main.dataset.route?.split('/')[1] === id;
  window.scrollTo(0, 0);
  if (!payment) render();
  if (switching) {
    $('.client-tabs [aria-current]')?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 950px)').matches) $('.client-tabs')?.scrollIntoView({ block: 'start' });
  }
});

// Poll server state, not Stellar. Preserve drafts, filters and open disclosures.
async function tick() {
  if (pending || refreshing || !state || document.hidden || wallet.busy()) return;
  const previous = state;
  refreshing = true;
  try {
    const next = await api(endpoint);
    if (pending || state !== previous) return;
    if (!next || next.merchant.id !== previous.merchant.id) {
      location.reload();
      return;
    }
    if (homeRoute(route()[0])) {
      state = next;
      return;
    }
    if ($('form:not(details form)') || $('details[open] form')) return;
    const changed = JSON.stringify(previous.invoices ?? previous.invoice) !== JSON.stringify(next.invoices ?? next.invoice);
    const clientsChanged = !payment && ['clients','client'].includes(route()[0]) && JSON.stringify(previous.clients) !== JSON.stringify(next.clients);
    const payoutChanged = JSON.stringify(previous.payouts) !== JSON.stringify(next.payouts);
    const feeds = s => Object.values(s.receivers ?? [s.merchant]).map(m => [m.receiver, m.stale]);
    const activityChanged = JSON.stringify([previous.unmatched, previous.acknowledged, feeds(previous)]) !==
      JSON.stringify([next.unmatched, next.acknowledged, feeds(next)]);
    state = next;
    const staleChanged = [...document.querySelectorAll('.sync')].some(el =>
      el.classList.contains('delayed') !== Boolean(stale(receiver(el.dataset.asset))));
    const countChanged = !payment && $('.activity-button')?.getAttribute('aria-label') !== `Activity, ${unreadIds(next).length} unread`;
    if (changed || clientsChanged || payoutChanged || activityChanged || staleChanged || countChanged) {
      // Don't carry a reminder preview over to another invoice when the inbox reorders.
      const open = [...main.querySelectorAll('details')].map(el => el.open && !el.closest('.activity-item, .client-history'));
      render();
      main.querySelectorAll('details').forEach((el, i) => { if (open[i] && !el.closest('.activity-item, .client-history')) el.open = true; });
      if (payoutChanged) toast('Payout history updated');
      else if (changed) {
        const prior = new Map((previous.invoices ?? [previous.invoice]).map(b => [b.key, b]));
        const receipts = (next.invoices ?? [next.invoice]).filter(b => {
          const before = prior.get(b.key);
          return before && BigInt(b.receivedStroops) > BigInt(before.receivedStroops);
        });
        if (receipts.length === 1) {
          const bill = receipts[0];
          const received = BigInt(bill.receivedStroops) - BigInt(prior.get(bill.key).receivedStroops);
          toast(`${number(bill)} · ${money(received, bill.asset)} received · ${bill.status}`);
          const target = payment || route()[1] === bill.key ? $('.document') : $(`.row[href="#invoice/${bill.key}"]`);
          if (bill.status === 'Paid') target?.classList.add('just-paid');
        } else toast(receipts.length ? `${receipts.length} invoices received payments` : 'Invoices updated');
      }
    } else document.querySelectorAll('.sync').forEach(el => {
      el.outerHTML = syncLine(receiver(el.dataset.asset));
    });
  } catch {
    if (state === previous && !homeRoute(route()[0])) {
      for (const m of Object.values(previous.receivers ?? [previous.merchant])) if (m.receiver) m.stale = 1;
      if (!$('form:not(details form)') && !$('details[open] form')) render();
      notice('Connection lost. Showing the last verified balances.');
    }
  } finally { refreshing = false; }
}
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
document.addEventListener('visibilitychange', tick);
setInterval(tick, 15000);
reload().catch(error => {
  main.removeAttribute('aria-busy');
  document.body.className = payment ? 'checkout' : 'entry';
  main.innerHTML = empty(payment ? 'Invoice unavailable' : 'Unable to load Matchline',
    esc(error.message), '<button class="btn primary" data-action="retry">Retry</button>');
});
