# Matchline — Agent Handoff

**Date:** 2026-12-23
**Repository:** `/Users/apple/Desktop/Matchline` (local clone of `https://github.com/Ololadestephen/Matchline`, private)
**Branch:** `main`, **7 commits ahead of `origin/main`** — nothing is pushed.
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

Another agent works on the **optional AI layer** in a separate git worktree:

- Worktree: `/Users/apple/.codex/worktrees/matchline-ai/Matchline`
- Branch: `feature/matchline-ai`
- Specification: `AI_ROADMAP.md` (committed at `301c623` on main)

Keep your changes on `main` in `/Users/apple/Desktop/Matchline`. Do not merge, absorb, or revert the AI worktree. When it matures, review its financial/privacy boundaries before any merge.

## What exists today (all verified)

- Multi-merchant auth + isolated SQLite workspaces (`platform/store.ts`, `platform/http.ts`, `platform/ledger.ts`).
- Client directory with saved private billing addresses and per-client profiles (`platform/public/clients.js`, `clients.css`, `platform/clients.test.ts`).
- Invoice editor, drafts, itemized lines, discounts/taxes, PDF, branding (`branding.*`), deterministic copy-only reminders (`activity.js`).
- **CAP-84/W-address per invoice** → deterministic payment attribution. XLM + experimental Circle testnet USDC.
- Soroban settlement receivers: per-asset, fixed owner, verified server-side (`ledger.connect`), stale-checkpoint gating.
- **Guided Settlement experience** (commit `a400e04`): 5-step rail — Connect Varial → Choose asset → Review setup → Receive payments → Collect payments. Read-only receiver balance check (`receiverBalance` in `stellar.js`), stale-state blocking, wrong-owner/network rejection, pending-transaction recovery via `navigator.locks` + localStorage hash, CLI/WASM details under "Advanced details" only.
- Real testnet proof already on record: 3 equal 5-USDC invoices, partial payments, restart/replay dedup, fixed-owner payout, evidence in `evidence/` + `README.md`.

## Key files

| Area | Files |
|---|---|
| Backend | `platform/http.ts`, `store.ts`, `ledger.ts`, `database.ts`, `start.ts` |
| Frontend shell | `platform/public/app.js`, `index.html`, `design.css`, `workspace.css`, `theme.js` |
| Wallet (browser signing) | `platform/public/wallet.js`, `stellar.js`, `assets.js` |
| Settlement UI | `platform/public/settlement.js`, `settlement.css` |
| Other UI modules | `overview.js`, `activity.js`, `clients.js`, `branding.js`, `pdf.js` |
| Tests | `platform/*.test.ts` incl. `settlement.test.ts`, `wallet.test.ts`, `ledger.test.ts`, `http.test.ts` |
| Browser QA (git-ignored) | `target/qa/guided-settlement.mjs` (offline fixtures), older `*.mjs` scripts |
| Evidence | `evidence/` (settlement.json etc.), `README.md` testnet walkthrough |

## Commands

```sh
npm run check          # typecheck + syntax + full test suite — run before every commit
node --test platform/settlement.test.ts platform/wallet.test.ts   # focused wallet/settlement tests
node target/qa/guided-settlement.mjs   # fully offline browser QA at 320–1440px, light+dark
npm start              # local server on :4175 (needs .env / local config per README)
npm run verify:settlement / verify:usdc / verify:receipts   # live testnet verification scripts (require approval)
```

QA notes: `target/qa/guided-settlement.mjs` serves an in-memory `Platform` + intercepts all `/api/*`, RPC and wallet calls with labeled fixtures from `evidence/settlement.json`. It aborts/records any non-loopback request — never let it `continue()` to real RPC. Chrome path: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, `playwright-core` already installed.

## Verified state (as of `a400e04`)

- `npm run check` green; `git diff --check` clean.
- Browser QA green: setup→connect→review→cancel, ready state, exact 7-decimal balance pre-connect, asset switching, collection review + declined signing, stale blocking + asset-scoped refresh, wrong owner/network, pending recovery, advanced details keyboard access, payout history, dark mode, 320/390/768/1120/1440px. Zero console errors, zero horizontal overflow.
- Screenshots: `target/qa/guided-{setup-1440,ready-390,review-1440,dark-390,stale-320}.png`.

## Known gaps / not verified

- **Live Varial signing was never exercised** — browser QA uses an offline stub. Extension compatibility with Protocol-30 XDR is assumed, not proven end-to-end.
- Hosted deploy `https://matchline.heclab.xyz` runs release `559c007` — **7 local commits behind**. Push/deploy requires Stephen's approval.
- Circle faucet path was one-off; USDC acquisition used a strict-receive path payment. Documented in README/evidence.
- Settlement UI is merchant-facing polish; checkout (`/pay/`) still uses the older plain `.wallet` panel by design.

## Suggested next work (priority order)

1. **Receipt experience polish** — receipts are the public proof surface; make "what was paid, by whom, against which invoice, independently verifiable" as clear as the new Settlement flow. Keep evidence honest (confirmed vs pending vs stale vs historical).
2. **Checkout/merchant mobile + dark QA sweep** for the remaining pages (overview, clients, invoices, activity) at the same 5 widths.
3. **Prepare a release**: review the 7 unpushed commits, get approval, push + redeploy, then re-verify hosted flow (`target/qa/hosted-flow.mjs` exists as reference).
4. **Live Varial verification** on testnet — needs explicit approval; it is the one unproven link in the browser wallet path.
5. **AI merge review** once `feature/matchline-ai` reports done — check contracts, budget accounting, privacy projectors, reminder revision checks before integrating.

## Environment

- Node ≥22.18 (repo engines; dev used Node 24/25 via Homebrew), npm, `node:sqlite`.
- Deps pinned: `@stellar/stellar-sdk` 17.5.0, `@stellar/varial-sdk` 7.0.0, TypeScript 7.0.2.
- Soroban contract source in `settlement/` (Rust, `wasm32v1-none`), CLI 30.0.1 / Rust 1.99.1 for rebuilds.
- Testnet RPC: `https://soroban-testnet.stellar.org` (pinned in `stellar.js`).
