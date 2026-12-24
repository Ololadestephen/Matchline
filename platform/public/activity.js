import { stale as delayed } from './stellar.js';
const receivers = state => state.receivers ?? { XLM: state.merchant };
const assetOf = item => item.asset || 'XLM';
const outstanding = b => b.issued && BigInt(b.outstandingStroops) > 0n;
const date = value => new Date(value).toLocaleDateString('en', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});
const timestamp = value => value ? new Date(value).toLocaleString() : 'Not recorded';
const rank = { delayed: 0, exception: 1, overdue: 2, followUp: 3, confirmed: 4, future: 5 };


// One current notice per invoice. A new balance or due milestone needs a fresh
// review, but polling, sorting and acknowledging never change ledger history.
function notices(state, stale = delayed) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const soon = new Date(now + 7 * 86400000).toISOString().slice(0, 10);
  const rows = [];
  for (const [asset, receiver] of Object.entries(receivers(state))) {
    if (receiver?.receiver && !receiver.historical && stale(receiver)) {
      rows.push({ id: `sync:${asset}:${receiver.ledger ?? 'start'}`, asset, priority: rank.delayed });
    }
  }
  for (const event of state.unmatched ?? []) {
    const asset = assetOf(event);
    rows.push({ id: `unmatched:${asset}:${event.eventId}`, event, asset, priority: rank.exception });
  }
  for (const event of state.payouts ?? []) {
    const asset = assetOf(event);
    rows.push({ id: `payout:${asset}:${event.eventId}`, event, asset, payout: true, priority: rank.confirmed });
  }
  for (const bill of state.invoices) {
    if (!bill.issued) continue;
    const asset = assetOf(bill);
    const unpaid = outstanding(bill);
    const excess = BigInt(bill.overpaidStroops) > 0n;
    const partial = unpaid && BigInt(bill.receivedStroops) > 0n;
    const phase = !unpaid ? 'settled' : bill.dueDate < today ? 'overdue' :
      bill.dueDate === today ? 'today' : bill.dueDate <= soon ? 'soon' : 'later';
    const priority = excess ? rank.exception : !unpaid ? rank.confirmed :
      phase === 'overdue' ? rank.overdue : phase === 'later' && !partial ? rank.future : rank.followUp;
    // Future invoices are available for reminders without creating early alerts.
    const id = priority === rank.future ? null : `invoice:${asset}:${bill.key}:${bill.receivedStroops}:${phase}`;
    rows.push({ id, asset, bill, unpaid, excess, partial, phase, priority });
  }
  const acknowledged = new Set(state.acknowledged);
  return rows.map(row => ({
    ...row, read: acknowledged.has(row.id), attention: row.priority < rank.confirmed,
    ledger: row.event?.ledger ?? row.bill?.payments.at(-1)?.ledger ?? 0,
  }));
}

export function unreadIds(state) {
  return notices(state).flatMap(row => row.id && !row.read ? [row.id] : []);
}

export function reminderText(state, b, { stale, money, number, overdue }) {
  if (!outstanding(b) || !state.origin || !b.token) return '';
  const asset = assetOf(b);
  const receiver = receivers(state)[asset];
  if (!receiver?.receiver || (!receiver.historical && stale(receiver))) return '';
  const due = `${overdue(b) ? 'was' : 'is'} due on ${date(b.dueDate)}`;
  const checkoutUrl = `${state.origin}${state.demo ? '/demo/pay/' : '/pay/'}${b.token}`;
  return `Hi ${b.customer},\n\nA reminder from ${b.profile?.name || state.merchant.name}: invoice ${number(b)} ${due}. ` +
    `The remaining balance is ${money(b.outstandingStroops, asset)} on Stellar testnet only. Do not send real funds.\n\n` +
    `Private checkout: ${checkoutUrl}\n\nIf you’ve already paid, please check the receipt before paying again. Thank you!`;
}

export function reminder(state, b, helpers) {
  const message = reminderText(state, b, helpers);
  if (!message) return '';
  const { copy, esc, icon } = helpers;
  return `<details class="reminder-preview" data-invoice="${esc(b.key)}">
    <summary>Preview reminder</summary>
    <p class="reminder-message">${esc(message)}</p>
    <div class="spread">${copy(message, 'Copy reminder')}
      <small>${icon('lock')} Share only with this client. Nothing is sent automatically.</small></div>
  </details>`;
}

function evidence(events, asset, bill, payout, receiver, { esc, icon, money }) {
  if (!events.length) return '';
  const field = (label, value) => `<dt>${label}</dt><dd><code>${esc(value ?? 'Not recorded')}</code></dd>`;
  return `<details class="activity-evidence">
    <summary>Transfer evidence (${events.length})</summary>
    <dl>${field('Receiver', receiver?.receiver)}
      ${payout ? field('Fixed payout account', receiver?.owner) : ''}
      ${bill ? field('Invoice address', bill.destination) + field('Invoice ID', bill.id) : ''}</dl>
    ${events.map(event => `<section class="activity-transfer">
      <div class="spread">
        <strong>${event.amount == null ? 'Amount unknown' : esc(money(event.amount, asset))} · Ledger ${esc(event.ledger)}</strong>
        ${/^[a-f0-9]{64}$/i.test(event.txHash) ? `<a class="txlink" href="https://stellar.expert/explorer/testnet/tx/${esc(event.txHash)}" target="_blank" rel="noreferrer">Stellar Expert ${icon('external')}</a>` : ''}
      </div>
      <p class="subtle">${esc(timestamp(event.time))}</p>
      <dl>${payout ? '' : field('Payer', event.payer)}
        ${field('Transaction', event.txHash)}${field('Event ID', event.eventId)}</dl>
    </section>`).join('')}
  </details>`;
}

function item(state, row, helpers) {
  const { esc, icon, avatar, money, number, stale } = helpers;
  const { id, asset, bill, phase, event, payout, read, attention } = row;
  const receiver = receivers(state)[asset];
  const amount = value => esc(money(value, asset));
  let title, status, description, value, symbol;
  if (bill) {
    symbol = avatar(bill.customer);
    title = `<a href="#invoice/${esc(bill.key)}">${esc(bill.customer)} · ${esc(number(bill))}${icon('next')}</a>`;
    const due = { overdue: 'Overdue', today: 'Due today', soon: 'Due soon', later: 'Awaiting' }[phase];
    status = row.excess ? 'Overpaid' : !row.unpaid ? 'Paid' :
      row.partial ? `Partial${phase === 'later' ? '' : ` · ${due}`}` : due;
    value = row.excess ? `${amount(bill.overpaidStroops)} excess` : row.unpaid ?
      `${amount(bill.outstandingStroops)} outstanding` : `${amount(bill.receivedStroops)} received`;
    const last = bill.payments.at(-1);
    description = `${amount(bill.receivedStroops)} of ${amount(bill.dueStroops)} received · Due ${date(bill.dueDate)}`;
    if (last) description += ` · ${bill.payments.length > 1 ? 'Last payment' : 'Confirmed'} ${esc(timestamp(last.time))}`;
    if (row.excess) description += '. Check the payer and transfer amounts against the invoice.';
    if (!receiver?.receiver || (!receiver.historical && stale(receiver))) description += ' · Last known balance';
  } else if (event) {
    symbol = `<span class="tile tile-${payout ? 'b' : 'a'}">${icon(payout ? 'wallet' : 'search')}</span>`;
    title = payout ? `<a href="#settlement/${esc(asset)}">Owner payout${icon('next')}</a>` : 'Unmatched transfer';
    status = payout ? 'Collected' : 'Unmatched';
    value = event.amount == null ? 'Amount unknown' : esc(money(event.amount, event.sentAsset || asset));
    description = payout ? 'Collected to the fixed payout account' :
      `${esc(event.reason || 'No matching invoice')} · Not credited to an invoice`;
    description += ` · Ledger ${esc(event.ledger)}${event.time ? ` · ${esc(timestamp(event.time))}` : ''}`;
    if (event.sentAsset && event.sentAsset !== asset && event.amount != null) {
      description += `. This receiver can only pay out ${esc(asset)}. The other asset cannot be withdrawn.`;
    }
  } else {
    symbol = `<span class="tile tile-a">${icon('time')}</span>`;
    title = `${esc(asset)} updates delayed`;
    status = 'Stale';
    description = `Last verified: ${esc(timestamp(receiver.checked))} · Ledger ${esc(receiver.ledger ?? 'unknown')}. Refresh before sharing reminders.`;
    value = `<button type="button" class="btn secondary small" data-asset="${esc(asset)}" data-action="refresh">${icon('refresh')}Refresh</button>`;
  }
  const review = read ? (attention ? 'Reviewed' : 'Read') : attention ? 'Mark reviewed' : 'Mark read';
  return `<article class="activity-item">
    ${symbol}
    <div>
      <div class="activity-title"><strong>${title}</strong>
        <span class="badge ${attention ? 'awaiting' : row.unpaid ? '' : 'paid'}">${attention || row.unpaid ? '' : icon('check')}${status}</span>
      </div>
      <p class="subtle">${description}</p>
    </div>
    <div class="activity-value"><strong>${value}</strong>
      ${!id || state.demo ? '' : `<button type="button" class="activity-mark" data-${read ? 'unack' : 'ack'}="${esc(id)}">
        ${read ? `${icon('check')}${review} · Undo` : review}</button>`}
    </div>
    ${evidence(bill?.payments ?? (event ? [event] : []), event?.sentAsset || asset, bill, payout, receiver, helpers)}
    ${row.unpaid ? reminder(state, bill, helpers) : ''}
  </article>`;
}

export function activity(state, helpers, tab = 'all') {
  const { icon, heading, stale } = helpers;
  const rows = notices(state, stale);
  const tabs = {
    all: ['All', rows.filter(r => r.id), 'No activity yet', 'Payments and invoices due within seven days will appear here.'],
    attention: ['Needs attention', rows.filter(r => r.attention), 'Nothing needs attention', 'No payment exceptions or approaching due dates.'],
    payments: ['Payments', rows.filter(r => r.event || r.bill?.payments.length), 'No transfers yet', 'Payments, unmatched transfers and payouts will appear here.'],
    reminders: ['Reminders', rows.filter(r => r.unpaid), 'No reminders due', 'Reminders are available for issued invoices with a balance.'],
    reviewed: ['Reviewed', rows.filter(r => r.read), 'No reviewed items', 'Items you mark read or reviewed will appear here.'],
  };
  if (!Object.hasOwn(tabs, tab)) tab = 'all';
  const [, visible, empty, hint] = tabs[tab];
  const unread = rows.filter(r => r.id && !r.read).length;
  const byDue = (a, b) => (a.bill?.dueDate || '').localeCompare(b.bill?.dueDate || '');
  visible.sort((a, b) => tab === 'reminders' ? byDue(a, b) :
    tab === 'payments' ? b.ledger - a.ledger : a.priority - b.priority || (a.unpaid && b.unpaid ? byDue(a, b) : b.ledger - a.ledger));
  const readAllAction = state.demo ? '' : `<button type="button" class="btn secondary" data-action="read-all" ${unread ? '' : 'disabled'}>${icon('check')}Mark all read (${unread})</button>`;
  return `${heading('Activity', readAllAction)}
    <div role="navigation" aria-label="Activity filters" class="activity-tabs">
      ${Object.entries(tabs).map(([key, [label, list]]) => `<a href="#activity${key === 'all' ? '' : '/' + key}" ${tab === key ? 'aria-current="page"' : ''}>${label} <span>${list.length}</span></a>`).join('')}
    </div>
    <p class="subtle activity-hint">${state.demo ?
      'Read-only demo snapshot of recorded Stellar testnet activity. Expand any row to verify its transfer or preview a client reminder.' :
      tab === 'reminders' ?
      'Copy a private reminder for each client. Refresh delayed balances first. Matchline never sends messages.' :
      tab === 'payments' ? 'Payments are grouped by invoice. Expand a row to check each testnet transfer.' :
      'Marking an item read never changes a balance or removes it from Needs attention.'}</p>
    ${visible.length ? `<div class="stack list">${visible.map(row => item(state, row, helpers)).join('')}</div>` :
      `<div class="empty">${icon('paper')}<strong>${empty}</strong><p>${hint}</p><a class="btn secondary" href="#invoices">View invoices</a></div>`}`;
}
