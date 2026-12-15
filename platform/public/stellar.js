// Browser-only transaction path. The server never sees a signed envelope.
export const endpoint = 'https://soroban-testnet.stellar.org';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const bytes = value => Uint8Array.from(value.match(/../g), part => parseInt(part, 16));

function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}

export async function checkWallet(sdk, wallet, expected) {
  const [account, network] = await Promise.all([wallet.getAddress(), wallet.getNetwork()]);
  requireMatch(!account.error && account.address === expected && sdk.StrKey.isValidEd25519PublicKey(expected),
    'The connected account changed. Reconnect and review again.');
  requireMatch(!network.error && network.network === 'TESTNET' && network.networkPassphrase === sdk.Networks.TESTNET,
    'Switch Varial to Stellar testnet before continuing.');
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

export function intentFor(sdk, state, source) {
  const { merchant, invoice, sac } = state;
  requireMatch(sdk.StrKey.isValidEd25519PublicKey(source), 'Use a funded testnet G-address.');
  requireMatch(sac === sdk.Asset.native().contractId(sdk.Networks.TESTNET), 'Unexpected asset contract.');
  if (!merchant.receiver) {
    requireMatch(!invoice && /^[a-f0-9]{32}$/.test(merchant.id) && /^[a-f0-9]{64}$/.test(state.settlementHash),
      'Invalid settlement setup.');
    return { kind: 'deploy', source, workspace: merchant.id, wasm: state.settlementHash, sac };
  }
  const { receiver, owner } = merchant;
  requireMatch(!merchant.stale && Date.parse(merchant.checked) > Date.now() - 90000,
    'The last ledger check is stale. Refresh before continuing.');
  requireMatch(sdk.StrKey.isValidContract(receiver) && sdk.StrKey.isValidEd25519PublicKey(owner),
    'Invalid receiver binding.');
  if (!invoice) {
    requireMatch(source === owner, 'Only the fixed payout account can collect. Switch accounts in Varial.');
    return { kind: 'settle', source, receiver, owner, sac };
  }
  const { id, destination, outstandingStroops: amount } = invoice;
  requireMatch(typeof id === 'string' && sdk.encodeMuxedContractAddress(receiver, id) === destination,
    'The invoice address does not match the receiver and invoice ID.');
  requireMatch(typeof amount === 'string' && /^[1-9]\d*$/.test(amount) && BigInt(amount) <= 9223372036854775807n,
    'No payable balance. Refresh the invoice.');
  return { kind: 'pay', source, receiver, owner, sac, id, destination, amount };
}

export function operation(sdk, intent) {
  const { Address, Contract, nativeToScVal } = sdk;
  const { source, sac } = intent;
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
        // Stable for this workspace and owner, including after a lost response.
        salt: sdk.hash(new TextEncoder().encode(`matchline:${intent.workspace}`)),
        constructorArgs: [new Address(source).toScVal(), new Address(sac).toScVal(),
          nativeToScVal(bytes(intent.workspace))],
      });
    default: throw new Error('Unknown wallet action.');
  }
}

export function inspectSimulation(sdk, intent, simulation) {
  const { result, events } = simulation;
  requireMatch(sdk.rpc.Api.isSimulationSuccess(simulation) && !simulation.restorePreamble && result,
    intent.kind === 'deploy' ? 'Cannot simulate deployment. Check the funded account and installed testnet WASM.'
      : 'Testnet simulation failed. Check the balance and contract availability.');
  requireMatch(result.auth.length > 0 && result.auth.every(a => a.credentials.type === 'sorobanCredentialsSourceAccount'),
    'This transaction needs unsupported authorization.');
  const returned = sdk.scValToNative(result.retval);
  if (intent.kind === 'deploy') {
    requireMatch(typeof returned === 'string' && sdk.StrKey.isValidContract(returned),
      'Testnet did not return a receiver address.');
    return { receiver: returned };
  }
  const pay = intent.kind === 'pay';
  const amount = pay ? BigInt(intent.amount) : returned;
  requireMatch(typeof amount === 'bigint' && amount > 0n, 'No test XLM is available to collect.');
  const transfers = events.filter(e => e.inSuccessfulContractCall && e.event.type.name === 'contract');
  const event = transfers[0]?.event;
  requireMatch(transfers.length === 1 && event.contractId && sdk.StrKey.encodeContract(event.contractId.value) === intent.sac,
    'Expected exactly one native asset transfer.');
  const { topics, data } = event.body.v0;
  const [kind, from, to, asset] = topics.map(v => sdk.scValToNative(v));
  requireMatch(topics.length === 4 && kind === 'transfer' && asset === 'native' &&
    from === (pay ? intent.source : intent.receiver) && to === (pay ? intent.receiver : intent.owner),
    'The simulated transfer does not match the expected accounts.');
  const value = sdk.scValToNative(data);
  requireMatch(pay ? value?.amount === amount && value.to_muxed_id === BigInt(intent.id) : value === amount,
    'The simulated amount or invoice ID changed.');
  return { amount: amount.toString(), receiver: intent.receiver };
}

export async function prepare(sdk, server, intent) {
  const network = await server.getNetwork();
  requireMatch(network.passphrase === sdk.Networks.TESTNET && network.protocolVersion >= 30,
    'Stellar testnet Protocol 30 or later is required.');
  let account;
  try { account = await server.getAccount(intent.source); }
  catch { throw new Error('Cannot load that account. Check testnet funding and try again.'); }
  const tx = new sdk.TransactionBuilder(account, { fee: sdk.BASE_FEE, networkPassphrase: sdk.Networks.TESTNET })
    .addOperation(operation(sdk, intent)).setTimeout(180).build();
  const simulation = await server.simulateTransaction(tx);
  const preview = inspectSimulation(sdk, intent, simulation);
  const prepared = sdk.rpc.assembleTransaction(tx, simulation).build();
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

export async function signReviewed(sdk, wallet, review, current) {
  const source = review.intent.source;
  const recheck = async () => {
    const state = await current();
    requireMatch(JSON.stringify(intentFor(sdk, state, source)) === JSON.stringify(review.intent),
      'The invoice or workspace changed. Review again. Nothing was submitted.');
    await checkWallet(sdk, wallet, source);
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
