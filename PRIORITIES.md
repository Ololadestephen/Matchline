# Matchline: six product priorities

Working checklist for the local Stellar **testnet** build. A checked box means
locally implemented and tested, not deployed or verified with new payments.

- [x] **USDC alongside XLM (experimental).** Check Circle's testnet issuer and Stellar asset
  contract. Keep receivers, checkpoints, ledger evidence, payouts and totals
  separate. Preserve existing XLM invoices on upgrade.
- [x] **Onboarding.** Make the first draft wallet-free, guide payout setup in
  plain language, keep technical details available, require explicit approval.
- [x] **Overview.** Show verified activity, aging, outstanding clients, recent
  payments and a CSV export. No sample balances in a merchant workspace.
- [x] **Reconciliation.** Explain exceptions and their evidence. Reviewing an
  alert must never change the allocation or the amount owed.
- [x] **Business invoices.** Snapshot branding, billing details, numbering,
  adjustments and terms. Reuse invoices as drafts; print a client-safe PDF.
- [x] **Notifications.** Persist read state. Offer a copyable reminder for a
  current unpaid balance; never send messages automatically.

## Release checks

- [x] Run the offline suite and check a pre-upgrade database on a local copy.
- [x] Check isolated checkout, mobile and desktop, and wallet error paths.
- [x] Independent testnet USDC payments: exact, partial, final and replay.
- [x] Owner-authorized testnet USDC collection to the fixed payout account.
- [ ] Owner-authorized browser extension signature and confirmation.

Testnet evidence covers CLI-signed payments and payouts for both XLM and USDC.
Keep the private remote and hosted database unchanged until publication
and deployment are approved separately.

## Local verification

- `npm run check`: 65 tests plus type and syntax checks. `cargo test --workspace
  --locked --offline`: both contract tests passed. The offline receipt and
  settlement verifiers cover historical XLM, not a new USDC transaction.
- Opened a disposable database built from `3904362` twice after migration.
  The original checkout, issuer name and XLM checkpoint survived; USDC
  started unlinked. No hosted data was used.
- Local browser fixtures at 320, 390, 768, 1120 and 1440 px covered profile,
  checkout isolation, totals, CSV, PDF, repeat drafts, review persistence and
  stale reminder suppression. Browser wallet tests used an isolated adapter.
- `npm run verify:usdc` and its `--offline` mode passed for the
  [USDC payments](README.md#recorded-usdc-payments) in `532f236` and
  [owner payout](evidence/usdc-payout.json) in `20360b4`. The merchant
  collected 10 test USDC. Replay retained three receipts and one payout,
  with Acme still owing 5.

## Implementation map

| Area | Local commits |
| --- | --- |
| Storage, scan and wallet | `69c78d8`, `5f1b833`, `f7cb461`, `951af21`, `509b715` |
| Onboarding, overview and integrated screens | `befd8d0`, `c8b9599` |
| Business identity, invoices and PDF | `9e7c99d`, `c3d43a8`, `f3db7d9`, `129da7f`, `d6c63c4` |
| Activity, reminders and exceptions | `5d222e2`, `c5c158c`, `2061f27` |
