# Matchline: six product priorities

Working checklist for the local Stellar **testnet** build. A checked box means
locally implemented and tested, not deployed or verified with new payments.

- [ ] **USDC alongside XLM.** Check Circle's testnet issuer and Stellar asset
  contract. Keep receivers, checkpoints, ledger evidence, payouts and totals
  separate. Preserve existing XLM invoices on upgrade.
- [ ] **Onboarding.** Make the first draft wallet-free, guide payout setup in
  plain language, keep technical details available, require explicit approval.
- [ ] **Overview.** Show verified activity, aging, outstanding clients, recent
  payments and a CSV export. No sample balances in a merchant workspace.
- [ ] **Reconciliation.** Explain exceptions and their evidence. Reviewing an
  alert must never change the allocation or the amount owed.
- [ ] **Business invoices.** Snapshot branding, billing details, numbering,
  adjustments and terms. Reuse invoices as drafts; print a client-safe PDF.
- [ ] **Notifications.** Persist read state. Offer a copyable reminder for a
  current unpaid balance; never send messages automatically.

## Release checks

- [ ] Run the offline suite and check a pre-upgrade database on a local copy.
- [ ] Check isolated checkout, mobile and desktop, and wallet error paths.
- [ ] Owner-authorized independent testnet USDC payment and collection.
- [ ] Owner-authorized browser extension signature and confirmation.

Existing testnet evidence covers XLM only. Keep the private remote and hosted
database unchanged until publication and deployment are approved separately.
