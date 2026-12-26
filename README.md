# Matchline

**Know what's paid. Account for every payment.**

Two clients owe you 5 XLM each. Four payments arrive from two wallets. Before you send a reminder, can you tell who still owes you?

Matchline helps freelancers and small agencies reconcile Stellar payments with invoices. Give each client a private checkout link. When someone pays in installments or switches wallets, Matchline updates the right invoice and keeps a receipt for every payment. An unknown invoice ID goes to review.

[Try the demo without an account](https://matchline.heclab.xyz/demo) · [60-second walkthrough](#60-second-walkthrough) · [Run locally](#run-the-platform) · [Deployment](#deployment) · [Submission](#submission) · [MIT license](LICENSE)

> **Stellar testnet only.** No real funds, no production custody, and no secret keys in the UI or server. The platform's fixed-owner settlement receivers are testnet-tested, not audited for production. The separate historical demo receiver (`npm run demo`) is permanently non-withdrawable.

## 60-second walkthrough

**Both clients paid in full. One extra XLM still needs review.** Here’s how to check that answer using four recorded Stellar Testnet transfers.

1. **0–15 s** · Open the [read-only demo](https://matchline.heclab.xyz/demo) without a wallet or account. Select XLM. The recorded December 26 Testnet window shows **11 XLM received = 10 XLM allocated + 1 XLM requiring review**, with **0 XLM unexplained** and **0 XLM outstanding**.
2. **15–30 s** · Choose **Replay payments**. Pause or select a numbered step to inspect the balances. [Invoice B](https://matchline.heclab.xyz/demo/pay/demo-xlm-b) received 3 then 2 from separate CLI payers. [Invoice A](https://matchline.heclab.xyz/demo/pay/demo-xlm-a) stayed unpaid until its own 5 arrived.
3. **30–45 s** · Select **Check** to reprocess the same four events without changing the totals. Select step **4**, then **View receipt** to open the [unmatched transfer](https://matchline.heclab.xyz/demo#receipts/0027701280633917440-0000000000). Compare its event ID with the table and open Stellar Expert. No automatic refund or manual allocation occurred.
4. **45–60 s** · Return to Overview and download **Receipt CSV** for the four events and **Invoice CSV** for the two balances. Switch to USDC to inspect an earlier independent capture. Client names are illustrative.

| Transfer | Testnet ledger and explorer | RPC event ID | A / B outstanding (XLM) |
| --- | --- | --- | --- |
| B +3 | [6449692](https://stellar.expert/explorer/testnet/tx/21d632dbeee2f8b75eb9048e4aa06ca715bbfa70534cb138379140e52cf234fe) | `0027701216209330176-0000000000` | 5 / 2 |
| B +2 | [6449697](https://stellar.expert/explorer/testnet/tx/bcd9c5d4d10817231543bb909f34efdca35612f7e094c4059588f472afea6a88) | `0027701237684199424-0000000000` | 5 / 0 |
| A +5 | [6449702](https://stellar.expert/explorer/testnet/tx/593f04d0f75ce51158153dd556d4446407f4cbcaf0c7a72d473303dd29277337) | `0027701259159068672-0000000000` | 0 / 0 |
| Review +1 | [6449707](https://stellar.expert/explorer/testnet/tx/5ec1a8d8d31e1a684bd488f62031ed5158d9a4bf8f1b55e2a94e0ff2b57f1f1a) | `0027701280633917440-0000000000` | 0 / 0 |

[Raw events, confirmations, journal rows and five checkpoints](evidence/reconciliation-release.json) cover ledgers 6449684–6449707. The original receiver is `CCVKVQO7A5GCU32UUAU27GR4LACVVFRZGMKDHVWOSVAZTQJZLV2DHX53`, bound to `GCSRNBCXIROHTEUKYTYPPDYB2J2BE2DGXGDR5ZRU5BCMIIQHCNWSBK4K`. The native SAC is `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`. A W-address transfer credits the base contract without invoking it. Only the fixed owner can authorize collection. Matchline has no spending authority. Collection moves the entire bound-asset balance, including unassigned funds. This window had no payout. The equation covers gross deposits in the capture, not a spendable wallet balance.

## Why Stellar

Each invoice gets a distinct [CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) W-address. It combines the merchant’s shared receiver for that asset with a 64-bit invoice ID. Clients can pay without typing a memo. Two invoices for exactly the same amount remain distinguishable even when one client uses several wallets.

The Stellar Asset Contract records that ID in the transfer event’s `to_muxed_id` field. Matchline checks the confirmed transaction, asset, receiver, invoice ID and ledger boundary before applying the credited amount. It stores each event in a journal so the same transfer can be replayed without counting it twice.

## Demo video guide

| Time | What to look for |
| --- | --- |
| 0:00 | Two equal invoices and four payments from two wallets |
| 0:39 | A private checkout link and a different Stellar address for each invoice |
| 0:55 | Pine & Co. pays in two installments. Harbor Studio pays in full. The extra payment stays separate. |
| 1:25 | Separate [Varial wallet tests](#live-varial-checkout-evidence) show partial XLM checkout, USDC receipts and merchant collection. |
| 1:47 | The invoice ID connects a transfer to the journal. Each payment counts once. |
| 2:04 | Inspect the exception and export the receipts. |

The video combines motion graphics, app screenshots and real Testnet recordings. The four-payment replay uses Stellar CLI transfers. The Varial examples use separate local invoices and are excluded from the 11 XLM total.

## Fresh-clone release check

From a clean clone of the candidate commit, use Node 24+, npm, Chrome, Rust and the Stellar CLI listed below. For a local candidate use `git clone --no-local --single-branch --branch main . /tmp/matchline-review` into an unused path and change into it. Set `CHROME_PATH` to the Chrome executable outside the default macOS location.

```bash
git rev-parse HEAD
npm ci --ignore-scripts
npm run release
cargo fmt --all -- --check
cargo test --workspace --locked
stellar contract build --locked --package matchline-settlement
shasum -a 256 target/wasm32v1-none/release/matchline_settlement.wasm
npm run verify:live
```

Compare the WASM hash below. No deployment or wallet signature is needed. The mandatory `npm run verify:integrity` tests run inside `npm run check` and `npm run release`. They rebuild a disposable projection from raw confirmed events and initial routes, compare every checkpoint and journal assignment, and replay duplicates in reverse order. A changed balance or unexplained stroop fails the gate. The browser checks include an offline issuance fixture and the recorded demo. The three older proof checks run offline. The separate live check reads Testnet RPC and fails if history has expired or changed. Never label an offline result as live confirmation.

## What's included

- **Multi-merchant workspaces:** Local accounts (salted scrypt + hashed expiring sessions), isolated SQLite data, business branding/logo/prefix snapshots, and client profiles with private emails and opt-in saved billing addresses.
- **Invoices & client-safe PDFs:** Draft without a wallet in native **test XLM** or experimental **Circle test USDC** (`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`), with exact 7-decimal stroop arithmetic, discounts/tax, private `/pay/<token>` checkout links, and browser-generated PDFs.
- **Guided Settlement:** 5-step flow to connect Varial, deploy/link one permanent fixed-owner Soroban receiver per asset (`settlement/`), check read-only receiver balances, and collect payouts without altering invoice receipts.
- **Verifiable receipts & proof:** Paid, partial, overpaid, awaiting, pending, and stale states on checkout and `#receipts`, with plain-language attribution (*who paid, what cleared, against which invoice ID*) plus copyable CAP-84 proof (W-address, decoded `to_muxed_id`, receiver, asset contract, tx hash, event ID, Stellar Expert link).
- **Overview & Activity:** Per-asset collections, balance aging, collection rate, CSV exports, wrong-asset/unmatched deposit alerts, and copy-only client reminders.

## Run the platform

Requires **Node 22.18+** (Node 24 LTS recommended) and npm. Uses Node's built-in `node:sqlite` and native TypeScript type stripping — no build step.

```bash
npm ci --ignore-scripts
npm start
```

Open `http://127.0.0.1:4175/demo` to explore the full read-only workspace immediately (no account needed, built from real recorded Stellar testnet proofs), or open `http://127.0.0.1:4175/` to create your own workspace.

| Command | Purpose |
| --- | --- |
| `npm start` | Multi-merchant platform (`merchants.sqlite`, starts empty; `/demo` needs no account) |
| `npm run check` | TypeScript check, JS syntax checks, and automated tests including independent reconstruction |
| `npm run demo` | Original Dec 14 signed-out A/B/C replay (`matchline.sqlite`, ports 4175/4176) |
| `npm run verify:settlement -- --offline` | Verify recorded two-merchant XLM settlement evidence |
| `npm run verify:usdc -- --offline` | Verify recorded USDC payment, partial, replay & payout evidence |
| `npm run verify:receipts -- --offline` | Verify original Dec 14 A/B/C XLM proof evidence |

Stop `npm start` before running `npm run demo` on the default port. For production-style single-host HTTPS setup with systemd, SQLite backups and Caddy, see [Deployment](#deployment) and [.env.example](.env.example).

## Settlement & payments

Each enabled asset uses its own permanent Soroban receiver contract (`settlement/src/lib.rs`) pinned to one `(owner, asset, workspace)` binding and verified by WASM SHA-256:

```text
4ee973cbaabc8f7df9ae5e9261cd2e730ebf5a1363fea2019c8b95b3ed27bba5
```

- **Browser wallet — Varial (experimental):** Available on `npm start` for setup, checkout payment, and owner collection using the [Varial extension](https://docs.varialwallet.com/extension-varial-sdk/installation) (formerly Freighter). All signing happens client-side; Matchline never sees keys or signed envelopes. Pending transaction hashes are stored locally for recovery without double-sending. Receiver setup, installment checkout and owner collection were verified for both XLM and USDC in Brave on Stellar Testnet on December 26, 2026.
- **Stellar CLI (verified path):** Recorded transfers used disposable local Stellar CLI identities. Both **Settlement → Advanced details** and checkout's **Pay with Stellar CLI instead** provide `--send=no` simulation commands to verify amounts and W-addresses before sending.
- **Testnet USDC notes:** Payer and payout owner both need authorized trustlines to Circle's testnet issuer (`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) plus test XLM for fees. A receiver can only release its bound asset; wrong-asset deposits are flagged under unmatched transfers, never credited, and may not be withdrawable.

### Live Varial checkout evidence

A separate local Testnet checkout used invoice ID `13055233692220594415` and one Friendbot-funded Varial account. These two payments are separate from the 11 XLM CLI demo above.

| Varial payment | Testnet ledger and explorer | RPC event ID | Checkout after confirmation |
| --- | --- | --- | --- |
| 3 XLM | [6450933](https://stellar.expert/explorer/testnet/tx/e09f44f8b40c547a5abdd93bccc1d33b6e34abbe6b3b55ab4bd0f35ecb5d6a8b) | `0027706546263793664-0000000000` | Partial, 2 XLM due |
| 2 XLM | [6450945](https://stellar.expert/explorer/testnet/tx/158d14f33f6a4412f92dea6def7f309b18178b4ee377265e0ce46efc099e6415) | `0027706597803343872-0000000000` | Paid, 0 XLM due |

The second review defaulted to the 2 XLM remainder. Both receipts survived reload. Rebuilding from the journal with duplicate events in reverse order produced the same 5 XLM allocated, with zero outstanding, requiring review or unexplained.

#### XLM setup, checkout and collection

In a second run, the same Varial Testnet account signed the [XLM receiver deployment at ledger 6451454](https://stellar.expert/explorer/testnet/tx/1c2e6d787c65c0929a9858c6f9fc38a019ea08a1ed40b30d6ed27cb817f407d6), paid invoice `5457678399314586784` in two installments and collected the balance as the fixed owner. The receiver was `CCTFQGK2JRDL6KZZURKNR5BZ3JFJD3PMLGXK7CPJW7RVIWMXI2VPTUT6`.

| Action | Testnet ledger and explorer | RPC event ID | Invoice due | Receiver balance |
| --- | --- | --- | --- | --- |
| Pay 3 XLM | [6451490](https://stellar.expert/explorer/testnet/tx/da4cdb15eab3cd7973ab216b6efe5e8760bfe2729e74f2c81d5174b936f7228f) | `0027708938560585728-0000000000` | 2 XLM | 3 XLM |
| Pay 2 XLM | [6451506](https://stellar.expert/explorer/testnet/tx/39769e35a748fd7f761e29c6291863bc3d52403da483beac5bf9b37cea6a4b80) | `0027709007280046080-0000000000` | 0 XLM | 5 XLM |
| Collect 5 XLM | [6451530](https://stellar.expert/explorer/testnet/tx/445a875e63aaa00f6c620dee30194485d862a7079b953d429362bf768b1ed88c) | `0027709110359236608-0000000000` | 0 XLM | 0 XLM |

Rebuilding the journal with duplicated events in reverse order preserved both receipts and the paid balance. The wallet’s net decrease matched the four transaction fees exactly, totaling 145,499 stroops (0.0145499 test XLM).

#### USDC checkout and collection

One Varial Testnet account acted as both payer and fixed payout owner in an isolated local workspace. The CLI supplied 5 test USDC for funding only. Varial signed the [receiver deployment](https://stellar.expert/explorer/testnet/tx/bdcccd9566413d07d73dfd0cc6e8ac740bf4aeceba2253bb47b139b8a00cb321), both payments to invoice `16100487693927209923` and the payout.

| Action | Testnet ledger and explorer | RPC event ID | Invoice due | Receiver balance |
| --- | --- | --- | --- | --- |
| Pay 3 USDC | [6451256](https://stellar.expert/explorer/testnet/tx/6eb889963783ae3f26ced47c7b9169a86e0f843747ad9227b624be8cb0622936) | `0027707933538230272-0000000000` | 2 USDC | 3 USDC |
| Pay 2 USDC | [6451270](https://stellar.expert/explorer/testnet/tx/a213f84ef5e48682329c75e602522a347adc66612818dd382d5a8d65b7b25318) | `0027707993667743744-0000000000` | 0 USDC | 5 USDC |
| Collect 5 USDC | [6451294](https://stellar.expert/explorer/testnet/tx/206920d3183963fa1540b42bd5c5910445968732360c136aed69d096b83af8e7) | `0027708096746934272-0000000000` | 0 USDC | 0 USDC |

After collection, the owner held 5 test USDC and the receiver held zero. Replaying the journal in reverse order with duplicate events preserved the two receipts, 5 USDC allocated and zero outstanding.

### Build the Soroban contracts

Requires Rust 1.99.1 (`wasm32v1-none`) and Stellar CLI 30.0.1 ([Stellar setup guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup)):

```bash
rustup target add wasm32v1-none
cargo test --locked --workspace
stellar contract build --locked --package matchline-settlement
```

## Recorded testnet proof

All recorded transactions below are real Stellar testnet transfers signed via Stellar CLI (no memos). Because Stellar testnet RPC retains roughly seven days of history, live `verify:*` commands do **not** auto-fallback when history expires — pass `-- --offline` to inspect retained event XDR and snapshots (offline checks do not independently prove live network finality).

### Two-merchant XLM settlement ([`evidence/settlement.json`](evidence/settlement.json))

Two independent payers sent 5 test XLM each; Merchant 1's equal-amount control invoice stayed unpaid. Each merchant collected only its own receiver balance without reopening paid invoices, including after restart.

| Receiver | Payment | Owner payout | Final balance |
| --- | --- | --- | ---: |
| [Merchant 1](https://stellar.expert/explorer/testnet/contract/CCVKVQO7A5GCU32UUAU27GR4LACVVFRZGMKDHVWOSVAZTQJZLV2DHX53) | [Ledger 6260414](https://stellar.expert/explorer/testnet/tx/b13782e64b34d04671044d09d51bee3ed3a54825f61f332b4fd58e8e1ec14817) | [Ledger 6260436](https://stellar.expert/explorer/testnet/tx/6db7cfc4a272ba06343e9f6f293b473e2649fd6fcbf3dd4968df09884488be74) | 0 XLM |
| [Merchant 2](https://stellar.expert/explorer/testnet/contract/CBA4U6TV4GAIMVSQRG7P7724GCSZQVEKGV2IJAOPUAHGOEU5PA54KQDU) | [Ledger 6260427](https://stellar.expert/explorer/testnet/tx/510db195ee5b0ef25fa526f277fd7dadafa2745fe79f19a0169c5ee92e712952) | [Ledger 6260444](https://stellar.expert/explorer/testnet/tx/99fb0ce06208a4b7a142292702ddf101e23487115d2a61101cee617cd8fadf9e) | 0 XLM |

### Multi-invoice USDC matching, partial payments & payout ([`evidence/usdc-payments.json`](evidence/usdc-payments.json), [`evidence/usdc-payout.json`](evidence/usdc-payout.json))

Three equal 5 test USDC invoices shared receiver [`CASUMMAMPIL4BYZJ7HEGPCRGXXIEWLZINGTZOPSSTQJ4YD4XFBN4LUJX`](https://stellar.expert/explorer/testnet/contract/CASUMMAMPIL4BYZJ7HEGPCRGXXIEWLZINGTZOPSSTQJ4YD4XFBN4LUJX). After restart and replay, Matchline retained exactly three receipts and one payout while Acme still owed 5 USDC.

| Confirmed transaction | Acme due | Bloom due | Orbit due | Receiver balance |
| --- | ---: | ---: | ---: | ---: |
| [Bloom: 5 USDC](https://stellar.expert/explorer/testnet/tx/29a65fd6b7a601c40b752d3357864496279a30e5f893930e1c548a42864a86d9) (ledger 6265875) | 5 | 0 | 5 | 5 |
| [Orbit: 3 USDC](https://stellar.expert/explorer/testnet/tx/d0136ff100b0a555444c12b33cbd29624a5d47de7a33cebe67ba7fb22688528d) (ledger 6265884) | 5 | 0 | 2 | 8 |
| [Orbit: 2 USDC](https://stellar.expert/explorer/testnet/tx/ec67dbdb153eb61c0de8aa2cc9b8d0bf93d18c832b2e42e197bac2edd2825622) (ledger 6265889) | 5 | 0 | 0 | 10 |
| [Owner collected 10 USDC](https://stellar.expert/explorer/testnet/tx/3b00778f20349f9e6bbb65a71f95420b6d9e5192bb327b3ab28c8ad69ceb56cc) (ledger 6265959) | 5 | 0 | 0 | 0 |

### Original single-merchant XLM proof (`npm run demo`)

Historical capture on non-withdrawable receiver [`CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN`](https://stellar.expert/explorer/testnet/contract/CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN): equal 5 XLM invoices A (unpaid) and B ([5 XLM paid](https://stellar.expert/explorer/testnet/tx/97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472), ledger 6248356), plus partial invoice C ([3 of 5 XLM](https://stellar.expert/explorer/testnet/tx/0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22), ledger 6252161). Evidence: [`evidence/receipt.json`](evidence/receipt.json), [`evidence/receipt-c.json`](evidence/receipt-c.json), [`evidence/reconciliation-bc.json`](evidence/reconciliation-bc.json).

### Repeat with new merchants

> **Writes to testnet:** Only run with explicit approval using disposable funded testnet keys in an ignored directory (e.g. `.local/testnet-platform`) and a fresh SQLite database.

1. Start `npm start`, create two workspaces, and deploy/link one settlement contract per workspace (via **Settlement → Advanced details** CLI commands or Varial) using distinct payout owners.
2. Issue two equal-amount invoices in Workspace 1 and one in Workspace 2.
3. Pay only the second invoice of Workspace 1 and the invoice of Workspace 2 using separate payer accounts (simulate with `--send=no` before sending).
4. Refresh both workspaces and verify only the addressed invoices cleared, then run `settle` on Workspace 1 first (confirming Workspace 2's receiver balance is untouched) and Workspace 2 second.
5. Restart against the same SQLite file to verify idempotent totals, payout history, and the still-unpaid control invoice.

## Reconciliation invariants

- **Protocol 30 / RPC v30 safe:** Never relies on removed legacy event flags; verifies every matching transfer's transaction hash via `getTransaction` (`SUCCESS`) and checks ledger hash anchors.
- **Deterministic attribution:** Matches strictly on network, emitting SAC contract, base receiver C-address, invoice creation boundary, lossless positive stroop `BigInt`, and exact u64 `to_muxed_id` — never by amount alone.
- **Atomic & fail-closed:** Commits raw event, allocation/rejection reason, invoice totals, and checkpoint together in SQLite. RPC failures, history gaps, or unverifiable receivers mark sync stale and pause issuance instead of skipping ledgers.
- **Offline verification:** Run `npm run check` and `cargo test --workspace --locked --offline`.

## Deployment

1. Use one always-on Linux host with Node 24, a dedicated `matchline` service user, outbound Testnet RPC access and private persistent storage. Keep `/var/lib/matchline` and `/var/backups/matchline` outside releases, owned by that user with mode 0700. Use a separate backup volume or encrypted off-host copies.
2. Extract a reviewed `git archive` of the checked commit under `/opt/matchline/releases/<sha>`. Exclude private files, keys and local databases. Run `npm ci --omit=dev --ignore-scripts` there and keep code read-only to the service.
3. Set `APP_ORIGIN=https://matchline.heclab.xyz` (or your bare HTTPS origin), `PORT=4175` and `DATABASE_PATH=/var/lib/matchline/merchants.sqlite` in a restricted `/etc/matchline.env`. With the database path exported as the service user, run `npm run db -- init` **only on first installation**. For upgrades use `npm run db -- check` and `npm run db -- backup /var/backups/matchline` before switching.
4. Use the [service](deploy/matchline.service), [backup service](deploy/matchline-backup.service), [timer](deploy/matchline-backup.timer) and [proxy](deploy/Caddyfile) templates. Check the actual Node path and mount requirements. Use the [single-disk override](deploy/cubepath-single-disk.conf) on both services only for an intentionally persistent root disk. Validate units, reload systemd, enable the timer and proxy HTTPS to loopback. Preserve Host and Origin, disable caching and keep private checkout URLs out of logs.
5. Atomically switch `/opt/matchline/current` to the release, restart `matchline` and check `/healthz`, `/demo` and `/api/demo` over HTTPS. Verify the four event IDs above. On failure restore the previous symlink and restart. Never reset a stale checkpoint. Test snapshot recovery on an isolated copy. Snapshots expire sessions and cannot reconstruct later invoice mappings.

## Submission

**Project description**

Matchline helps freelancers and small agencies see which Stellar invoices have cleared, which still need a reminder and which payments need review. In the signed-out demo, two clients each owe 5 XLM. Two wallets send four transfers. Replay them to see 10 XLM applied, 1 XLM flagged for review and zero outstanding. Inspect any receipt or export the records.

**Review checklist**

- Check [Full Orbit rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules), eligibility, required materials and closing time on [DoraHacks](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail) before submission. The planning cutoff is December 29, 2026 at 20:00 UTC. Confirm it directly with the organizer.
- Review repository history for private material before granting access. Provide the approved source URL and exact commit, the hosted demo URL, walkthrough, contract IDs, explorer links and any required video. Verify access in a signed-out browser. Only the entrant should authorize publication and final submission.
- Disclose Testnet-only CLI evidence, experimental browser signing, open-source credits and AI assistance in engineering and testing. No runtime AI decides payment allocation. Customer demand remains a hypothesis. No unfamiliar-user validation is claimed.
- Due dates flag overdue invoices without expiring their payment addresses. Late payments still match the original ID. Cancellation, automatic expiry, manual allocation and automatic refunds are outside this release. Historical journal rows predating confirmation storage need independent transaction evidence for a verified rebuild.

## Credits

- [Stellar Rust Soroban SDK 30.0.0](https://github.com/stellar/rs-soroban-sdk) · Apache-2.0
- [Stellar JS SDK 17.5.0](https://github.com/stellar/js-stellar-sdk) · Apache-2.0
- [Stellar Varial SDK 7.0.0](https://github.com/stellar/freighter) · Apache-2.0
- [TypeScript 7.0.2](https://github.com/microsoft/TypeScript) · Apache-2.0 · [`@types/node`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) · MIT
- [CAP-84: Muxed Contract Addresses](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md)
- [Afacad Flux](https://github.com/Dicotype/Afacad) & [IBM Plex Sans](https://github.com/IBM/plex) · SIL OFL 1.1 (bundled via Fontsource 5.3.1)

The demo uses Kokoro (Heart voice) for narration and an original instrumental score generated with OpenAI Sound. AI tools assisted with development, testing and video production.

Artwork is original SVG. Visual direction was informed by Meter; no Meter application code or remote assets were reused. Browser checks use [Playwright Core](https://github.com/microsoft/playwright) (Apache-2.0) as a development dependency. Prettier was used locally.
