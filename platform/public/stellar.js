// Browser-only transaction path. The server never sees a signed envelope.
import { assets } from './assets.js';

export const endpoint = 'https://soroban-testnet.stellar.org';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const bytes = value => Uint8Array.from(value.match(/../g), part => parseInt(part, 16));

function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}

export function stale(merchant) {
  return Boolean(merchant.stale) || !(Date.parse(merchant.checked) > Date.now() - 90000);
}

export async function checkWallet(sdk, wallet, expected) {
  const [account, network] = await Promise.all([wallet.getAddress(), wallet.getNetwork()]);
  requireMatch(!account.error && account.address === expected && sdk.StrKey.isValidEd25519PublicKey(expected),
    'The connected account changed. Reconnect and review again.');
  requireMatch(!network.error && network.network === 'TESTNET' && network.networkPassphrase === sdk.Networks.TESTNET,
    'Switch to Stellar testnet. In Varial settings, open Network, choose Test Net and reconnect.');
}

export async function connect(sdk, wallet) {
  const installed = await wallet.isConnected();
  requireMatch(installed.isConnected && !installed.error,
    'Varial was not detected. Enable the extension in this browser or use the Stellar CLI.');
  const access = await wallet.requestAccess();
  requireMatch(!access.error && access.address, 'Wallet access was not granted. Nothing was sent.');
  await checkWallet(sdk, wallet, access.address);
  return access.address;
}

function testAsset(sdk, { asset, sac }) {
  requireMatch(asset === 'XLM' || asset === 'USDC', 'Unsupported testnet asset.');
  const { contract, issuer, topic } = assets[asset];
  const token = asset === 'XLM' ? sdk.Asset.native() : new sdk.Asset(asset, issuer);
  requireMatch(sac === contract && contract === token.contractId(sdk.Networks.TESTNET) && topic === token.toString(),
    'Unexpected testnet asset contract or issuer.');
  return token;
}

// Read-only receiver snapshot. Absence of an entry is not a proven zero balance,
// and a present entry is not a guarantee of transferable amount or trustline status.
export async function receiverBalance(sdk, server, view) {
  const { merchant, sac, asset = 'XLM' } = view;
  requireMatch(!view.invoice && sdk.StrKey.isValidContract(merchant.receiver) &&
    (merchant.asset ?? 'XLM') === asset, 'Check the linked payment account and currency.');
  requireMatch(!stale(merchant) && Number.isSafeInteger(merchant.ledger) && merchant.ledger > 0,
    'Refresh payment tracking before checking the balance.');
  const token = testAsset(sdk, { asset, sac });
  const network = await server.getNetwork();
  requireMatch(network.passphrase === sdk.Networks.TESTNET && network.protocolVersion >= 30,
    'Stellar testnet Protocol 30 or later is required.');
  const { latestLedger, balanceEntry } = await server.getAssetBalance(merchant.receiver, token, sdk.Networks.TESTNET);
  requireMatch(Number.isSafeInteger(latestLedger) && latestLedger > 0 && latestLedger >= merchant.ledger,
    'The balance check is behind. Refresh and try again.');
  if (balanceEntry === undefined) return { amount: null, ledger: latestLedger };
  const { amount, authorized } = balanceEntry;
  requireMatch(authorized === true && typeof amount === 'string' && /^(0|[1-9]\d{0,38})$/.test(amount) &&
    BigInt(amount) < 2n ** 127n, 'Could not verify the account balance. Check again.');
  return { amount, ledger: latestLedger };
}

export function installment(text, outstanding) {
  requireMatch(/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(text), 'Enter an amount with up to seven decimal places.');
  const [whole, fraction = ''] = text.split('.');
  const amount = BigInt(whole + fraction.padEnd(7, '0'));
  requireMatch(amount > 0n && amount <= BigInt(outstanding), 'Enter a positive amount up to the outstanding balance.');
  return amount.toString();
}

/** @param {string} [selected] Amount in stroops, if the payer chose an installment. */
export function intentFor(sdk, state, source, selected) {
  const { merchant, invoice, sac, asset = 'XLM' } = state;
  requireMatch(sdk.StrKey.isValidEd25519PublicKey(source), 'Use a funded Stellar testnet account.');
  testAsset(sdk, { asset, sac });
  requireMatch((merchant.asset === undefined || merchant.asset === asset) &&
    (!invoice || (invoice.asset === undefined ? 'XLM' : invoice.asset) === asset),
    'The invoice or payout currency changed. Refresh before continuing.');
  if (!merchant.receiver) {
    requireMatch(!invoice && /^[a-f0-9]{32}$/.test(merchant.id) && /^[a-f0-9]{64}$/.test(state.settlementHash),
      'Invalid settlement setup.');
    return { kind: 'deploy', source, workspace: merchant.id, wasm: state.settlementHash, asset, sac };
  }
  const { receiver, owner } = merchant;
  requireMatch(!stale(merchant), 'The last ledger check is stale. Refresh before continuing.');
  requireMatch(sdk.StrKey.isValidContract(receiver) && sdk.StrKey.isValidEd25519PublicKey(owner),
    'Invalid receiver binding.');
  if (!invoice) {
    requireMatch(source === owner, 'Only the fixed payout account can collect. Switch accounts in Varial.');
    return { kind: 'settle', source, receiver, owner, asset, sac };
  }
  const { id, destination, outstandingStroops: amount } = invoice;
  requireMatch(typeof id === 'string' && sdk.encodeMuxedContractAddress(receiver, id) === destination,
    'The invoice address does not match the receiver and invoice ID.');
  requireMatch(typeof amount === 'string' && /^[1-9]\d*$/.test(amount) && BigInt(amount) <= 9223372036854775807n,
    'No payable balance. Refresh the invoice.');
  const payment = selected ?? amount;
  requireMatch(/^[1-9]\d*$/.test(payment) && BigInt(payment) <= BigInt(amount), 'The balance changed. Review the invoice again.');
  return { kind: 'pay', source, receiver, owner, asset, sac, id, destination, amount: payment, outstanding: amount };
}

export function operation(sdk, intent) {
  const { Address, Contract, nativeToScVal } = sdk;
  const { source, sac } = intent;
  testAsset(sdk, intent);
  switch (intent.kind) {
    case 'pay':
      return new Contract(sac).call('transfer', new Address(source).toScVal(),
        new Address(intent.destination).toScVal(), nativeToScVal(BigInt(intent.amount), { type: 'i128' }));
    case 'settle':
      return new Contract(intent.receiver).call('settle');
    case 'deploy':
      return sdk.Operation.createCustomContract({
        address: new Address(source),
        wasmHash: bytes(intent.wasm),
        // Preserve existing XLM addresses and make retries stable for each currency.
        salt: sdk.hash(new TextEncoder().encode(`matchline:${intent.workspace}${intent.asset === 'USDC' ? ':USDC' : ''}`)),
        constructorArgs: [new Address(source).toScVal(), new Address(sac).toScVal(),
          nativeToScVal(bytes(intent.workspace))],
      });
    default: throw new Error('Unknown wallet action.');
  }
}

export function inspectSimulation(sdk, intent, simulation) {
  const token = testAsset(sdk, intent);
  const { result, events } = simulation;
  requireMatch(sdk.rpc.Api.isSimulationSuccess(simulation) && !simulation.restorePreamble && result,
    intent.kind === 'deploy' ? 'Could not verify setup. Check testnet funding and try again.'
      : 'Testnet could not verify the transfer. Check the balance and try again.');
  requireMatch(result.auth.length > 0 && result.auth.every(a => a.credentials.type === 'sorobanCredentialsSourceAccount'),
    'This transaction needs unsupported authorization.');
  const returned = sdk.scValToNative(result.retval);
  const transfers = events.filter(e => e.inSuccessfulContractCall && e.event.type.name === 'contract');
  if (intent.kind === 'deploy') {
    requireMatch(!transfers.length && result.retval.type === 'scvAddress' && sdk.StrKey.isValidContract(returned),
      'Testnet did not return a receiver address.');
    return { receiver: returned };
  }
  const pay = intent.kind === 'pay';
  const amount = pay ? BigInt(intent.amount) : returned;
  requireMatch(typeof amount === 'bigint' && amount > 0n, `No test ${intent.asset} is available to collect.`);
  const event = transfers[0]?.event;
  requireMatch(transfers.length === 1 && event.contractId && sdk.StrKey.encodeContract(event.contractId.value) === intent.sac,
    `Expected exactly one test ${intent.asset} transfer.`);
  const { topics, data } = event.body.v0;
  const [kind, from, to, asset] = topics.map(v => sdk.scValToNative(v));
  requireMatch(topics.length === 4 && topics[0].type === 'scvSymbol' && kind === 'transfer' &&
    topics[3].type === 'scvString' && asset === token.toString() &&
    topics[1].type === 'scvAddress' && topics[2].type === 'scvAddress' &&
    from === (pay ? intent.source : intent.receiver) && to === (pay ? intent.receiver : intent.owner),
    'The simulated transfer does not match the expected accounts or currency.');
  const expected = pay ? sdk.nativeToScVal({ amount, to_muxed_id: BigInt(intent.id) },
    { type: { amount: ['symbol', 'i128'], to_muxed_id: ['symbol', 'u64'] } }) : result.retval;
  requireMatch((pay ? result.retval.type === 'scvVoid' : result.retval.type === 'scvI128') && data.equals(expected),
    'The simulated amount or invoice ID changed.');
  return { amount: amount.toString(), receiver: intent.receiver };
}

// getAssetBalance omits limits and open offer liabilities. Read the account
// and both trustlines together, including the owner who must later collect.
async function usdcFunds(sdk, server, intent) {
  const { source, owner = source, kind } = intent;
  const { xdr, Keypair } = sdk;
  const accountId = address => Keypair.fromPublicKey(address).xdrPublicKey();
  const asset = testAsset(sdk, intent).toTrustLineXdrObject();
  const accounts = [...new Set([source, owner])];
  const keys = accounts.map(address => xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({ accountId: accountId(address), asset })));
  const [{ entries }, { headerXdr }] = await Promise.all([
    server.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: accountId(source) })), ...keys),
    server.getLatestLedger(),
  ]);
  const entry = entries.find(({ val }) => val.type === 'account' && val.value.accountId.equals(accountId(source)))?.val.value;
  requireMatch(entry, 'Fund your account with test XLM before continuing.');
  const v1 = entry.ext.v1;
  const v2 = v1?.ext.v2;
  const reserves = 2 + entry.numSubEntries + (v2?.numSponsoring ?? 0) - (v2?.numSponsored ?? 0);
  const available = entry.balance - BigInt(reserves) * BigInt(headerXdr.baseReserve) - (v1?.liabilities.selling ?? 0n);
  function line(address, label) {
    const found = entries.find(({ val }) => val.type === 'trustline' &&
      val.value.accountId.equals(accountId(address)) && val.value.asset.equals(asset))?.val.value;
    requireMatch(found && (found.flags & xdr.TrustLineFlags.authorizedFlag.value),
      `${label} needs an authorized trustline for this testnet USDC issuer.`);
    return found;
  }
  const payment = kind === 'pay' ? BigInt(intent.amount) : 0n;
  if (kind === 'pay') {
    const payer = line(source, 'Your account');
    requireMatch(payer.balance - (payer.ext.v1?.liabilities.selling ?? 0n) >= payment,
      'Not enough available test USDC to pay this invoice.');
  }
  const payout = line(owner, 'The payout account');
  const room = payout.limit - payout.balance - (payout.ext.v1?.liabilities.buying ?? 0n) + (source === owner ? payment : 0n);
  requireMatch(room >= (payment || 1n), 'The payout account needs a higher test USDC trustline limit.');
  return { account: new sdk.Account(source, entry.seqNum.toString()), available, room };
}

// getAccount masks RPC errors as missing accounts. Only an empty ledger
// response means the payer needs Testnet funding.
async function nativeAccount(sdk, server, source) {
  const accountId = sdk.Keypair.fromPublicKey(source).xdrPublicKey();
  const key = sdk.xdr.LedgerKey.account(new sdk.xdr.LedgerKeyAccount({ accountId }));
  const { entries } = await server.getLedgerEntries(key).catch(() => {
    throw new Error('Could not reach Stellar testnet. Try again.');
  });
  requireMatch(entries.length, 'Activate this Testnet account with free test XLM from Friendbot, then try again.');
  const account = entries[0].val;
  requireMatch(account.type === 'account' && account.value.accountId.equals(accountId),
    'Could not verify the Testnet account. Reconnect and try again.');
  return new sdk.Account(source, account.value.seqNum.toString());
}

export async function prepare(sdk, server, intent) {
  const network = await server.getNetwork();
  requireMatch(network.passphrase === sdk.Networks.TESTNET && network.protocolVersion >= 30,
    'Stellar testnet Protocol 30 or later is required.');
  const funds = intent.asset === 'USDC' ? await usdcFunds(sdk, server, intent) : null;
  const account = funds?.account ?? await nativeAccount(sdk, server, intent.source);
  const tx = new sdk.TransactionBuilder(account, { fee: sdk.BASE_FEE, networkPassphrase: sdk.Networks.TESTNET })
    .addOperation(operation(sdk, intent)).setTimeout(180).build();
  const simulation = await server.simulateTransaction(tx);
  const preview = inspectSimulation(sdk, intent, simulation);
  const prepared = sdk.rpc.assembleTransaction(tx, simulation).build();
  if (funds) {
    requireMatch(funds.available >= BigInt(prepared.fee), 'Add test XLM to cover the network fee.');
    requireMatch(intent.kind !== 'settle' || funds.room >= BigInt(preview.amount),
      'The payout account needs a higher test USDC trustline limit.');
  }
  return {
    intent, ...preview, fee: prepared.fee, expires: Number(prepared.timeBounds.maxTime),
    hash: hex(prepared.hash()), xdr: prepared.toXDR(),
  };
}

export function verifyEnvelope(sdk, review, response) {
  const { signedTxXdr, signerAddress, error } = response;
  requireMatch(!error && signedTxXdr, 'Signing was cancelled or unavailable. Nothing was submitted.');
  requireMatch(signerAddress === review.intent.source, 'Unexpected signer. Nothing was submitted.');
  const signed = sdk.TransactionBuilder.fromXDR(signedTxXdr, sdk.Networks.TESTNET);
  requireMatch(signed.source === signerAddress && hex(signed.hash()) === review.hash,
    'The wallet changed the transaction. Nothing was submitted.');
  requireMatch(signed.signatures.length === 1 &&
    sdk.Keypair.fromPublicKey(signerAddress).verify(signed.hash(), signed.signatures[0].signature.value),
    'Expected a single valid account signature. Nothing was submitted.');
  return signed;
}

export async function signReviewed(sdk, wallet, review, current, ensureCurrent = () => {}) {
  const source = review.intent.source;
  const recheck = async () => {
    const state = await current();
    requireMatch(JSON.stringify(intentFor(sdk, state, source, review.intent.amount)) === JSON.stringify(review.intent),
      'The invoice or workspace changed. Review again. Nothing was submitted.');
    await checkWallet(sdk, wallet, source);
    ensureCurrent();
    requireMatch(review.expires > Date.now() / 1000 + 5, 'Review expired. Prepare a new transaction.');
  };
  await recheck();
  const response = await wallet.signTransaction(review.xdr, { address: source, networkPassphrase: sdk.Networks.TESTNET });
  const signed = verifyEnvelope(sdk, review, response);
  await recheck();
  return signed;
}

export async function confirmation(sdk, server, record) {
  const tx = await server.getTransaction(record.hash);
  if (tx.status === 'NOT_FOUND') {
    if (Number(tx.latestLedgerCloseTime) > record.expires && Number(tx.oldestLedgerCloseTime) < record.expires - 180)
      return 'expired';
    return 'pending';
  }
  requireMatch(tx.txHash === record.hash, 'RPC returned a different transaction hash.');
  if (tx.status === 'FAILED') return 'failed';
  requireMatch(tx.status === 'SUCCESS', 'Confirmation is not available yet.');
  if (record.kind === 'deploy') {
    requireMatch(tx.returnValue && sdk.scValToNative(tx.returnValue) === record.receiver,
      'The deployment result does not match the reviewed address.');
  }
  return 'confirmed';
}
