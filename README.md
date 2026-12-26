# Matchline

**Know what's paid. Account for every payment.**

Matchline is an invoicing and payment reconciliation app for XLM and USDC on Stellar. Send a private checkout link, track installments across wallets and see which clients still owe you money.

[Watch the demo on YouTube](https://youtu.be/x-2qdyykr7g) · [Try the interactive demo](https://matchline.heclab.xyz/demo) · [Create a workspace](https://matchline.heclab.xyz/)

> **Stellar Testnet only.** Explore the demo without an account or wallet. Use test assets for checkout and settlement.

[![Matchline dashboard showing 11 XLM received, 10 XLM allocated and 1 XLM requiring review](evidence/overview.png)](https://youtu.be/x-2qdyykr7g)

## Who it’s for

- **Freelancers** who take a deposit up front and collect the balance when the work is done.
- **Agencies** that bill several clients the same amount and need to know whose invoice cleared.
- **Small businesses** that need a record of each payment for bookkeeping and follow-up.

## The problem

Imagine you send two invoices for 5 XLM each. Your wallet shows four incoming payments of 3, 2, 5 and 1 XLM. You’ve received more than you billed. Can you tell whether both clients paid, or who should get a reminder?

The amounts alone can’t answer that question. Matchline gives each invoice its own Stellar payment address. Clients can pay in installments from different wallets without entering a memo. If a transfer carries an unknown invoice ID, Matchline records it separately for review.

## From invoice to payout

1. **Set up your workspace.** Add your business details and clients. In Settlement, connect Varial and set up a receiver for the asset you want to accept.
2. **Create an invoice.** Add line items, a due date and any tax or discount. Share the private checkout link or download a PDF.
3. **Track payments.** The checkout shows the remaining balance after each confirmed installment. Open a receipt to inspect the transaction, payer and ledger event.
4. **Follow up.** Review overdue balances, preview and copy a reminder, or export invoice and receipt records as CSV.
5. **Collect funds.** The merchant approves collection in Varial. Payouts leave the invoice history intact.

## 60-second walkthrough

Open the [read-only demo](https://matchline.heclab.xyz/demo) and choose **Replay payments**. No account or wallet required.

1. In this recorded Testnet replay, two clients owe 5 XLM each. Pine & Co. pays [3 XLM](https://stellar.expert/explorer/testnet/tx/21d632dbeee2f8b75eb9048e4aa06ca715bbfa70534cb138379140e52cf234fe) and [2 XLM](https://stellar.expert/explorer/testnet/tx/bcd9c5d4d10817231543bb909f34efdca35612f7e094c4059588f472afea6a88) from different wallets. Harbor Studio still owes 5 XLM.
2. Harbor Studio [pays in full](https://stellar.expert/explorer/testnet/tx/593f04d0f75ce51158153dd556d4446407f4cbcaf0c7a72d473303dd29277337). An [extra 1 XLM](https://matchline.heclab.xyz/demo#receipts/0027701280633917440-0000000000) has an unknown invoice ID. Neither balance changes on that last payment.
3. Select **Check** to replay all four receipts. Export **Receipt CSV** and **Invoice CSV** from Overview to compare the totals.

**11 XLM received = 10 XLM allocated + 1 XLM requiring review.** Zero outstanding. Zero unexplained.

## How matching works

Matchline uses [Stellar muxed contract addresses (CAP-84)](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md). Each invoice has a W-address that combines a shared receiver for the asset with a unique 64-bit invoice ID.

The Stellar Asset Contract credits the receiver and includes the ID in the transfer event’s `to_muxed_id` field. Matchline checks the transaction status, asset, destination, invoice ID and ledger before applying the credited amount. It stores each event in a journal so balances can be rebuilt without counting a payment twice.

The [recorded evidence](evidence/reconciliation-release.json) includes the receiver, transaction hashes, event IDs and balance checkpoints for the four payments in the walkthrough.

### Settlement and limitations

The replay uses Stellar CLI payments. Separate Varial tests covered checkout and collection for [XLM](https://stellar.expert/explorer/testnet/tx/445a875e63aaa00f6c620dee30194485d862a7079b953d429362bf768b1ed88c) and [USDC](https://stellar.expert/explorer/testnet/tx/206920d3183963fa1540b42bd5c5910445968732360c136aed69d096b83af8e7).

Only the designated owner can collect funds. Collection moves the receiver’s entire balance for that asset, including unmatched payments. Matchline cannot spend funds, reassign receipts or issue refunds. The contracts have not been audited for production.

## Getting started

Use Node.js 24 and npm. The app uses SQLite and starts without a build step.

```sh
git clone https://github.com/Ololadestephen/Matchline.git
cd Matchline
npm ci --ignore-scripts
npm start
```

Open [the local demo](http://127.0.0.1:4175/demo) to explore the recorded payments, or [start a workspace](http://127.0.0.1:4175/) to create your own invoices. Workspace data is stored in `merchants.sqlite` by default.

### Project structure

| Directory | Contents |
| --- | --- |
| [platform/](platform/) | Node.js and TypeScript server, SQLite storage, browser UI and wallet integration |
| [reconciliation/](reconciliation/) | Stellar event ingestion and payment matching |
| [settlement/](settlement/) | Rust and Soroban receiver contract |
| [evidence/](evidence/) | Recorded Testnet transactions and reconciliation data |
| [deploy/](deploy/) | Linux service, backup and HTTPS proxy templates |

### Verification

| Command | What it checks |
| --- | --- |
| `npm run check` | TypeScript, JavaScript syntax and automated tests |
| `npm run verify:integrity` | Independent balance reconstruction and duplicate-event handling |
| `npm run release` | App checks, Chrome browser tests and offline evidence verification |
| `npm run verify:live` | Recorded payments against Testnet RPC while the ledgers remain available |
| `cargo test --workspace --locked` | Contract tests with the Rust toolchain |

### Optional analytics

Export `POSTHOG_PROJECT_TOKEN` (public project token only) and `POSTHOG_REGION` (`us` or `eu`) before starting the server. Without both, analytics stays off. Visitors can opt in or change their choice under **Analytics preferences**. Checkout pages are excluded.

PostHog receives random browser and session IDs, device category, a coarse traffic source and selected usage events. It can infer location from the request IP. Matchline sends no form data, wallet addresses, transaction details or checkout links. For campaign attribution, use `?utm_source=x`, `github`, `youtube` or `dorahacks`.

## Deployment

1. Configure the [service and proxy templates](deploy/) using [.env.example](.env.example). Install dependencies with `npm ci --omit=dev --ignore-scripts`.
2. Set `DATABASE_PATH` to persistent storage outside the release. Run `npm run db -- init` only on first installation.
3. Before upgrades, run `npm run db -- check` and `npm run db -- backup /var/backups/matchline`. Switch releases, restart Matchline and verify `/healthz` and `/demo`.

## Stellar Hacks submission

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules). Include the tested commit, [interactive demo](https://matchline.heclab.xyz/demo), [video walkthrough](https://youtu.be/x-2qdyykr7g) and [Testnet evidence](evidence/reconciliation-release.json) with the submission. Check that reviewers can open each link while signed out.

## Credits and license

Meter inspired the visual design. The interface uses Afacad Flux and IBM Plex Sans. AI assisted with development and testing. The video uses Kokoro narration and an original score generated with OpenAI Sound.

Matchline is released under the [MIT License](LICENSE).
