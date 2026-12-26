import { checkWallet, confirmation, connect, endpoint, installment, intentFor, prepare, receiverBalance, signReviewed, stale } from './stellar.js';
import { assets } from './assets.js';
import { merchantPanel } from './settlement.js';

// Use the packages' local browser builds only when a user opens the wallet flow.
const scripts = new Map();
async function library(path, name) {
  if (!scripts.has(path)) {
    scripts.set(path, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = path;
      script.onload = () => resolve(window[name]);
      script.onerror = () => reject(new Error('Could not load the wallet tools. Reload the page.'));
      document.head.append(script);
    }));
  }
  return scripts.get(path);
}

const confirmations = { pay: 'Payment confirmed', settle: 'Payout confirmed', deploy: 'Payout account linked' };
const currency = ({ asset = 'XLM' }) => asset;
const matches = (view, asset) => view?.merchant && currency(view) === asset && view.sac === assets[asset].contract &&
  (view.merchant.asset === undefined || view.merchant.asset === asset) && (!view.invoice || currency(view.invoice) === asset);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createWallet({ state, checkout, visible, api, esc, xlm, render, reload, toast }) {
  let selected, scope, source, review, progress, message, balance, checking = false;
  function reset() {
    selected = scope = source = review = progress = message = balance = undefined;
  }
  function active() {
    const view = state();
    const asset = view && currency(view);
    if ((asset !== 'XLM' && asset !== 'USDC') || !matches(view, asset) || (checkout && !view.invoice)) return reset();
    const id = checkout ? view.invoice.destination : view.merchant.id;
    // Existing native transactions must remain recoverable after upgrading.
    const key = `matchline:testnet:${asset === 'XLM' ? '' : 'USDC:'}${id}`;
    if (key !== scope?.key) {
      // Retain only the connected public account across an idle same-workspace
      // asset switch. Reviews, pending progress, messages and snapshots never carry.
      const connected = !checkout && !checking && scope?.id === id ? source : undefined;
      reset();
      source = connected;
      scope = { asset, key, id };
    }
    return scope;
  }
  function ensureCurrent(flow) {
    if (!visible() || active() !== flow) throw new Error('The wallet screen changed. Review again.');
  }
  function record() {
    try {
      const flow = active();
      if (!flow) return null;
      const pending = JSON.parse(localStorage.getItem(flow.key));
      if (pending && currency(pending) === flow.asset && /^[0-9a-f]{64}$/.test(pending.hash) &&
        Object.hasOwn(confirmations, pending.kind)) return pending;
    } catch {
      // Reading a checkout must still work when the browser blocks storage.
    }
    return null;
  }
  const button = (action, text, style = 'primary') =>
    `<button type="button" class="btn ${style}" data-wallet="${action}">${esc(text)}</button>`;
  const field = (name, value) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`;
  function snapshot(view, asset) {
    if (!balance) return undefined;
    const newer = [...(view.payouts ?? []), ...(view.unmatched ?? [])].some(p => currency(p) === asset && p.ledger > balance.ledger) ||
      (view.invoices ?? []).some(b => currency(b) === asset && (b.payments ?? []).some(p => p.ledger > balance.ledger));
    if (balance.receiver !== view.merchant?.receiver || stale(view.merchant) || newer) balance = undefined;
    return balance;
  }
  function panel() {
    const flow = active();
    if (!flow) return '';
    const { asset } = flow;
    const issuer = asset === 'USDC' ? field('Testnet USDC issuer', assets.USDC.issuer) : '';
    const pending = record();
    if (!checkout) return merchantPanel({
      view: state(), source, review, pending, progress, message,
      balance: snapshot(state(), asset), esc, xlm, button, field,
    });
    if (!pending && !progress && checkout && state().invoice.outstandingStroops === '0') return '';
    const title = pending ? 'Awaiting confirmation' : review ? 'Review transaction' :
      `Pay ${xlm(state().invoice.outstandingStroops, asset)}`;
    let body;
    if (pending) {
      body = `<p>Check the original transaction before doing anything else. Do not send it again.</p>
        <a class="txlink" href="https://stellar.expert/explorer/testnet/tx/${pending.hash}" target="_blank" rel="noreferrer">${pending.hash}</a>
        ${!progress ? button('check', 'Check transaction') : ''}`;
    } else if (review) {
      const i = review.intent;
      body = `<dl>${field('Payment', xlm(review.amount, asset))}
        ${field('Remaining after payment', xlm(String(BigInt(i.outstanding) - BigInt(review.amount)), asset))}
        ${field('Maximum network fee', xlm(review.fee, 'XLM'))}
        ${field('Invoice destination', i.destination)}</dl>
        <details><summary>Signing details</summary><dl>${field('Signing account', i.source)}
          ${field('Invoice ID', i.id) + field('Payout account', i.owner)}
          ${issuer}${field('Asset contract', i.sac)}${field('Receiver', review.receiver)}
          ${field('Transaction hash', review.hash)}</dl></details>
        ${!progress ? `<div class="actions">${button('sign', 'Review in Varial')}${button('cancel', 'Cancel', 'ghost')}</div>` : ''}`;
    } else if (source) {
      const due = state().invoice.outstandingStroops.padStart(8, '0');
      const full = due.slice(0, -7) + ('.' + due.slice(-7)).replace(/0+$/, '').replace(/\.$/, '');
      body = `<dl>${field('Connected account', source)}</dl>
        <label>Payment amount (${asset})<input id="installment" inputmode="decimal" maxlength="20" value="${esc(selected ?? full)}"></label>
        <p>Pay in full or enter a smaller amount. The balance updates after confirmation.</p>
        ${!progress ? `<div class="actions">${button('prepare', 'Check and review')}${button('reset', 'Disconnect', 'ghost')}</div>` : ''}`;
    } else {
      body = `<p>Use a funded testnet account in Varial (formerly Freighter). Connecting does not sign or send anything.</p>
        ${!progress ? button('connect', 'Connect Varial') : ''}`;
    }
    return `<section class="wallet" aria-label="Browser wallet">
      <div><span class="wallet-label">Varial · Stellar testnet · ${asset} · Experimental</span><h2>${title}</h2></div>
      ${issuer && !review && !pending ? `<p>Add test USDC to your wallet to enable its trustline.
        You’ll need enough test USDC to pay and test XLM for network fees.</p>
        <details><summary>Check the USDC issuer</summary><dl>${issuer}</dl></details>` : ''}
      ${body}<p role="status">${esc(progress || message || '')}</p>
    </section>`;
  }
  function paint(text) {
    progress = text;
    const el = document.querySelector('.wallet');
    if (el && visible() && state()) {
      const refocus = !checkout && el.contains(document.activeElement);
      el.outerHTML = panel();
      if (refocus && (!document.activeElement || document.activeElement === document.body)) {
        document.querySelector('.wallet h2')?.focus({ preventScroll: true });
      }
    }
  }
  async function fresh(flow) {
    ensureCurrent(flow);
    const { asset, id } = flow;
    if (!checkout && state().merchant.receiver) {
      await api('/refresh', { asset });
      ensureCurrent(flow);
    }
    let next = await api(checkout ? `${checkout}?check=1` : '/session');
    ensureCurrent(flow);
    if (!checkout && next?.merchant?.id !== id) throw new Error('Workspace changed. Reload before continuing.');
    if (!checkout && next.receivers) {
      next = { ...next, asset, merchant: next.receivers[asset], sac: assets[asset].contract };
    }
    if (!matches(next, asset) || (checkout ? next.invoice?.destination !== id : next.merchant.id !== id)) {
      throw new Error('The workspace, invoice or currency changed. Reload before continuing.');
    }
    return next;
  }
  async function track(sdk, server, flow, pending, attempts) {
    balance = undefined;
    for (let n = 0; n < attempts; n++) {
      ensureCurrent(flow);
      if (record()?.hash !== pending.hash) return;
      paint('Checking the transaction on Stellar testnet...');
      const status = await confirmation(sdk, server, pending);
      ensureCurrent(flow);
      if (record()?.hash !== pending.hash) return;
      if (status === 'failed' || status === 'expired') {
        localStorage.removeItem(flow.key);
        message = status === 'expired' ? 'The transaction expired without confirmation. Refresh before retrying.'
          : 'The transaction failed on testnet. Check the account balance and review again.';
        await reload();
        return;
      }
      if (status === 'confirmed') {
        paint('Confirmed on testnet. Verifying the workspace...');
        let view = await fresh(flow);
        if (pending.kind === 'deploy' && !view.merchant.receiver) {
          await api('/settlement', { asset: flow.asset, owner: pending.source, receiver: pending.receiver });
          view = await fresh(flow);
        }
        const found = pending.kind === 'deploy'
          ? view.merchant.receiver === pending.receiver && view.merchant.owner === pending.source
          : (checkout ? view.invoice.payments : view.payouts).some(p => p.txHash === pending.hash && currency(p) === flow.asset);
        if (found && record()?.hash === pending.hash) {
          localStorage.removeItem(flow.key);
          reset();
          await reload();
          toast(confirmations[pending.kind]);
          return;
        }
      }
      if (n + 1 < attempts) await pause(3200);
    }
    message = 'Confirmation is still pending. Check this transaction again later.';
  }

  async function act(action) {
    if (checking || !state() || !visible()) return;
    const flow = active();
    if (!flow) return;
    if (action === 'cancel') { review = undefined; paint(); return; }
    if (action === 'balance' && (checkout || review || !state().merchant.receiver)) return;
    if (action === 'reset') {
      reset();
      paint();
      await window.freighterApi?.disconnect?.();
      return;
    }
    checking = true;
    message = '';
    try {
      let amount;
      if (checkout && action === 'prepare') {
        selected = document.querySelector('#installment')?.value.trim();
        if (selected !== undefined) amount = installment(selected, state().invoice.outstandingStroops);
      }
      paint('Loading wallet tools...');
      const sdk = await library('/stellar-sdk.js', 'StellarSdk');
      ensureCurrent(flow);
      const server = new sdk.rpc.Server(endpoint, { timeout: 15000 });
      const pending = record();
      if (pending) {
        review = undefined;
        return await track(sdk, server, flow, pending, 1);
      }
      if (action === 'check') return await reload();
      if ((action === 'prepare' || action === 'balance') && !checkout && state().merchant.receiver && stale(state().merchant)) {
        throw new Error('Payment tracking is delayed. Refresh before continuing.');
      }
      if (action === 'balance' && !checkout && !review && state().merchant.receiver) {
        const view = state();
        balance = undefined;
        paint('Checking your balance on Stellar testnet...');
        const result = await receiverBalance(sdk, server, view).catch(() => {
          throw new Error('Could not verify the balance on testnet. Refresh tracking and try again.');
        });
        ensureCurrent(flow);
        if (state().merchant.receiver !== view.merchant.receiver) throw new Error('Payment account changed. Check again.');
        balance = { ...result, receiver: view.merchant.receiver, checked: Date.now() };
        return;
      }
      const wallet = await library('/varial.js', 'freighterApi');
      ensureCurrent(flow);
      if (action === 'connect') {
        paint('Waiting for Varial access...');
        const connected = await connect(sdk, wallet);
        ensureCurrent(flow);
        source = connected;
      } else if (action === 'prepare') {
        balance = undefined;
        paint('Checking the balance and network fee on testnet...');
        await checkWallet(sdk, wallet, source);
        const intent = intentFor(sdk, await fresh(flow), source, amount);
        if (JSON.stringify(intent) !== JSON.stringify(intentFor(sdk, state(), source, amount))) {
          await reload();
          throw new Error('The balance changed. Review the latest details.');
        }
        const plan = await prepare(sdk, server, intent);
        ensureCurrent(flow);
        review = plan;
      } else if (action === 'sign' && review) {
        const plan = review;
        const submit = async () => {
          ensureCurrent(flow);
          if (record()) throw new Error('A transaction is already being checked.');
          paint('Rechecking the details. Approve only the reviewed transaction in Varial.');
          const signed = await signReviewed(sdk, wallet, plan, () => fresh(flow), () => ensureCurrent(flow));
          ensureCurrent(flow);
          if (plan !== review || record()) throw new Error('The wallet screen changed. Nothing was sent.');
          const saved = { asset: flow.asset, hash: plan.hash, expires: plan.expires, kind: plan.intent.kind, receiver: plan.receiver, source };
          // Save the hash before the only broadcast attempt. Never persist the signed envelope.
          localStorage.setItem(flow.key, JSON.stringify(saved));
          review = undefined;
          progress = 'Submitting once to Stellar testnet...';
          render();
          // Even an RPC error can leave submission uncertain. Resolve only by the original hash.
          await server.sendTransaction(signed).catch(() => {});
          await track(sdk, server, flow, saved, 6);
        };
        if (navigator.locks) await navigator.locks.request(flow.key, submit);
        else await submit();
      }
    } catch (error) {
      if (active() !== flow) return;
      review = undefined;
      if (state() && record()) message = 'Confirmation is unavailable. Check this transaction again without resending.';
      else message = error instanceof Error && !error.message.includes('XDR') && error.message.length < 180
        ? error.message : 'Wallet request could not be completed. Check the network and refresh.';
    } finally {
      checking = false;
      paint();
    }
  }
  return { panel, act, reset, busy: () => checking || Boolean(review), unresolved: () => Boolean(record()) };
}
