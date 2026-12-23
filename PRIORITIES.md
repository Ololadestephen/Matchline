# Matchline: product priorities

Working checklist for the Stellar **testnet** platform. A checked box means
implemented and verified locally unless noted otherwise.

- [x] **USDC alongside XLM (experimental).** Check Circle's testnet issuer and Stellar asset
  contract. Keep receivers, checkpoints, ledger evidence, payouts and totals
  separate. Preserve existing XLM invoices on upgrade.
- [x] **Onboarding & guided settlement.** Make the first draft wallet-free, guide payout setup,
  read-only balance checks and collection in plain language, keep technical details under
  Advanced details, and require explicit approval.
- [x] **Overview & client profiles.** Show verified activity, aging, outstanding clients,
  per-client balances/payment history, recent payments and CSV export. No sample balances in a
  merchant workspace.
- [x] **Reconciliation & receipt proof.** Explain payment attribution and exceptions with full
  verifiable Stellar evidence (payer, decoded CAP-84 invoice ID, W-address, receiver, tx hash,
  event ID). Reviewing an alert never changes the allocation or amount owed.
- [x] **Business invoices.** Snapshot branding, billing details, numbering,
  adjustments and terms. Reuse invoices as drafts; print a client-safe PDF.
- [x] **Notifications.** Persist read state. Offer a copyable reminder for a
  current unpaid balance; never send messages automatically.

## Release checks

- [x] Run the offline suite and verify database upgrades on a copy of the database first.
- [x] Check isolated checkout, mobile and desktop (320–1440 px, light and dark), and wallet error paths.
- [x] Independent testnet XLM and USDC payments: exact, partial, final and replay.
- [x] Owner-authorized testnet XLM and USDC collection to fixed payout accounts.
- [ ] Owner-authorized browser extension signature and confirmation on Stellar testnet.
- [ ] Fresh testnet payment and settlement capture within current RPC retention before judging.

Testnet evidence covers CLI-signed payments and payouts for both XLM and USDC.
Live Varial signing on testnet remains unverified until tested end to end.

## Current verification

- `npm run check`: **92 automated tests** plus TypeScript (`tsc --noEmit`) and JS syntax checks.
- `cargo test --workspace --locked --offline`, `cargo fmt --check`, and `cargo clippy --workspace --locked --offline`: both Soroban contracts pass cleanly.
- Offline evidence verifiers (`npm run verify:receipts -- --offline`, `npm run verify:settlement -- --offline`, `npm run verify:usdc -- --offline`) pass against the retained Dec 14–15 captures (`-- --offline` is required once testnet RPC's ~7-day history expires).
- Offline Playwright QA walkthroughs at 320, 390, 768, 1120 and 1440 px (light and dark) verified guided settlement, receipt/checkout proof, and all workspace views with zero console/CSP errors, zero overflow and zero clipped identifiers.

## Implementation map

| Area | Commits |
| --- | --- |
| Storage, scan and wallet | `69c78d8`, `5f1b833`, `f7cb461`, `951af21`, `509b715` |
| Onboarding, overview and integrated screens | `befd8d0`, `c8b9599`, `2775c9d`, `6cefff3`, `c58c8e8` |
| Business identity, invoices, clients and PDF | `9e7c99d`, `c3d43a8`, `f3db7d9`, `129da7f`, `d6c63c4`, `46b3c53`, `b134282` |
| Activity, reminders and exceptions | `5d222e2`, `c5c158c`, `2061f27` |
| Guided settlement, receipt proof and HTTP polish | `a400e04`, `b6625dd`, `69a1cbb` |
