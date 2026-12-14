# Matchline

Two invoices, one Stellar testnet receiver. Each asks for 5 test XLM. The native Stellar Asset Contract (SAC) credits the same C-address, but [CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) carries each W-address's u64 ID into the transfer event. There is no memo.

**Review in one minute:** [Judge walkthrough](SUBMISSION.md) · [MIT license](LICENSE). No wallet, sign-in or payment is needed to inspect the recorded demo.

> **Testnet only. Test XLM sent here cannot be withdrawn.**
>
> The receiver only returns its own address. There is no admin, withdrawal or upgrade method. Real settlement would require a new, audited receiver with merchant authorization and a controlled destination.

## Run the workbench

Use Node 22.18+ (Node 24 LTS recommended) and npm. From the repository root:

```bash
npm ci --ignore-scripts
npm start
```

No environment file is required. [Optional port example](.env.example). Run `npm run check` for offline checks after installation. Use `npm run verify:receipts` to compare both saved receipts with live testnet RPC while history is retained. If history expires, use `npm run verify:receipts -- --offline` to check the retained event data only; this cannot independently prove network finality.

- [Merchant workbench](http://127.0.0.1:4175/) — open A, B or C, inspect receipts, or create an invoice with a unique fictitious label and a positive amount (up to seven decimal places). Creation waits for a successful sync and uses its ledger as the payment boundary.
- [Signed-out demo](http://127.0.0.1:4176/demo) · [Receipts](http://127.0.0.1:4176/receipts) · [Landing page](http://127.0.0.1:4176/welcome). Open B's receipt, expand Technical details, and compare C's remaining amount. The demo lists only the example invoices.
- Copy a checkout link and open it in a separate browser profile on this computer. `/pay/:id` and `/receipt/:id` request just that invoice. Links include an opaque invoice ID, not a credential. Anyone with the link can see the label. Don't enter private data.

Both listeners are loopback-only. The merchant listener is unauthenticated and intended for a trusted local machine, not hosting. The second port offers no merchant writes. Override the base port with `PORT=4200 npm start`; the read-only listener uses the next port. The default database is `matchline.sqlite`, shared with the CLI. The app checks roughly every 25 seconds while visible, indicates stale results and falls back to labeled historical evidence if a fresh demo database cannot sync. Archived receipts never create credits in SQLite.

### Supported payer

The browser checks the ledger but never signs or submits transactions. The Varial/Freighter availability check found no signer in the isolated Chrome session; browser payment was not verified. Only the Stellar CLI path used for B and C is supported. A fresh clone can inspect receipts but does not include the recorded payer's private identity. Other accounts can transfer funds to the contract but their transfers do not count toward these invoices.

For an independent testnet run, use the separately authorized fresh receiver and disposable `demo` identity procedure below. After seeding the pair, run `npm start -- .local/demo/run.sqlite .local/demo/pair.json` in a second terminal instead of starting the built-in demo. Custom pairs use the `demo` alias in `.local/demo`; the built-in run uses `matchline-m1` in `.local/testnet`. Never share either directory. **Copy simulation** prepares a `--send=no` command for the exact outstanding amount. Compare the payer, receiver, invoice ID and amount before any separately approved send. Use only one payment path; don't also pay from the repeat instructions. If submission is uncertain, look up the original hash before retrying. Cancel checking stops the browser request, not a submitted transaction.

## Recorded testnet proof

Historical capture, not a live balance. Only the Stellar CLI payer path is tested. The CLI syncs on demand. The web app also checks while a page is visible.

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

### Partial payment and replay

A third invoice used the same receiver and payer. The [payment to C](https://stellar.expert/explorer/testnet/tx/0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22) transferred 3 test XLM without a memo. RPC reported `SUCCESS` in ledger `6252161`. [C's receipt](evidence/receipt-c.json) records event `0026852827024388096-0000000000` and decoded `to_muxed_id` `2351692011567668841`.

| Invoice | Due (test XLM) | Received | Outstanding | After restart and replay |
| --- | ---: | ---: | ---: | --- |
| A | 5 | 0 | 5 | Awaiting |
| B | 5 | 5 | 0 | Paid |
| C | 5 | 3 | 2 | Partial |

## Read-only check

Use Node 22.18+ (Node 24 LTS recommended; tested 25.7.0) and npm. Reconciliation uses Node's built-in SQLite module and native TypeScript type stripping, with no native database package or transpile step. From the repo root:

> **Read-only commands:** these install locked npm dependencies, run offline tests, and make read-only testnet RPC queries. They do not sign, fund, deploy, or send a transaction.

```bash
npm ci --ignore-scripts
npm run typecheck
npm test
node verify.mjs evidence/invoices.json 97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472
```

The verifier checks the test network, `SUCCESS`, transaction hash and exact W destination in the envelope, then queries `getEvents` for native transfers to the receiver from the first ledger after seeding through the payment ledger inclusive. It requires exactly one event, matches the base recipient and allocates by `to_muxed_id`. It rejects ambiguity and windows over 10,000 ledgers.

RPC retention is limited (about seven days at capture); a reset or expiry can prevent live lookup. The saved receipt retains event XDR, not signed transactions. Tests use offline fixtures, not additional payments.

## Reconcile invoices

These commands run in separate processes. They never sign or submit transactions. Run the npm install step above first.

```bash
npm run reconcile -- sync
npm run reconcile -- status
npm run reconcile -- replay
npm run reconcile -- status
npm run reconcile -- sync
```

`sync` creates or updates an ignored `matchline.sqlite` using [A and B](evidence/invoices.json) and [C and its testnet anchor](evidence/invoice-c.json). It reads new ledgers with a two-ledger overlap. `status` reads a saved snapshot without contacting RPC or creating a database. `replay` queries from the original invoice boundary and re-applies events to the same database, not a cleared copy. Use `npm run --silent reconcile -- status` for JSON without npm's banner.

The [first capture](evidence/reconciliation.json) predates C's payment. The [two-payment capture](evidence/reconciliation-bc.json) records the five commands above in separate Node processes against the same database. Full replay found both events through ledger `6252168`, and the next incremental scan through `6252169` found no new transfers. Each event was counted once. The one-payment verifier above checks only B's original window; use `replay` to check both payments while RPC retains them.

Only the offline tests apply C's remaining 2 test XLM and then an overpayment. They use isolated databases. The live scanner never imports test fixtures or saved receipts as payments.

- Each scan pins a testnet ledger hash, pages through at most 10,000 ledgers per window and checks the checkpoint history. Protocol 30 cursor requests omit ledger bounds; the scanner enforces its cutoff locally.
- The native SAC must emit a transfer to the shared receiver from the supported payer after invoice creation. The XDR must contain a positive i128 amount and a known u64 `to_muxed_id`. Matching uses IDs, not amounts. `getTransaction` must confirm `SUCCESS` for the event hash and ledger; no legacy success flag is required.
- Events are keyed by network and event ID, not transaction hash. The raw event, allocation or rejection reason, invoice totals and checkpoint are committed together. Amounts are decimal stroop strings (10,000,000 per XLM). Totals determine Awaiting, Partial, Paid or Overpaid; review any excess separately.
- A failed scan exits nonzero. Check `state`, `checkpoint.error`, `retries`, `ledger` and `lastSuccess`. Missing confirmations, RPC failures or history gaps keep the last valid totals and checkpoint position. Retry `sync` when RPC recovers; `saved` is not a claim of current network state.
- A full replay can expire even if incremental sync still works. If the checkpoint itself is outside retention or the chain reset, keep the old DB and receipt as historical evidence. Do not move the checkpoint by hand. Use the separately authorized fresh testnet procedure below with fresh IDs and a new database. After its payment, reconcile that pair without importing the demo C:

```bash
npm run reconcile -- sync .local/demo/run.sqlite .local/demo/pair.json
npm run reconcile -- replay .local/demo/run.sqlite .local/demo/pair.json
```

To include an independently prepared C, pass its JSON file (same shape as [`evidence/invoice-c.json`](evidence/invoice-c.json)) after the pair file on both commands, starting with a fresh database. Reuse the same files on retries.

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
- [TypeScript compiler](https://github.com/microsoft/TypeScript), Apache-2.0 license.
- [`@types/node`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node), MIT license.
- [CAP-84: Muxed Contract Addresses](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md).
- [Afacad Flux](https://github.com/Dicotype/Afacad) by the Afacad Project Authors, SIL OFL 1.1, via Fontsource 5.3.1. License: `node_modules/@fontsource-variable/afacad-flux/LICENSE`.
- [IBM Plex Sans](https://github.com/IBM/plex) by IBM, SIL OFL 1.1, via Fontsource 5.3.1. License: `node_modules/@fontsource/ibm-plex-sans/LICENSE`.

Artwork is original SVG. Meter informed the visual direction; no application code or remote assets were copied. Isolated local QA tools Playwright Core 1.66.0 (Apache 2.0) and Prettier 3.10.3 (MIT) are not app dependencies.
