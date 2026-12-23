# Matchline — Agent Handoff

**Date:** 2026-12-23
**Repository:** `/Users/apple/Desktop/Matchline` (local clone of `https://github.com/Ololadestephen/Matchline`, currently private)
**Branch:** `main`, **10 commits ahead of `origin/main`** (after this handoff/submission update) — nothing is pushed.
**Product:** Multi-merchant invoicing and accounts receivable on Stellar **testnet**. Promise: "Know who paid. See who owes you."

This document lets an agent resume work without re-deriving context. Read `AGENTS.md`, `PLAN.md`, `DESIGN.md`, `KICKOFF.md`, `README.md` first — they carry the hard rules.

## Non-negotiable rules (from AGENTS.md)

- **Testnet only.** No mainnet, no real funds, no seed phrases, no secrets in UI/logs/commits.
- **Do not push, deploy, sign in, contact anyone, register, submit, or sign/send blockchain transactions** without Stephen's explicit approval. Local commits are expected and encouraged.
- Never mock success or fabricate transaction hashes. Label fixtures clearly.
- Commit frequently in coherent, verified local commits. Private handoff docs (`/PLAN.md`, `/AGENTS.md`, `/DESIGN.md`, `/KICKOFF.md`) stay ignored by exact path; do not blanket-ignore Markdown.
- Keep amounts lossless (BigInt / decimal strings, 7 decimals, signed-64 range). Never floats for money.
- Matchline never sees a secret key or a signed envelope — browser wallet flow signs client-side only.

## Parallel workstream — do not touch

Another agent owns the **optional AI layer** in a separate git worktree:

- Worktree: `/Users/apple/.codex/worktrees/matchline-ai/Matchline`
- Branch: `feature/matchline-ai`
- Specification: `AI_ROADMAP.md` (committed at `301c623` on `main`)
- Status (per Stephen): includes live Nebius invoice generation, AI-written payment reminders across 5 writing tones, financial validation and spending controls, and 118 passing automated tests.

Keep your changes on `main` in `/Users/apple/Desktop/Matchline`. Do not touch, merge, absorb, or revert the AI worktree. Keep it separate while preparing the hackathon submission; preserve everything built there for review before any future merge.

## What exists today (all verified locally)

- Multi-merchant auth + isolated SQLite workspaces (`platform/store.ts`, `platform/http.ts`, `platform/ledger.ts`).
- Client directory with saved private billing addresses and per-client profiles (`platform/public/clients.js`, `clients.css`, `platform/clients.test.ts`).
- Invoice editor, drafts, itemized lines, discounts/taxes, PDF, branding (`branding.*`), deterministic copy-only reminders (`activity.js`).
- **CAP-84/W-address per invoice** → deterministic payment attribution. XLM + experimental Circle testnet USDC.
- Soroban settlement receivers: per-asset, fixed owner, verified server-side (`ledger.connect`), stale-checkpoint gating.
- **Guided Settlement experience** (`a400e04`): 5-step rail — Connect Varial → Choose asset → Review setup → Receive payments → Collect payments. Read-only receiver balance check (`receiverBalance` in `stellar.js`), stale-state blocking, wrong-owner/network rejection, pending-transaction recovery via `navigator.locks` + localStorage hash, CLI/WASM details under "Advanced details" only.
- **Polished Receipt & Checkout Proof experience** (`b6625dd`): shared `receiptCard`, `invoiceProofSection`, `checkoutProofAside`, `unmatchedCard`, and searchable/filterable `#receipts` page (`platform/public/receipts.js`, `receipts.css`, `platform/receipts.test.ts`). Plain-language attribution (who paid, what was paid, against which invoice ID, Stellar Expert link, expandable copyable CAP-84 proof), CSP-safe SVG partial-payment progress bar, verified paid/overpaid checkout aside without duplicate-payment prompts, honest stale/pending/awaiting states, and separated wrong-asset unmatched deposit cards.
- **Updated `SUBMISSION.md`**: leads with the full multi-merchant platform (`npm start`), documents `-- --offline` vs live RPC verification explicitly, and aligns the verification record with current `main` (92 passing tests).
- Real testnet proof already on record (Dec 14–15, CLI-signed): A/B/C XLM proof, two-merchant XLM settlement, and 3 equal 5-USDC invoices with partial payments, restart/replay dedup, and fixed-owner payout in `evidence/` + `README.md`.

## Key files

| Area | Files |
|---|---|
| Backend | `platform/http.ts`, `store.ts`, `ledger.ts`, `database.ts`, `start.ts` |
| Frontend shell | `platform/public/app.js`, `index.html`, `design.css`, `workspace.css`, `theme.js` |
| Wallet (browser signing) | `platform/public/wallet.js`, `stellar.js`, `assets.js` |
| Settlement UI | `platform/public/settlement.js`, `settlement.css` |
| Receipts & proof UI | `platform/public/receipts.js`, `receipts.css` |
| Other UI modules | `overview.js`, `activity.js`, `clients.js`, `branding.js`, `pdf.js` |
| Tests | `platform/*.test.ts` incl. `receipts.test.ts`, `settlement.test.ts`, `wallet.test.ts`, `ledger.test.ts`, `http.test.ts` |
| Browser QA (git-ignored) | `target/qa/guided-settlement.mjs`, `target/qa/receipt-proof.mjs`, `target/qa/workspace-sweep.mjs` |
| Submission & evidence | `SUBMISSION.md`, `README.md`, `evidence/` (`settlement.json`, `usdc-payments.json`, `usdc-payout.json`, etc.) |

## Commands

```sh
npm run check          # typecheck + syntax + full 92-test suite — run before every commit
cargo test --workspace --locked --offline   # both Soroban contract unit tests
node --test platform/receipts.test.ts platform/settlement.test.ts platform/wallet.test.ts
node target/qa/receipt-proof.mjs       # offline receipt/checkout proof QA (320-1440px, light+dark)
node target/qa/guided-settlement.mjs   # offline guided settlement QA (320-1440px, light+dark)
node target/qa/workspace-sweep.mjs     # offline 7-view workspace sweep (320-1440px, light+dark)
npm start              # local server on :4175
npm run verify:receipts -- --offline   # offline evidence check (explicit --offline required)
npm run verify:settlement -- --offline # offline settlement evidence check
npm run verify:usdc -- --offline       # offline USDC payments + payout check
```

QA notes: All three Playwright QA scripts serve an in-memory `Platform` + intercept `/api/*` (and RPC/wallet where applicable) with labeled offline fixtures from `evidence/`. They abort and fail on any non-loopback request. Chrome path: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, `playwright-core` already installed.

## Verified state

- `npm run check` green (**92/92 tests** + `tsc --noEmit` + JS syntax checks); `git diff --check` clean.
- `cargo test --workspace --locked --offline` green (both contracts).
- Offline evidence checks green: `verify:receipts -- --offline`, `verify:settlement -- --offline`, `verify:usdc -- --offline`. (They do not auto-fallback from live RPC; live RPC retention for Dec 14–15 ledgers is unverified and likely expired past testnet's ~7-day window.)
- Offline browser QA green:
  - `target/qa/receipt-proof.mjs` — paid, partial, awaiting, pending, stale + refresh, overpaid, `#receipts` filters, unmatched wrong-asset, `#invoice/:key`, `#client/:id/payments` across 320–1440px, light + dark. Screenshots: `target/qa/receipt-checkout-{paid-1440,paid-dark-390,partial-1440,partial-390,stale-320}.png`, `target/qa/receipts-page-{1440,dark-390}.png`.
  - `target/qa/guided-settlement.mjs` — setup, ready, balance check, collection review, stale, wrong owner/network, pending, advanced details, dark mode across 320–1440px.
  - `target/qa/workspace-sweep.mjs` — 70 viewports (`overview`, `invoices`, `clients`, `client-profile`, `activity`, `new-draft`, `profile` × 5 widths × light + dark), zero console/CSP errors, zero overflow/clipping. Screenshots: `target/qa/sweep-{overview-dark-390,invoices-dark-390,clients-dark-390,activity-dark-390,activity-light-320}.png`.

## Submission readiness gaps (require Stephen's approval)

1. **Repository visibility & push:** Repo is currently private and `main` is ahead of `origin/main`. Public licensed source is required for DoraHacks submission before **Dec 29, 2026 20:00 UTC / 21:00 WAT**.
2. **Hosted deployment drift:** `https://matchline.heclab.xyz` still runs release `559c007` (behind `main`). Push + redeploy + hosted verification (`target/qa/hosted-flow.mjs` as reference) requires approval.
3. **Live Varial testnet verification:** Browser signing has only been exercised against an offline stub. Testing a real Varial signature on Protocol-30 W-address XDR (or confirming any incompatibility) requires approval.
4. **Fresh live testnet proof near release:** Recorded captures are from Dec 14–15; testnet RPC retention is ~7 days (`getHealth`). Running one fresh authorized testnet proof close to Dec 27–28 keeps live `verify:*` commands valid through judging.
5. **AI branch merge decision:** Keep `feature/matchline-ai` separate while finalizing submission; audit contracts, budget accounting, privacy projectors, and reminder revision checks before any future merge.

## Environment

- Node ≥22.18 (repo engines; dev used Node 24/25 via Homebrew), npm, `node:sqlite`.
- Deps pinned: `@stellar/stellar-sdk` 17.5.0, `@stellar/varial-sdk` 7.0.0, TypeScript 7.0.2.
- Soroban contract source in `settlement/` (Rust, `wasm32v1-none`), CLI 30.0.1 / Rust 1.99.1 for rebuilds.
- Testnet RPC: `https://soroban-testnet.stellar.org` (pinned in `stellar.js`).
