# Matchline

Matchline is a multi-merchant invoicing app for **Stellar testnet**. Each account has its own client directory, invoices, receipt history and one settlement receiver per enabled asset. [CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) carries the invoice's 64-bit ID from its W-address into the transfer event. No memo or amount guessing.

| Command | Purpose | Data |
| --- | --- | --- |
| `npm start` | Merchant platform, client checkout, settlement setup | `merchants.sqlite`, starts empty |
| `npm run demo` | Original signed-out proof with invoices A, B and C | `matchline.sqlite` and recorded evidence |

The modes are separate. Stop one before starting the other on the default port. Do not use real funds or production keys. **The original demo receiver is permanently non-withdrawable.** The platform's separate owner-authorized receivers completed a [live testnet settlement check](#two-merchant-settlement-check). They are not audited for production use.

## Run the platform

Use Node 22.18+ (Node 24 LTS recommended) and npm. From the repository root:

```bash
npm ci --ignore-scripts
npm start
```

1. Open [Matchline](http://127.0.0.1:4175/), choose **Create a workspace**, and set a business name, username and unique password. This creates a local account, not a Stellar identity. There is no email verification or password recovery. The server stores salted scrypt verifiers and hashed, expiring session tokens.
2. Use **Business profile** to set public contact details, a logo, prefix, terms and default asset. **New invoice** accepts prices with up to seven decimals. Discounts apply before tax, rounding each adjustment half up to a stroop. Saving a draft takes a snapshot of the current business identity. Creating the next recurring draft is manual, never an automatic charge.
3. In **Settlement**, select the asset and review the permanent payout account. The owner, asset contract, workspace tag and contract code must match before issuance. A fresh installation has no linked receivers. Drafts need neither a blockchain connection nor a wallet.
4. Choose **Issue invoice** to lock the draft and get a private checkout link. Anyone with the link sees the invoice, public business information, client name, billing address, notes, terms, payment addresses and receipts, but not the client's private contact email or unrelated invoices. Share it only with the client.
5. The payer can use their own disposable Stellar CLI account or try the [experimental Varial flow](#browser-wallet-experimental). **Overview** shows collections, aging, client balances and CSV export separately by asset. It excludes drafts and caps applied payments at the amount due on each invoice. Calendar periods use UTC.
6. Open the bell for **Activity**. Review exceptions, payouts and payments, or copy a client reminder after checking the current balance. Read state is private to the workspace. Reviewing an alert never edits the ledger or clears a bill. No email is sent.

### Testnet assets

Both XLM and USDC have recorded end-to-end payments and payouts using Stellar CLI signing. **USDC remains experimental in the app.** Its [Circle testnet issuer](https://developers.circle.com/stablecoins/usdc-contract-addresses) is `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, and its testnet Stellar Asset Contract is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`. These are test tokens with no monetary value. Matchline does not convert currencies.

Use a separate receiver for each asset. The payout owner and payer need authorized USDC trustlines, and fees are still in test XLM. The trustline check is a snapshot, not a reservation of payout capacity. A receiver can only release its bound asset. A transfer of the other supported asset is flagged, never credited, and **may be permanently inaccessible**. Arbitrary other tokens are not monitored.

Upgrading from the XLM-only platform adds fields and tables on the first startup. Existing invoices, payments and receiver checkpoints stay XLM. Make a verified backup before moving any hosted database to the new release. See [the local acceptance checklist](PRIORITIES.md).

The process listens on loopback. Checkout URLs are local unless the app runs behind an HTTPS reverse proxy. The [one-host deployment guide](deploy/README.md) covers a single Node process, SQLite on a persistent disk, HTTPS, health checks and recovery. Hosted mode (`APP_ORIGIN` set or `NODE_ENV=production`) requires a bare HTTPS origin and an absolute path to an initialized database. Export [environment variables](.env.example) in the shell. The app does not provision storage or publish anything.

### Recorded USDC payments

On December 15, 2026, an independent payer used Stellar CLI signing to pay two of three equal 5 USDC invoices. Each W-address pointed to the [same USDC receiver](https://stellar.expert/explorer/testnet/contract/CASUMMAMPIL4BYZJ7HEGPCRGXXIEWLZINGTZOPSSTQJ4YD4XFBN4LUJX). The names are examples; the transactions are real testnet transfers without memos.

| Confirmed transaction | Acme due | Bloom due | Orbit due | Receiver balance |
| --- | ---: | ---: | ---: | ---: |
| [Bloom: 5 USDC](https://stellar.expert/explorer/testnet/tx/29a65fd6b7a601c40b752d3357864496279a30e5f893930e1c548a42864a86d9) | 5 | 0 | 5 | 5 |
| [Orbit: 3 USDC](https://stellar.expert/explorer/testnet/tx/d0136ff100b0a555444c12b33cbd29624a5d47de7a33cebe67ba7fb22688528d) | 5 | 0 | 2 | 8 |
| [Orbit: 2 USDC](https://stellar.expert/explorer/testnet/tx/ec67dbdb153eb61c0de8aa2cc9b8d0bf93d18c832b2e42e197bac2edd2825622) | 5 | 0 | 0 | 10 |
| [Merchant collected 10 USDC](https://stellar.expert/explorer/testnet/tx/3b00778f20349f9e6bbb65a71f95420b6d9e5192bb327b3ab28c8ad69ceb56cc) | 5 | 0 | 0 | 0 |

The fixed owner received all 10 test USDC in ledger `6265959`. After reopening SQLite, we replayed all four events on a **copy** with its checkpoint moved back. Matchline retained three receipts and one payout. Acme still owed 5 USDC.

`npm run verify:usdc` checks the [payments](evidence/usdc-payments.json) and [payout](evidence/usdc-payout.json) against read-only Stellar testnet RPC, including the constructor, transfer destinations, event IDs and `settle` return value. After history expires, `npm run verify:usdc -- --offline` checks the saved events and snapshots only. Neither command signs or submits transactions.

### Browser wallet (experimental)

Available in the platform (`npm start`), not the historical demo. **The CLI is still the only path verified end to end.** Browser simulations used live testnet RPC and public addresses from the settlement proof. Browser QA used an isolated wallet adapter for account selection and cancellation; no real extension signature or browser submission was tested. Earlier CLI transactions were checked read-only.

Use the [Varial extension](https://docs.varialwallet.com/extension-varial-sdk/installation) (formerly Freighter) with a funded, disposable, single-signature G-account on **Stellar testnet**. Never paste a secret into Matchline. The extension must support the transaction's Protocol 30 XDR. Use only one payment path per invoice.

1. **Merchant setup:** Open **Settlement → Connect Varial**, choose the asset and select **Review XLM setup** or **Review USDC setup**. Connecting never signs anything. The browser uses the pinned settlement WASM already installed on testnet; if it is no longer available after a reset or expiry, use the CLI setup under **Advanced details**. The signing account becomes the permanent owner. In **Review payment setup**, check the full payout account and maximum network fee, and expand **Signing details** for the owner, predicted receiver, code hash and transaction hash. Approving in Varial submits the deployment to Stellar testnet. Matchline verifies the deployed instance before linking it.
2. **Payer:** Open the issued checkout link and connect your own testnet account. Compare the remaining amount, W-address, invoice ID and fee. A simulation moves nothing. **Review in Varial** requests a signature; approving in the extension authorizes submission to Stellar testnet. Cancel if the wallet cannot display the destination correctly.
3. **Balance:** With a receiver linked, **Check balance** in **Settlement** performs a manual read-only testnet lookup of the payment account and shows a timestamped snapshot. It is not derived from receipts or payout totals, and a missing entry is not proof of a zero balance. **Review collection** always re-verifies what is available.
4. **Collection:** Reconnect the fixed owner in **Settlement** and select **Review collection**. **Estimated payout** is the balance at simulation time, including unmatched deposits. Collection moves the **entire balance at execution**, including payments that arrive after review. Invoice receipts stay unchanged.

The browser checks the network, account, reviewed transaction hash and signature before submitting directly to `https://soroban-testnet.stellar.org`. Neither signing keys nor signed transactions are sent to the Matchline server. The browser saves pending transaction metadata (including the hash, not the envelope) in local storage. If confirmation is interrupted, reopen the same page in the same browser profile and choose **Check transaction**. Do not clear site data, switch to the CLI or resend while the outcome is uncertain. Confirmation requires both the ledger result and a matching Matchline receipt, payout or receiver binding.

### Settlement setup (CLI)

Build locally with Stellar CLI 30.0.1, Rust 1.99.1 and `wasm32v1-none`:

```bash
cargo test --locked --workspace
stellar contract build --locked --package matchline-settlement
```

The optimized `matchline_settlement.wasm` SHA-256 is `4ee973cbaabc8f7df9ae5e9261cd2e730ebf5a1363fea2019c8b95b3ed27bba5`. Rebuild with the same toolchain and check this hash before deployment. Different code is rejected. Do not override the hash to accept an unknown receiver.

**Network writes need separate authorization.** Each merchant uses their own funded disposable `merchant` identity in `.local/testnet-platform` on their machine. Each payer uses a separately funded disposable `payer` identity in the same relative directory on their own machine. Never share these directories. For example, after approval, `stellar --config-dir "$PWD/.local/testnet-platform" keys generate merchant --network testnet --fund` creates and funds the merchant identity. Use `payer` instead for the payer. Run all CLI steps from the directory containing that `.local` folder.

- The merchant's **Settlement** page supplies the workspace-specific deployment command. Check the selected asset contract, owner and workspace ID first. The deployment requires the owner's authorization. Enter the returned C-address and the public G-address from `stellar --config-dir "$PWD/.local/testnet-platform" keys address merchant` to verify the binding. It cannot be changed later.
- Expand **Pay with Stellar CLI instead** at checkout for a `--send=no` simulation of the exact remaining balance. Only change it to `--send=yes` after explicit approval. If submission is uncertain, check the original transaction hash first.
- The merchant can simulate `settle` from **Settlement** and, with separate approval, collect the entire receiver balance to the fixed owner. This includes unmatched and excess deposits. Settlement is not a refund, and does not erase receipt history. No withdrawal from the old demo contract is possible.
- **Settlement → Payout history** lists finalized transfers of the selected asset from the verified receiver to its fixed owner, with event ID, ledger, time and transaction link. It is private to the merchant. It starts at the stored checkpoint, not deployment, and is not a balance statement. Updating an existing installation does not backfill earlier withdrawals.
- The server checks connected workspaces approximately every 25 seconds plus scan time. It checks ledger hashes and commits each merchant's transfers and checkpoint together. Keep the process running and back up the database. Expired RPC history, a reset or an unverifiable receiver pauses issuance rather than silently skipping ledgers. There is no automated recovery from a history gap or expired contract storage. This is not a production custody service.

Run `npm run check` for offline checks. Platform tests use isolated accounts and simulated ledger responses. `cargo test --locked --workspace` includes a local Soroban test that rejects collection by the wrong owner.

### Two-merchant settlement check

On December 15, 2026, two different testnet payers each sent 5 test XLM to a fresh W-address. The first merchant's other 5 XLM invoice never cleared. Each merchant collected from its own receiver, without changing the paid invoices. This used the platform's SQLite store and live reconciler with Stellar CLI signing, not a browser wallet. [Recorded ledger events and restart snapshots](evidence/settlement.json) are separate from the original A/B/C demo and never seed new workspaces.

| Receiver | Payment | Owner payout | Balance after first payout | Final balance |
| --- | --- | --- | ---: | ---: |
| [Merchant 1](https://stellar.expert/explorer/testnet/contract/CCVKVQO7A5GCU32UUAU27GR4LACVVFRZGMKDHVWOSVAZTQJZLV2DHX53) | [Ledger 6260414](https://stellar.expert/explorer/testnet/tx/b13782e64b34d04671044d09d51bee3ed3a54825f61f332b4fd58e8e1ec14817) | [Ledger 6260436](https://stellar.expert/explorer/testnet/tx/6db7cfc4a272ba06343e9f6f293b473e2649fd6fcbf3dd4968df09884488be74) | 0 XLM | 0 XLM |
| [Merchant 2](https://stellar.expert/explorer/testnet/contract/CBA4U6TV4GAIMVSQRG7P7724GCSZQVEKGV2IJAOPUAHGOEU5PA54KQDU) | [Ledger 6260427](https://stellar.expert/explorer/testnet/tx/510db195ee5b0ef25fa526f277fd7dadafa2745fe79f19a0169c5ee92e712952) | [Ledger 6260444](https://stellar.expert/explorer/testnet/tx/99fb0ce06208a4b7a142292702ddf101e23487115d2a61101cee617cd8fadf9e) | 5 XLM | 0 XLM |

`npm run verify:settlement` is read-only. While history is retained, it verifies the WASM upload, both constructors, payment and settlement calls, native transfer events in both directions, and ledger checkpoints through the restart at ledger 6260449. The balances above are historical, not current quotes. `npm run verify:settlement -- --offline` checks the saved event XDR, addresses, allocations and snapshots only; it cannot prove network finality or the deployed code.

### Repeat with new merchants

Use `node --test platform/ledger.test.ts` to exercise the flow offline. A live repeat is separate: obtain explicit approval before any funding, deployment, payment or settlement. Use a new, ignored SQLite file and separate disposable CLI configurations for each participant. Never reuse the original demo receiver.

1. Connect two independent workspaces to two new settlement contracts. Verify their distinct owners, workspace tags and the pinned WASM hash. Confirm both `settle` simulations return zero before payment.
2. Issue two 5 test XLM invoices for merchant one and one 5 test XLM invoice for merchant two. Pay only the second invoice of merchant one and the invoice of merchant two, once each, using different payer accounts. Stop on any ambiguous submission and look up the original transaction hash.
3. Refresh both workspaces. Check that only the intended invoices cleared, each transfer appears once, and each owner simulates exactly 50,000,000 stroops. Stop if either receiver contains anything else.
4. Settle merchant one only. Verify one payout to its owner and no payout for merchant two. Simulate each balance again: zero and 50,000,000 stroops respectively. Only then settle merchant two. Confirm both remaining balances are zero.
5. Restart on the same database. Check both payout transaction hashes and event IDs against testnet RPC, verify no duplicate receipts, and confirm the unpaid control invoice is still outstanding. Retain public ledger evidence, not passwords, cookies, checkout links or signed envelopes.

## Run the original demo

**[Judge walkthrough](SUBMISSION.md) · [MIT license](LICENSE).** No wallet, sign-in or payment is needed to inspect the recorded demo. After dependency installation, use `npm run demo` instead of `npm start`. The rest of this guide refers to the original single-merchant proof, not the platform.

> **Testnet only. Test XLM sent to the demo receiver cannot be withdrawn.** It only returns its own address. There is no admin, withdrawal or upgrade method.

Use `npm run verify:receipts` to compare both saved receipts with live testnet RPC while history is retained. If history expires, use `npm run verify:receipts -- --offline` to check the retained event data only; this cannot independently prove network finality.

- [Merchant workbench](http://127.0.0.1:4175/) — open A, B or C, inspect receipts, or create an invoice with a unique fictitious label and a positive amount (up to seven decimal places). Creation waits for a successful sync and uses its ledger as the payment boundary.
- [Signed-out demo](http://127.0.0.1:4176/demo) · [Receipts](http://127.0.0.1:4176/receipts) · [Landing page](http://127.0.0.1:4176/welcome). Open B's receipt, expand Technical details, and compare C's remaining amount. The demo lists only the example invoices.
- Copy a checkout link and open it in a separate browser profile on this computer. `/pay/:id` and `/receipt/:id` request just that invoice. Links include an opaque invoice ID, not a credential. Anyone with the link can see the label. Don't enter private data.

Both demo listeners are loopback-only. The demo merchant listener is unauthenticated and intended for a trusted local machine, not hosting. The second port offers no merchant writes. Override the base port with `PORT=4200 npm run demo`; the read-only listener uses the next port. The default database is `matchline.sqlite`, shared with the CLI. The demo checks roughly every 25 seconds while visible, indicates stale results and falls back to labeled historical evidence if a fresh demo database cannot sync. Archived receipts never create credits in SQLite.

### Supported payer

The browser checks the ledger but never signs or submits transactions. The Varial/Freighter availability check found no signer in the isolated Chrome session; browser payment was not verified. Only the Stellar CLI path used for B and C is supported. A fresh clone can inspect receipts but does not include the recorded payer's private identity. Other accounts can transfer funds to the contract but their transfers do not count toward these invoices.

For an independent testnet run, use the separately authorized fresh receiver and disposable `demo` identity procedure below. After seeding the pair, run `npm run demo -- .local/demo/run.sqlite .local/demo/pair.json` in a second terminal instead of starting the built-in demo. Custom pairs use the `demo` alias in `.local/demo`; the built-in run uses `matchline-m1` in `.local/testnet`. Never share either directory. **Copy simulation** prepares a `--send=no` command for the exact outstanding amount. Compare the payer, receiver, invoice ID and amount before any separately approved send. Use only one payment path; don't also pay from the repeat instructions. If submission is uncertain, look up the original hash before retrying. Cancel checking stops the browser request, not a submitted transaction.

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
- [Stellar Varial SDK 7.0.0](https://github.com/stellar/freighter), Apache-2.0 license. Both browser SDKs are served locally from the locked npm dependencies.
- [TypeScript compiler](https://github.com/microsoft/TypeScript), Apache-2.0 license.
- [`@types/node`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node), MIT license.
- [CAP-84: Muxed Contract Addresses](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md).
- [Afacad Flux](https://github.com/Dicotype/Afacad) by the Afacad Project Authors, SIL OFL 1.1, via Fontsource 5.3.1. License: `node_modules/@fontsource-variable/afacad-flux/LICENSE`.
- [IBM Plex Sans](https://github.com/IBM/plex) by IBM, SIL OFL 1.1, via Fontsource 5.3.1. License: `node_modules/@fontsource/ibm-plex-sans/LICENSE`.

Artwork is original SVG. Meter informed the visual direction; no application code or remote assets were copied. Isolated local QA tools Playwright Core 1.66.0 (Apache 2.0) and Prettier 3.10.3 (MIT) are not app dependencies.
