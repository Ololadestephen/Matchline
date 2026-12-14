# Matchline

Two invoices, one Stellar testnet receiver. Each asks for 5 test XLM. The native Stellar Asset Contract (SAC) credits the same C-address, but [CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) carries each W-address's u64 ID into the transfer event. There is no memo.

> **Testnet only. Test XLM sent here cannot be withdrawn.**
>
> The receiver only returns its own address. There is no admin, withdrawal or upgrade method. Real settlement would require a new, audited receiver with merchant authorization and a controlled destination.

## Recorded testnet proof

Historical capture, not a live balance. Only the Stellar CLI payer path is tested. No browser wallet, continuous syncing or replay database yet.

- **Receiver:** [`CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN`](https://stellar.expert/explorer/testnet/contract/CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN)
- **Proof/event time:** `2026-12-14T16:23:53Z`
- **Payment ledger:** `6248356`
- **Event ID:** `0026836484673892352-0000000000`
- **Payment transaction:** [`97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472`](https://stellar.expert/explorer/testnet/tx/97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472)
- **Invoice A:** `Awaiting`, received `0` stroops, outstanding `50000000` stroops
- **Invoice B:** `Paid`, received `50000000` stroops, outstanding `0` stroops
- **Decoded B `to_muxed_id`:** `1471141791463638174`
- **Saved public evidence:** [`evidence/invoices.json`](evidence/invoices.json), [`evidence/receipt.json`](evidence/receipt.json)
- **Deployment transaction:** [`6ecbe6e55c97d58dca2afec2049f94f1237640e07c37c83283b7c72a1e957948`](https://stellar.expert/explorer/testnet/tx/6ecbe6e55c97d58dca2afec2049f94f1237640e07c37c83283b7c72a1e957948)
- **Upload transaction:** [`bb3a74fb2b75deb98a1ddc558b9ce9305fb823b58af85536e9c93bfd7110eb2d`](https://stellar.expert/explorer/testnet/tx/bb3a74fb2b75deb98a1ddc558b9ce9305fb823b58af85536e9c93bfd7110eb2d)
- **Deployed WASM SHA-256:** `318d3b34c3d2897a1eec9b9f26151f4f2be85ae0c3ad6fe0e484fa13fee1d927`

## Read-only check

Use Node 22.12+ (tested 25.7.0) and npm. From the repo root:

> **Read-only commands:** these install locked npm dependencies, run offline tests, and make read-only testnet RPC queries. They do not sign, fund, deploy, or send a transaction.

```bash
npm ci --ignore-scripts
npm test
node verify.mjs evidence/invoices.json 97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472
```

The verifier checks the test network, `SUCCESS`, transaction hash and exact W destination in the envelope, then queries `getEvents` for native transfers to the receiver from the first ledger after seeding through the payment ledger inclusive. It requires exactly one event, matches the base recipient and allocates by `to_muxed_id`. It rejects ambiguity and windows over 10,000 ledgers.

RPC retention is limited (about seven days at capture); a reset or expiry can prevent live lookup. The saved receipt retains event XDR, not signed transactions. Tests use offline fixtures, not additional payments.

## Build

Rust 1.99.1 via rustup and Stellar CLI 30.0.1 were used. See the [official Stellar smart-contract setup guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup).

> **Local build commands:** these compile and test locally. They do not sign, fund, deploy, or send a transaction.

```bash
rustup target add wasm32v1-none
cargo test --locked
stellar contract build
```

## Repeat with fresh IDs

> **Warning — this section writes to testnet.** Only run with explicit approval for a new testnet deployment and payment. Use a fresh checkout, the same shell, and no existing credentials. The ignored directory contains a disposable key; never share it. Test XLM sent here cannot be withdrawn.

Use bash. This block creates isolated local state, generates and funds a disposable testnet key, deploys a fresh receiver, reads the latest ledger, and writes a fresh pair:

```bash
set -euo pipefail
umask 077
mkdir -p .local
mkdir .local/demo
cli() { stellar --no-cache --config-dir "$PWD/.local/demo" "$@"; }
cli keys generate demo --network testnet --fund
PAYER=$(cli keys address demo)
RECEIVER=$(cli contract deploy --network testnet --source demo --wasm target/wasm32v1-none/release/matchline_receiver.wasm --optimize=false)
LEDGER=$(curl -fsS https://soroban-testnet.stellar.org -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | node -pe 'JSON.parse(require("node:fs").readFileSync(0)).result.latestLedger')
node seed.mjs "$RECEIVER" "$PAYER" "$LEDGER" .local/demo/pair.json
B=$(node -p 'require("./.local/demo/pair.json").B.destination')
SAC=$(node -p 'require("./.local/demo/pair.json").assetContract')
transfer_b() { cli contract invoke --network testnet --source demo --id "$SAC" --send="$1" -- transfer --from "$PAYER" --to "$B" --amount 50000000; }
transfer_b no
```

> **Warning — inspect before paying.** Compare the receiver, amount (`50,000,000` stroops = 5 test XLM), and `to_muxed_id` with invoice B before proceeding. Test XLM sent here cannot be withdrawn. Run the next block once only.

```bash
transfer_b yes
```

> **Warning — do not resend.** Keep the signing hash even if submission times out. Check that hash; do not resend. Use the actual payment hash in place of the quoted placeholder.

```bash
node verify.mjs .local/demo/pair.json '<PAYMENT_HASH>' .local/demo/receipt.json
```

## Credits

- [Stellar Rust Soroban SDK 30.0.0](https://github.com/stellar/rs-soroban-sdk), Apache-2.0 license.
- [Stellar JS SDK 17.5.0](https://github.com/stellar/js-stellar-sdk), Apache-2.0 license.
- [CAP-84: Muxed Contract Addresses](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md).

No reused application code or assets.
