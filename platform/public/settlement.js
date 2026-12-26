import { assets } from './assets.js';
import { stale } from './stellar.js';

const currency = ({ asset = 'XLM' }) => asset;
const short = value => value && value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-5)}` : value;
const accountLine = (label, value, field) =>
  `<dl>${field(label, short(value))}</dl><details class="flow-technical"><summary>Full ${label.toLowerCase()}</summary><dl>${field(label, value)}</dl></details>`;

// Ordered guide rail for the settlement journey. Steps 1-3 show completed once a
// receiver is linked; they describe the finished setup, not a live connection.
const STEPS = [
  ['Connect wallet', 'Link Varial on Stellar testnet without signing anything.'],
  ['Choose asset', 'Pick one test currency for this payment account.'],
  ['Review setup', 'Check the permanent payout account before approving.'],
  ['Receive payments', 'Invoices in this asset can be issued and paid.'],
  ['Collect payments', 'Withdraw the payment balance to your payout account.'],
];

function stageOf({ linked, source, review, pending, owner }) {
  if (pending?.kind === 'deploy' || review?.intent.kind === 'deploy') return 3;
  if (linked) {
    if (pending?.kind === 'settle' || review?.intent.kind === 'settle' || (source && owner && source === owner)) return 5;
    return 4;
  }
  return source ? 2 : 1;
}

function rail(stage, linked, esc, delayed) {
  const items = STEPS.map(([title], i) => {
    const n = i + 1;
    const done = n < stage || (linked && n <= 3);
    const current = n === stage;
    return `<li class="${done ? 'done' : ''} ${current ? 'current' : ''}">
      <span class="rail-marker" aria-hidden="true">${done ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>' : n}</span>
      <span class="rail-title" ${current ? 'aria-current="step"' : ''}>${esc(title)}</span></li>`;
  }).join('');
  return `<div class="flow-rail">
    <p class="rail-progress" aria-hidden="true">Step ${stage} of 5</p>
    <ol class="rail-steps" aria-label="Settlement progress">${items}</ol>
    <p class="rail-caption">${esc(delayed ? 'Wait for a fresh testnet check before collecting or issuing invoices.' : STEPS[stage - 1][1])}</p>
    <div class="rail-art" aria-hidden="true"></div>
  </div>`;
}

export function merchantPanel({ view, source, review, pending, progress, message, balance, esc, xlm, button, field }) {
  const m = view.merchant;
  const asset = view.asset ?? 'XLM';
  const linked = Boolean(m.receiver);
  const owner = m.owner;
  const isDemo = Boolean(view.demo);
  const delayed = !isDemo && linked && stale(m);
  const stage = isDemo ? 5 : delayed && !pending && !review ? 4 : stageOf({ linked, source, review, pending, owner });
  const busy = Boolean(progress);
  const issuer = assets[asset].issuer;
  const usdcNote = asset === 'USDC' && !review && !pending ? `<p class="flow-note">Add Circle’s test USDC to Varial to create an authorized trustline. Keep test XLM for network fees, and never send XLM to a USDC invoice.</p>` : '';

  const linkedBadge = a => {
    const r = a === asset ? m : view.receivers?.[a];
    if (!r?.receiver) return '';
    return !isDemo && stale(r) ? '<span class="flow-stale-badge">Refresh needed</span>' : '<span class="flow-linked">Enabled</span>';
  };
  const assetLinks = `<div class="flow-assets" role="navigation" aria-label="Settlement asset">
    ${Object.keys(assets).map(a => `<a href="#settlement/${a}" class="flow-asset ${a === asset ? 'selected' : ''}" ${a === asset ? 'aria-current="page"' : ''}>
      <strong>${a}</strong><span>${a === 'XLM' ? 'Native on Stellar' : 'Experimental'}</span>${linkedBadge(a)}</a>`).join('')}
  </div>`;

  const installHelp = `<a class="flow-install" href="https://docs.varialwallet.com/extension-varial-sdk/installation" target="_blank" rel="noreferrer">Install Varial from the official guide</a>`;
  const wrongOwner = linked && source && owner && source !== owner;
  const anyLinked = Object.keys(assets).some(a => (a === asset ? m : view.receivers?.[a])?.receiver);

  let title, body;
  if (isDemo) {
    const assetPayouts = (view.payouts ?? []).filter(p => currency(p) === asset);
    const collected = assetPayouts.reduce((sum, p) => sum + BigInt(p.amount), 0n);
    title = 'Recorded testnet settlement';
    body = `<p class="flow-status"><span class="flow-live">${esc(asset)} receiver verified on Stellar testnet.</span></p>
      <p>Each currency uses its own permanent Soroban receiver tied to one fixed payout account. ${collected ? `${esc(xlm(collected.toString(), asset))} was collected to the owner while invoice receipts stayed intact.` : 'No payout was made in this capture.'}</p>
      ${assetLinks}
      <h3 class="flow-subhead">Fixed payout account</h3>
      ${accountLine('Permanent payout account', owner, field)}
      <p class="flow-note">This interactive demo is read-only. Create a free workspace to connect Varial or deploy your own Stellar testnet receiver.</p>
      <div class="actions"><a class="btn primary" href="/#signup">Create your own workspace</a><a class="btn secondary" href="#invoices">Inspect demo invoices</a></div>`;
  } else if (pending) {
    title = 'Awaiting confirmation';
    body = `<p>Check the original transaction before doing anything else. Do not send it again.</p>
      ${!busy ? button('check', 'Check transaction') : ''}
      ${assetLinks}
      <details class="flow-technical"><summary>Transaction details</summary>
        <p><a class="txlink" href="https://stellar.expert/explorer/testnet/tx/${pending.hash}" target="_blank" rel="noreferrer">View the original transaction on Stellar Expert</a></p>
        <dl>${field('Transaction hash', pending.hash)}
        ${pending.kind === 'deploy' ? field('Receiver', pending.receiver) + field('Owner', pending.source) : ''}</dl></details>`;
  } else if (review) {
    const i = review.intent;
    title = i.kind === 'deploy' ? 'Review payment setup' : 'Review collection';
    body = `<dl>${i.kind === 'deploy' ? field('Set up payouts in', asset) : field('Estimated payout', xlm(review.amount, asset))}
      ${field('Maximum network fee', xlm(review.fee, 'XLM'))}
      ${field('Permanent payout account', i.source)}</dl>
      ${i.kind === 'deploy' ? `<p>Approving in Varial submits this setup to Stellar testnet. Each invoice then gets its own address, and only this wallet can collect. Setup creates one payment account per currency, and the payout account cannot be changed later.</p>` : ''}
      ${i.kind === 'settle' ? `<p>Approving in Varial submits the collection to Stellar testnet. It withdraws the entire ${esc(asset)} balance, including unmatched deposits and payments that arrive after this review. Historical receipts never change.</p>` : ''}
      <details class="flow-technical"><summary>Signing details</summary><dl>${field('Signing account', i.source)}
        ${issuer ? field('Testnet USDC issuer', issuer) : ''}${field('Asset contract', i.sac)}${field('Receiver', review.receiver)}
        ${i.kind === 'deploy' ? field('Contract SHA-256', i.wasm) : ''}
        ${field('Transaction hash', review.hash)}</dl></details>
      ${!busy ? `<div class="actions">${button('sign', 'Review in Varial')}${button('cancel', 'Cancel', 'ghost')}</div>` : ''}`;
  } else if (!linked && !source) {
    title = 'Connect your wallet';
    body = `<p>Use a funded Stellar testnet account in Varial (formerly Freighter). Connecting never signs or sends anything, and Matchline never asks for your secret key.</p>
      ${!busy ? button('connect', 'Connect Varial') : ''}
      ${installHelp}
      <p class="flow-note">${anyLinked ? 'Already enabled a currency? Choose it to review its setup.' : 'You can set up XLM and USDC separately.'}</p>
      ${assetLinks}${usdcNote}`;
  } else if (!linked && source) {
    title = 'Choose a payment asset';
    body = `<p class="flow-connected"><span class="flow-dot" aria-hidden="true"></span>Varial connected on Stellar testnet</p>
      ${accountLine('Connected account', source, field)}
      <p>Each currency you enable gets its own payment account, permanently tied to this wallet — only this wallet can collect. Network fees are paid in test XLM.</p>
      ${assetLinks}${usdcNote}
      ${!busy ? `<div class="actions">${button('prepare', `Review ${asset} setup`)}${button('reset', 'Disconnect', 'ghost')}</div>` : ''}`;
  } else if (delayed) {
    title = 'Refresh payment tracking';
    body = `<p>Payment tracking is delayed. Refresh before issuing invoices or collecting payments.</p>
      <div class="actions"><button type="button" class="btn primary" data-action="refresh" data-asset="${asset}">Refresh tracking</button>
      ${source ? button('reset', 'Disconnect', 'ghost') : ''}</div>
      ${assetLinks}${usdcNote}`;
  } else {
    const collect = stage === 5 && !wrongOwner;
    title = collect ? 'Collect payments' : 'Your payment setup is ready';
    const draft = view.invoices?.find(b => !b.issued && currency(b) === asset);
    let collection;
    if (wrongOwner) {
      collection = `<p class="flow-warning">Collection requires the fixed payout account. The connected account does not match it.</p>
        ${accountLine('Expected payout account', owner, field)}
        ${accountLine('Connected account', source, field)}
        ${!busy ? button('reset', 'Disconnect', 'ghost') : ''}`;
    } else if (collect) {
      collection = `<p>Review a withdrawal of the payment balance to your payout account. Approval in Varial submits it to Stellar testnet.</p>
        ${!busy ? `<div class="actions">${button('prepare', 'Review collection')}${button('reset', 'Disconnect', 'ghost')}</div>` : ''}`;
    } else {
      collection = `<p>Connect the payout account with Varial to review a collection. Connecting never signs anything.</p>
        ${!busy ? `<div class="actions">${button('connect', 'Connect Varial')}${source ? button('reset', 'Disconnect', 'ghost') : ''}</div>` : ''}`;
    }
    let balanceBlock;
    if (balance && balance.receiver === m.receiver) {
      const when = new Date(balance.checked).toLocaleString();
      balanceBlock = balance.amount === null
        ? `<p class="flow-balance-empty">No balance entry found. We can’t confirm an amount yet. Check again after a payment or review collection with Varial.</p>`
        : `<p class="flow-amount">${esc(xlm(balance.amount, asset))}</p>`;
      balanceBlock += `<p class="flow-asof">Checked ${esc(when)} · a read-only snapshot. Review collection confirms what’s available.</p>
        ${!busy ? button('balance', 'Check again', 'secondary') : ''}`;
    } else {
      balanceBlock = `<p class="flow-asof">Read-only snapshot of the payment account on Stellar testnet. Review collection confirms what’s available.</p>
        ${!busy ? button('balance', 'Check balance', 'secondary') : ''}`;
    }
    body = `${collect ? '' : `<p class="flow-status"><span class="flow-live">${esc(asset)} payments are enabled on Stellar testnet.</span></p>
      <div class="actions"><a class="btn primary" href="#${draft ? 'invoice/' + esc(draft.key) : 'new'}">${draft ? 'Open your draft' : `New ${asset} invoice`}</a></div>`}
      ${assetLinks}
      <h3 class="flow-subhead">Payment balance</h3>${balanceBlock}
      <h3 class="flow-subhead">${collect ? 'Payout destination' : 'Collect payments'}</h3>
      ${wrongOwner ? '' : accountLine('Permanent payout account', owner, field)}
      ${collection}${usdcNote}`;
  }

  const phase = pending ? 'pending' : review ? 'review' : 'idle';
  const label = isDemo ? 'Interactive demo · Recorded Stellar testnet evidence · read-only' : 'Varial · Experimental · Stellar testnet · no real funds';
  return `<section class="wallet settlement-flow" data-phase="${phase}"${busy ? ' data-progress' : ''} aria-label="Browser wallet">
    ${rail(stage, linked, esc, delayed)}
    <div class="flow-content">
      <div><span class="wallet-label">${label}</span><h2 tabindex="-1">${esc(title)}</h2></div>
      ${body}<p role="status" class="flow-message">${esc(progress || message || '')}</p>
    </div>
  </section>`;
}

function advanced(state, asset, m, delayed, { esc, code, cli, input }) {
  const deploy = `${cli} contract deploy --network testnet --source merchant --wasm target/wasm32v1-none/release/matchline_settlement.wasm --optimize=false -- --owner "$(${cli} keys address merchant)" --asset ${assets[asset].contract} --workspace ${m.id}`;
  return `<details class="cli settlement-advanced"><summary>Advanced details</summary>
    <dl class="advanced-ledger">
      ${m.receiver ? `<div><dt>Receiver contract</dt><dd>${code(m.receiver, 'Copy receiver')}</dd></div>` : ''}
      ${m.owner ? `<div><dt>Fixed payout account</dt><dd>${code(m.owner, 'Copy payout account')}</dd></div>` : ''}
      <div><dt>${asset} asset contract</dt><dd>${code(assets[asset].contract, 'Copy contract')}</dd></div>
      ${assets[asset].issuer ? `<div><dt>Pinned testnet USDC issuer</dt><dd>${code(assets[asset].issuer, 'Copy issuer')}</dd></div>` : ''}
      <div><dt>Workspace</dt><dd><code>${esc(m.id)}</code></dd></div>
      <div><dt>Settlement WASM SHA-256</dt><dd><code>${esc(state.settlementHash)}</code></dd></div>
    </dl>
    ${m.receiver ? (state.demo ? '' : delayed ? '<p class="subtle">Refresh payment tracking before using the CLI collection simulation.</p>' :
      `<details><summary>Collect with Stellar CLI instead</summary><p>Simulate with your merchant identity to see the available balance. To collect it, review the destination and change <code>--send=no</code> to <code>--send=yes</code> once. Collection does not change invoice receipts.</p>
      ${code(`${cli} contract invoke --network testnet --source merchant --id ${m.receiver} --send=no -- settle`, 'Copy simulation')}</details>`) :
    `<details><summary>Stellar CLI or existing receiver</summary>
      <details><summary>1. Build the settlement contract</summary><p>From the Matchline source directory, use Stellar CLI 30.0.1 and Rust 1.99.1 with the wasm32v1-none target.</p>
        ${code('stellar contract build --locked --package matchline-settlement')}<p>Expected WASM hash: <code>${esc(state.settlementHash)}</code></p></details>
      <details><summary>2. Deploy on Stellar testnet</summary>
        <p>Use a funded disposable identity named <b>merchant</b> in <code>.local/testnet-platform</code>. This command signs and deploys a new contract. Run it only after reviewing and approving this testnet action.</p>
        ${code(deploy, 'Copy deploy command')}<p>Workspace ID: <code>${m.id}</code></p></details>
      <form method="post" data-form="settlement"><h3>3. Verify and link</h3>
        <input type="hidden" name="asset" value="${asset}">
        ${input('owner', 'Public payout account', 'required placeholder="G..." maxlength="56" pattern="G[A-Z2-7]{55}"')}
        ${input('receiver', 'Deployed contract', 'required placeholder="C..." maxlength="56" pattern="C[A-Z2-7]{55}"')}
        <p class="warning">This binding is permanent. Use testnet public addresses only. Never paste a secret key.</p>
        <button class="btn primary">Verify receiver on testnet</button>
      </form></details>`}
  </details>`;
}

export function settlementPage(state, asset, wallet, { heading, receiver, syncLine, receipt, code, cli, input, esc }) {
  const m = receiver(asset);
  const payouts = state.payouts.filter(p => currency(p) === asset);
  return `${heading('Settlement')}
  <div class="settlement">
    ${wallet.panel()}
    ${m.receiver ? syncLine(m) : ''}
    ${wallet.unresolved() ? '' : advanced(state, asset, m, !state.demo && m.receiver ? stale(m) : false, { esc, code, cli, input })}
    ${m.receiver ? `<section class="sheet payouts">
      <h2>Payout history</h2>
      <p class="subtle">Confirmed transfers from this receiver to your payout account since tracking began. This is not the available balance.</p>
      ${payouts.length ? payouts.map(p => receipt(p, true)).join('') : '<p>No confirmed payouts recorded.</p>'}</section>` : ''}
  </div>`;
}
