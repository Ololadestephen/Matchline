# Matchline

**Know who paid. See who owes you.**

Matchline is a multi-merchant invoicing and accounts-receivable platform for **Stellar testnet**. Every issued invoice gets its own [CAP-84](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) W-address pointing to the merchant's shared per-asset receiver contract, so transfers reconcile deterministically by 64-bit invoice ID (`to_muxed_id`) — no memos and no amount guessing.

[Live testnet deployment](https://matchline.heclab.xyz) · [One-click judge demo](https://matchline.heclab.xyz/demo) · [Hackathon submission walkthrough](SUBMISSION.md) · [Deployment guide](deploy/README.md) · [MIT license](LICENSE)

> **Stellar testnet only.** No real funds, no production custody, and no secret keys in the UI or server. The platform's fixed-owner settlement receivers are testnet-tested, not audited for production. The separate historical demo receiver (`npm run demo`) is permanently non-withdrawable.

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
| `npm run check` | TypeScript check, JS syntax checks, and **96 automated tests** |
| `npm run demo` | Original Dec 14 signed-out A/B/C replay (`matchline.sqlite`, ports 4175/4176) |
| `npm run verify:settlement -- --offline` | Verify recorded two-merchant XLM settlement evidence |
| `npm run verify:usdc -- --offline` | Verify recorded USDC payment, partial, replay & payout evidence |
| `npm run verify:receipts -- --offline` | Verify original Dec 14 A/B/C XLM proof evidence |

Stop `npm start` before running `npm run demo` on the default port. For production-style single-host HTTPS setup with systemd, SQLite backups and Caddy, see [deploy/README.md](deploy/README.md) and [.env.example](.env.example).

## Settlement & payments

Each enabled asset uses its own permanent Soroban receiver contract (`settlement/src/lib.rs`) pinned to one `(owner, asset, workspace)` binding and verified by WASM SHA-256:

```text
4ee973cbaabc8f7df9ae5e9261cd2e730ebf5a1363fea2019c8b95b3ed27bba5
```

- **Browser wallet — Varial (experimental):** Available on `npm start` for setup, checkout payment, and owner collection using the [Varial extension](https://docs.varialwallet.com/extension-varial-sdk/installation) (formerly Freighter). All signing happens client-side; Matchline never sees keys or signed envelopes. Pending transaction hashes are stored locally for recovery without double-sending. *Status:* exercised with live read-only testnet simulations and offline QA fixtures; live extension signing on testnet is not yet verified end to end.
- **Stellar CLI (verified path):** Every recorded testnet transaction below was signed with Stellar CLI 30.0.1 using disposable local identities (`.local/testnet-platform`). Both **Settlement → Advanced details** and checkout's **Pay with Stellar CLI instead** provide `--send=no` simulation commands to verify amounts and W-addresses before sending.
- **Testnet USDC notes:** Payer and payout owner both need authorized trustlines to Circle's testnet issuer (`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) plus test XLM for fees. A receiver can only release its bound asset; wrong-asset deposits are flagged under unmatched transfers, never credited, and may not be withdrawable.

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
- **Offline verification:** Run `npm run check` (96 tests) and `cargo test --workspace --locked --offline`.

## Credits

- [Stellar Rust Soroban SDK 30.0.0](https://github.com/stellar/rs-soroban-sdk) · Apache-2.0
- [Stellar JS SDK 17.5.0](https://github.com/stellar/js-stellar-sdk) · Apache-2.0
- [Stellar Varial SDK 7.0.0](https://github.com/stellar/freighter) · Apache-2.0
- [TypeScript 7.0.2](https://github.com/microsoft/TypeScript) · Apache-2.0 · [`@types/node`](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) · MIT
- [CAP-84: Muxed Contract Addresses](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md)
- [Afacad Flux](https://github.com/Dicotype/Afacad) & [IBM Plex Sans](https://github.com/IBM/plex) · SIL OFL 1.1 (bundled via Fontsource 5.3.1)

Artwork is original SVG. Visual direction was informed by Meter; no Meter application code or remote assets were reused. Local QA tools Playwright Core and Prettier are not app dependencies.
