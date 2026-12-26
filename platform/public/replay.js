import { reconciliation } from './overview.js';

const interval = 4500;

export function openReplay(state, { esc, number, money }, track = () => {}) {
  const frames = state.replay;
  const { rows } = reconciliation(state, 'XLM');
  const invoices = state.invoices.filter((b) => b.asset === 'XLM');
  const wallets = [...new Set(rows.map((row) => row.payment.payer))];
  const format = (amount) => esc(money(amount, 'XLM'));
  const last = frames.length - 1;
  let completed = false;
  let index = 0;
  let running = true;
  let timer;

  const dialog = document.createElement('dialog');
  dialog.className = 'payment-replay';
  dialog.setAttribute('aria-labelledby', 'replay-title');
  dialog.innerHTML = `
    <div class="spread"><h2 id="replay-title">Payment replay</h2>
      <button type="button" class="btn ghost small" data-replay="close">Close</button></div>
    <div class="replay-steps" role="group" aria-label="Replay steps">
      ${frames.map((frame, i) => `<button type="button" data-step="${i}">${frame.duplicate ? 'Check' : i || 'Start'}</button>`).join('')}
    </div>
    <div class="replay-frame" aria-live="polite" aria-atomic="true"></div>
    <div class="replay-controls">
      <button type="button" class="btn secondary small" data-replay="previous">Previous</button>
      <button type="button" class="btn primary small" data-replay="play" autofocus>Pause</button>
      <button type="button" class="btn secondary small" data-replay="next">Next</button>
      <button type="button" class="btn ghost small" data-replay="restart">Restart</button>
    </div>`;

  const control = (name) => dialog.querySelector('[data-replay="' + name + '"]');
  function schedule() {
    clearTimeout(timer);
    control('play').textContent = running ? 'Pause' : index === last ? 'Play again' : 'Play';
    if (running) timer = setTimeout(() => show(index + 1, true), interval);
  }

  function show(step, autoplay = false) {
    index = step;
    running = autoplay && index < last;
    const frame = frames[index];
    const row = rows.find((r) => r.payment.eventId === frame.eventId);
    const wallet = row ? wallets.indexOf(row.payment.payer) + 1 : null;
    let title = 'Two equal invoices';
    let detail = 'Each invoice has its own payment address.';
    if (frame.duplicate) {
      if (!completed) track('replay_completed');
      completed = true;
      title = 'Balances unchanged';
      detail = `Reprocessed ${frame.receipts} receipts. No duplicate credits.`;
    } else if (row) {
      title = row.bill ? `Wallet ${wallet} paid ${format(row.amount)}` : `${format(row.amount)} needs review`;
      detail = row.bill
        ? `Matched ${esc(number(row.bill))} by invoice ID.`
        : 'Unknown invoice ID. Neither balance changed.';
    }

    const balances = frame.invoices
      .map((item) => {
        const bill = invoices.find((b) => b.id === item.id);
        const status = item.status === 'Paid' ? 'Paid' : format(item.outstandingStroops) + ' left';
        return `<div class="${row?.bill === bill ? 'current' : ''}">
        <dt>${esc(number(bill))} · ${esc(bill.customer)}</dt><dd>${status}</dd></div>`;
      })
      .join('');
    dialog.querySelector('.replay-frame').innerHTML = `
      <div class="replay-story">
        <small>Recorded Testnet · Ledger ${esc(row?.payment.ledger ?? frame.ledger)}</small>
        <h3>${title}</h3><p>${detail}</p>
        ${row ? `<a href="#receipts/${esc(frame.eventId)}">View receipt</a>` : ''}
      </div>
      <dl>${balances}</dl>
      <div class="replay-totals">
        <strong>${format(frame.received)} received = ${format(frame.allocated)} allocated + ${format(frame.review)} for review</strong>
        <p>${format(frame.outstanding)} outstanding · ${format(frame.unexplained)} unexplained</p>
      </div>`;
    for (const button of dialog.querySelectorAll('[data-step]')) {
      button.setAttribute('aria-current', Number(button.dataset.step) === index ? 'step' : 'false');
    }
    control('previous').disabled = index === 0;
    control('next').disabled = index === last;
    schedule();
  }

  function pause() {
    running = false;
    schedule();
  }
  function close() {
    clearTimeout(timer);
    dialog.close();
  }
  const lifetime = new AbortController();
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    lifetime.abort();
    dialog.remove();
  });
  window.addEventListener('hashchange', close, { signal: lifetime.signal });
  document.addEventListener('visibilitychange', pause, { signal: lifetime.signal });
  dialog.addEventListener('focusin', (e) => {
    if (e.target.closest('a')) pause();
  });
  dialog.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('a')) return close();
    const button = e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-step')) return show(Number(button.dataset.step));
    switch (button.dataset.replay) {
      case 'close':
        return close();
      case 'restart':
        return show(0, true);
      case 'previous':
        return show(index - 1);
      case 'next':
        return show(index + 1);
      case 'play':
        if (index === last) return show(0, true);
        running = !running;
        schedule();
    }
  });
  document.body.append(dialog);
  show(0, true);
  dialog.showModal();
  track('replay_started');
}
