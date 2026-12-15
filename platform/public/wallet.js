import { checkWallet, confirmation, connect, endpoint, intentFor, prepare, signReviewed } from './stellar.js';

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

const labels = { pay: 'Pay invoice', deploy: 'Deploy receiver', settle: 'Collect test XLM' };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createWallet({ state, checkout, visible, api, esc, xlm, render, reload, toast }) {
  let source, review, progress, message, checking = false;
  const kind = () => checkout ? 'pay' : state().merchant.receiver ? 'settle' : 'deploy';
  const key = () => `matchline:testnet:${checkout ? state().invoice.destination : state().merchant.id}`;
  function reset() {
    source = review = progress = message = undefined;
  }
  function record() {
    try {
      const pending = JSON.parse(localStorage.getItem(key()));
      if (pending && /^[0-9a-f]{64}$/.test(pending.hash) && Object.hasOwn(labels, pending.kind)) return pending;
    } catch {
      // Reading a checkout must still work when the browser blocks storage.
    }
    return null;
  }
  const button = (action, text, style = 'primary') =>
    `<button type="button" class="btn ${style}" data-wallet="${action}">${esc(text)}</button>`;
  const field = (name, value) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`;
  function panel() {
    const pending = record();
    if (!pending && !progress && checkout && state().invoice.outstandingStroops === '0') return '';
    const action = pending?.kind ?? kind();
    const title = action === 'pay' && !pending ? `Pay ${xlm(state().invoice.outstandingStroops)}` : labels[action];
    let body;
    if (pending) {
      body = `<p>Check the original transaction before doing anything else. Do not send it again.</p>
        <a class="txlink" href="https://stellar.expert/explorer/testnet/tx/${pending.hash}" target="_blank" rel="noreferrer">${pending.hash}</a>
        ${action === 'deploy' ? `<dl>${field('Receiver', pending.receiver)}${field('Owner', pending.source)}</dl>` : ''}
        ${!progress ? button('check', 'Check transaction') : ''}`;
    } else if (review) {
      const i = review.intent;
      body = `<dl>${field('Signing account', i.source)}
        ${i.kind === 'pay' ? field('Invoice destination', i.destination) + field('Invoice ID', i.id) : ''}
        ${field('Receiver', review.receiver)}
        ${i.kind === 'deploy' ? field('Contract SHA-256', i.wasm) : field(i.kind === 'pay' ? 'Payment' : 'Simulated payout', xlm(review.amount))}
        ${field('Maximum fee', xlm(review.fee))}</dl>
        ${i.kind === 'deploy' ? '<p>This account becomes the permanent payout owner. The receiver will be linked after confirmation.</p>' : ''}
        ${i.kind === 'settle' ? '<p>This collects the entire balance to your signing account, including deposits received after simulation.</p>' : ''}
        ${!progress ? `<div class="actions">${button('sign', 'Review in Varial')}${button('cancel', 'Cancel', 'ghost')}</div>` : ''}`;
    } else if (source) {
      body = `<dl>${field('Connected account', source)}</dl>
        ${!progress ? `<div class="actions">${button('prepare', 'Simulate and review')}${button('reset', 'Disconnect', 'ghost')}</div>` : ''}`;
    } else {
      body = `<p>Use a funded testnet account in Varial (formerly Freighter). Connecting does not sign or send anything.</p>
        ${!progress ? button('connect', 'Connect Varial') : ''}`;
    }
    return `<section class="wallet" aria-label="Browser wallet">
      <div class="spread"><h2>${title}</h2><span>Testnet · Experimental</span></div>
      ${body}<p role="status">${esc(progress || message || '')}</p>
    </section>`;
  }
  function paint(text) {
    progress = text;
    const el = document.querySelector('.wallet');
    if (el && visible() && state()) el.outerHTML = panel();
  }
  async function fresh() {
    if (!visible()) throw new Error('Return to the wallet screen and review again.');
    if (checkout) return api(`${checkout}?check=1`);
    if (state().merchant.receiver) await api('/refresh', {});
    const next = await api('/session');
    if (!next || next.merchant.id !== state().merchant.id) throw new Error('Workspace changed. Reload before continuing.');
    return next;
  }
  async function track(sdk, server, pending, attempts) {
    for (let n = 0; n < attempts; n++) {
      if (!visible() || !state() || record()?.hash !== pending.hash) return;
      paint('Checking the transaction on Stellar testnet...');
      const status = await confirmation(sdk, server, pending);
      if (status === 'failed' || status === 'expired') {
        localStorage.removeItem(key());
        message = status === 'expired' ? 'The transaction expired without confirmation. Refresh before retrying.'
          : 'The transaction failed on testnet. Check the account balance and review again.';
        await reload();
        return;
      }
      if (status === 'confirmed') {
        paint('Confirmed on testnet. Verifying the workspace...');
        let view = await fresh();
        if (pending.kind === 'deploy' && !view.merchant.receiver) {
          await api('/settlement', { owner: pending.source, receiver: pending.receiver });
          view = await fresh();
        }
        const found = pending.kind === 'deploy'
          ? view.merchant.receiver === pending.receiver && view.merchant.owner === pending.source
          : (checkout ? view.invoice.payments : view.payouts).some(p => p.txHash === pending.hash);
        if (found) {
          localStorage.removeItem(key());
          reset();
          await reload();
          toast({ pay: 'Payment confirmed', settle: 'Payout confirmed', deploy: 'Receiver verified and linked' }[pending.kind]);
          return;
        }
      }
      if (n + 1 < attempts) await pause(3200);
    }
    message = 'Confirmation is still pending. Check this hash again later.';
  }

  async function act(action) {
    if (checking || !state() || !visible()) return;
    if (action === 'cancel') { review = undefined; paint(); return; }
    if (action === 'reset') {
      reset();
      paint();
      await window.freighterApi?.disconnect?.();
      return;
    }
    checking = true;
    message = '';
    try {
      paint('Loading wallet tools...');
      const sdk = await library('/stellar-sdk.js', 'StellarSdk');
      const server = new sdk.rpc.Server(endpoint, { timeout: 15000 });
      const pending = record();
      if (pending) {
        review = undefined;
        return await track(sdk, server, pending, 1);
      }
      if (action === 'check') return await reload();
      const wallet = await library('/varial.js', 'freighterApi');
      if (action === 'connect') {
        paint('Waiting for Varial access...');
        source = await connect(sdk, wallet);
      } else if (action === 'prepare') {
        paint('Checking the latest balance and simulating on testnet...');
        await checkWallet(sdk, wallet, source);
        const intent = intentFor(sdk, await fresh(), source);
        if (JSON.stringify(intent) !== JSON.stringify(intentFor(sdk, state(), source))) {
          await reload();
          throw new Error('The balance changed. Review the latest details.');
        }
        review = await prepare(sdk, server, intent);
      } else if (action === 'sign' && review) {
        const plan = review;
        const storageKey = key();
        const submit = async () => {
          if (record()) throw new Error('A transaction is already being checked.');
          paint('Rechecking the details. Approve only the reviewed transaction in Varial.');
          const signed = await signReviewed(sdk, wallet, plan, fresh);
          if (!visible() || storageKey !== key() || record()) throw new Error('The wallet screen changed. Nothing was sent.');
          const saved = { hash: plan.hash, expires: plan.expires, kind: plan.intent.kind, receiver: plan.receiver, source };
          // Save the hash before the only broadcast attempt. Never persist the signed envelope.
          localStorage.setItem(storageKey, JSON.stringify(saved));
          review = undefined;
          progress = 'Submitting once to Stellar testnet...';
          render();
          try {
            const response = await server.sendTransaction(signed);
            if (response.hash === saved.hash && response.status === 'ERROR') {
              localStorage.removeItem(storageKey);
              render();
              throw new Error('Testnet rejected the transaction. Refresh and check the wallet before retrying.');
            }
          } catch (error) {
            if (!record()) throw error;
            // A transport failure does not establish whether the network accepted the transaction.
          }
          await track(sdk, server, saved, 6);
        };
        if (navigator.locks) await navigator.locks.request(storageKey, submit);
        else await submit();
      }
    } catch (error) {
      review = undefined;
      if (state() && record()) message = 'Confirmation is unavailable. Keep this hash and check again without resending.';
      else message = error instanceof Error && !error.message.includes('XDR') && error.message.length < 180
        ? error.message : 'Wallet request could not be completed. Check the network and refresh.';
    } finally {
      checking = false;
      paint();
    }
  }
  return { panel, act, reset, busy: () => checking || Boolean(review), unresolved: () => Boolean(record()) };
}
