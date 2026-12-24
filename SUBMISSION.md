# Matchline | Stellar Hacks: Full Orbit

Two clients owe the same amount. Which invoice just cleared? Matchline is a multi-merchant invoicing and accounts-receivable platform for **Stellar testnet**. Every issued invoice gets its own CAP-84 W-address pointing to the merchant's shared per-asset settlement receiver, so payments reconcile deterministically by 64-bit invoice ID — with no memo and no amount guessing.

## Quick start (full platform)

With Node 22.18+ (Node 24 LTS recommended) and npm:

```bash
npm ci --ignore-scripts
npm start
```

Open [Matchline](http://127.0.0.1:4175/) (or jump straight into the [one-click interactive demo](http://127.0.0.1:4175/demo) with no signup). The links below point to your local machine; the hosted deployment is at [https://matchline.heclab.xyz/demo](https://matchline.heclab.xyz/demo). A fresh platform starts with an empty SQLite workspace (`merchants.sqlite`).

1. **One-click judge demo (no account needed):** Open `/demo` (or click **Explore interactive demo** on the landing page) to browse a read-only workspace populated strictly from real recorded Stellar testnet proofs across both **XLM** and **USDC**: Overview charts & CSV export, equal-amount 5 XLM invoices A (Awaiting) vs B (Paid), multi-installment 3 + 2 USDC receipts, Clients, searchable Receipts, Activity reminders, Guided Settlement payout history, and live read-only client checkouts (`/demo/pay/...`).
2. **Create a workspace (no wallet required):** Choose **Create a workspace** to set a business name, username and password. Add clients (with private emails and optional saved billing addresses) and draft itemized invoices in **test XLM** or **experimental test USDC** with live totals, discounts, tax, terms, branding and client-safe PDF export.
3. **Guided Settlement setup:** Open **Settlement** to walk through the 5-step rail (Connect Varial → Choose asset → Review setup → Receive payments → Collect payments), inspect read-only receiver balances, or expand **Advanced details** for the verified Stellar CLI deployment and collection flow. Each asset uses its own permanent, fixed-owner Soroban receiver verified by pinned WASM SHA-256.
4. **Private checkout & verifiable receipts:** Issue a draft to lock its contents and get a private `/pay/<token>` checkout link. Paid, partial and overpaid checkouts surface plain-language attribution (*who paid, what was paid, against which invoice ID*), progress bars for partial payments, honest stale/pending states, and an expandable **Verify on Stellar** section with copyable W-address, decoded `to_muxed_id`, receiver contract, asset contract, transaction hash, event ID and Stellar Expert link.
5. **Overview, Receipts & Activity:** Review verified totals, aging, collection rate and CSV exports by asset in **Overview**; search and filter confirmed receipts separately from unmatched deposits in **Receipts**; and track overdue follow-ups, wrong-asset alerts and deterministic copy-only reminders in **Activity**.

> **Original signed-out replay (`npm run demo`):** Stop the platform first, then run `npm run demo` to open the original Dec 14 single-merchant A/B/C replay at `http://127.0.0.1:4176/demo` (workbench at `http://127.0.0.1:4175/`). That historical receiver (`CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN`) is permanently non-withdrawable; the multi-merchant platform above uses the newer fixed-owner withdrawable settlement contract (`settlement/`).

## Why Stellar (CAP-84)

[CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) lets many W-addresses share one receiver contract without deploying a contract per invoice. The Stellar Asset Contract (SAC) credits the base C-address and emits the invoice's 64-bit identifier in `to_muxed_id`. Matchline allocates strictly by that ID after verifying the testnet passphrase, emitting SAC contract, receiver C-address, invoice creation ledger boundary, lossless stroop amount, and `getTransaction` `SUCCESS` status (Protocol 30 / RPC v30 compatible — no reliance on removed legacy flags). SQLite commits transfer events, invoice balances and scan checkpoints atomically.

## Recorded testnet evidence

All recorded testnet transactions below were signed with the Stellar CLI (not a browser extension) and captured in `evidence/`. Because Stellar testnet RPC retains roughly seven days of ledger history, live RPC verification commands do **not** automatically fall back to offline mode when history expires — pass `-- --offline` to verify retained event XDR, decoded IDs and replay snapshots offline (which checks saved data only and cannot independently prove live network finality). See [README.md](README.md#repeat-with-new-merchants) to repeat with fresh IDs on testnet.

### 1. Multi-merchant XLM settlement (withdrawable receivers)

Two independent testnet payers sent 5 test XLM each; Merchant 1's equal-amount control invoice stayed unpaid. Merchant 1 collected 5 test XLM while Merchant 2's 5 test XLM stayed untouched; Merchant 2 then collected its own 5 test XLM. Both receivers ended at zero and paid invoices remained paid after restart.

- **Merchant 1 receiver:** [`CCVKVQO7A5GCU32UUAU27GR4LACVVFRZGMKDHVWOSVAZTQJZLV2DHX53`](https://stellar.expert/explorer/testnet/contract/CCVKVQO7A5GCU32UUAU27GR4LACVVFRZGMKDHVWOSVAZTQJZLV2DHX53) · Payment [`b13782e64b34d04671044d09d51bee3ed3a54825f61f332b4fd58e8e1ec14817`](https://stellar.expert/explorer/testnet/tx/b13782e64b34d04671044d09d51bee3ed3a54825f61f332b4fd58e8e1ec14817) (ledger `6260414`) · Owner payout [`6db7cfc4a272ba06343e9f6f293b473e2649fd6fcbf3dd4968df09884488be74`](https://stellar.expert/explorer/testnet/tx/6db7cfc4a272ba06343e9f6f293b473e2649fd6fcbf3dd4968df09884488be74) (ledger `6260436`)
- **Merchant 2 receiver:** [`CBA4U6TV4GAIMVSQRG7P7724GCSZQVEKGV2IJAOPUAHGOEU5PA54KQDU`](https://stellar.expert/explorer/testnet/contract/CBA4U6TV4GAIMVSQRG7P7724GCSZQVEKGV2IJAOPUAHGOEU5PA54KQDU) · Payment [`510db195ee5b0ef25fa526f277fd7dadafa2745fe79f19a0169c5ee92e712952`](https://stellar.expert/explorer/testnet/tx/510db195ee5b0ef25fa526f277fd7dadafa2745fe79f19a0169c5ee92e712952) (ledger `6260427`) · Owner payout [`99fb0ce06208a4b7a142292702ddf101e23487115d2a61101cee617cd8fadf9e`](https://stellar.expert/explorer/testnet/tx/99fb0ce06208a4b7a142292702ddf101e23487115d2a61101cee617cd8fadf9e) (ledger `6260444`)
- **Verify:** `npm run verify:settlement` (live RPC while retained) or `npm run verify:settlement -- --offline` ([evidence/settlement.json](evidence/settlement.json)).

### 2. Multi-invoice USDC matching, partial payments, replay & payout

Three equal 5 test USDC invoices shared one receiver ([`CASUMMAMPIL4BYZJ7HEGPCRGXXIEWLZINGTZOPSSTQJ4YD4XFBN4LUJX`](https://stellar.expert/explorer/testnet/contract/CASUMMAMPIL4BYZJ7HEGPCRGXXIEWLZINGTZOPSSTQJ4YD4XFBN4LUJX)). Bloom paid 5 USDC in full (`29a65fd6…`, ledger `6265875`), Orbit paid 3 then 2 USDC (`d0136ff1…` ledger `6265884`, `ec67dbdb…` ledger `6265889`), and Acme stayed unpaid at 5 USDC due. The fixed owner collected all 10 test USDC (`3b00778f…`, ledger `6265959`) without altering invoice receipts. Restart and replay retained exactly three receipts and one payout.

- **Verify:** `npm run verify:usdc` (live RPC while retained) or `npm run verify:usdc -- --offline` ([evidence/usdc-payments.json](evidence/usdc-payments.json), [evidence/usdc-payout.json](evidence/usdc-payout.json)).

### 3. Original A/B/C XLM proof (historical non-withdrawable demo)

- **Receiver:** [`CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN`](https://stellar.expert/explorer/testnet/contract/CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN)
- **Invoice B (5 XLM paid):** ledger `6248356`, event `0026836484673892352-0000000000`, tx [`97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472`](https://stellar.expert/explorer/testnet/tx/97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472)
- **Invoice C (3 of 5 XLM partial):** ledger `6252161`, event `0026852827024388096-0000000000`, tx [`0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22`](https://stellar.expert/explorer/testnet/tx/0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22)
- **Verify:** `npm run verify:receipts` (live RPC while retained) or `npm run verify:receipts -- --offline` ([evidence/receipt.json](evidence/receipt.json), [evidence/receipt-c.json](evidence/receipt-c.json), [evidence/reconciliation-bc.json](evidence/reconciliation-bc.json)).

## Verification record

Checked locally on `main` (offline suite, no new testnet writes or wallet signing):

- **`npm run check`:** Passed TypeScript (`tsc --noEmit`), browser script syntax checks (`app.js`, `wallet.js`, `settlement.js`, `receipts.js`, `web/public/app.js`), and **96 passing automated tests** across reconciliation, storage, HTTP tenant isolation, read-only judge demo routes, multi-asset ledger accounting, branding/PDF totals, overview/aging/CSV, clients, activity/reminders, wallet simulations, guided settlement, and receipt/checkout proof rendering.
- **`cargo test --workspace --locked --offline`:** Both Soroban contract unit tests passed (`matchline_receiver` muxed transfer + `matchline_settlement` owner-only collection and unauthorized caller rejection).
- **Offline evidence verifiers:** `npm run verify:receipts -- --offline`, `npm run verify:settlement -- --offline`, and `npm run verify:usdc -- --offline` all passed against the retained Dec 14–15 captures. Current live RPC retention for those ledgers was not re-tested.
- **Offline browser QA (320–1440px, light and dark mode):** Playwright fixture walkthroughs verified guided settlement, receipt and checkout proof (paid, partial, awaiting, pending, stale, overpaid, `#receipts` filters and wrong-asset unmatched deposits), and all workspace views (`overview`, `invoices`, `clients`, `client/:id`, `activity`, `new`, `profile`) with zero console/CSP errors, zero horizontal overflow and zero clipped identifiers.

## Scope and disclosure

- **Testnet only:** No mainnet, no real funds, no production custody claims, and no secret keys stored or accepted in the UI.
- **Wallet status:** All recorded testnet payments and payouts were signed via Stellar CLI. The Varial browser wallet integration is experimental — tested with offline fixtures and simulations, not yet verified with a live extension signature on testnet.
- **Market demand:** Target users are freelancers and small agencies accepting Stellar payments. Demand is presented as a hypothesis; no customer interviews or adoption claims are implied.
- **AI usage:** AI assistance was used during engineering, testing and documentation. No runtime AI participates in invoice matching, payment verification or reconciliation on `main` (an optional, strictly bounded AI drafting/reminder layer is specified in [AI_ROADMAP.md](AI_ROADMAP.md) and kept on a separate branch outside this submission baseline).
- **Credits:** Open-source dependencies, fonts and original SVG artwork are credited in [README.md](README.md#credits). Licensed under [MIT](LICENSE).
