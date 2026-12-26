# Matchline

**Know what's paid. Account for every payment.**

Matchline helps freelancers and small agencies track Stellar invoices across installments and multiple wallets. Each invoice has a private checkout link. Payments update the right balance, and unmatched transfers stay visible for review.

[Try the demo](https://matchline.heclab.xyz/demo) · [Create a workspace](https://matchline.heclab.xyz/) · [Testnet evidence](evidence/reconciliation-release.json)

## 60-second walkthrough

Open the read-only demo and choose **Replay payments**. No account or wallet required.

1. Two clients owe 5 XLM each. Pine & Co. pays [3 XLM](https://stellar.expert/explorer/testnet/tx/21d632dbeee2f8b75eb9048e4aa06ca715bbfa70534cb138379140e52cf234fe) and [2 XLM](https://stellar.expert/explorer/testnet/tx/bcd9c5d4d10817231543bb909f34efdca35612f7e094c4059588f472afea6a88) from different wallets. Harbor Studio still owes 5 XLM.
2. Harbor Studio [pays in full](https://stellar.expert/explorer/testnet/tx/593f04d0f75ce51158153dd556d4446407f4cbcaf0c7a72d473303dd29277337). An [extra 1 XLM](https://matchline.heclab.xyz/demo#receipts/0027701280633917440-0000000000) has an unknown invoice ID. Neither balance changes on that last payment.
3. Select **Check** to replay all four receipts. Export **Receipt CSV** and **Invoice CSV** from Overview to compare the totals.

**11 XLM received = 10 XLM allocated + 1 XLM requiring review.** Zero outstanding. Zero unexplained.

## How it works

Each [Stellar W-address](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0084.md) combines a shared receiver with a unique invoice ID. Matchline verifies the confirmed transfer, asset, receiver and ID before crediting the invoice. A payment journal lets it rebuild balances without counting a transfer twice.

**Stellar Testnet only.** The replay uses recorded CLI payments. Separate Varial tests covered checkout and collection for [XLM](https://stellar.expert/explorer/testnet/tx/445a875e63aaa00f6c620dee30194485d862a7079b953d429362bf768b1ed88c) and [USDC](https://stellar.expert/explorer/testnet/tx/206920d3183963fa1540b42bd5c5910445968732360c136aed69d096b83af8e7). Only the fixed owner can collect the receiver’s full asset balance, including unmatched funds. Matchline cannot spend funds or issue refunds.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci --ignore-scripts
npm start
```

Open [localhost:4175/demo](http://127.0.0.1:4175/demo). Run `npm run release` with Chrome installed for tests, browser checks and offline evidence verification. Run `npm run verify:live` to compare the replay with Testnet while the ledgers remain available.

## Deployment

Use the [service and proxy templates](deploy/) and [.env.example](.env.example). Install production dependencies with `npm ci --omit=dev --ignore-scripts`. Keep SQLite on persistent storage outside the release. Export `DATABASE_PATH` and run `npm run db -- init` only for a new installation. Before upgrades, run `npm run db -- check` and `npm run db -- backup /var/backups/matchline`. Switch the release, restart Matchline and verify `/healthz` and `/demo`.

## Submission

For [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules), share the tested commit, demo and narrated video. Verify signed-out access and include the [receiver, transaction hashes and event IDs](evidence/reconciliation-release.json).

[MIT](LICENSE) · Built with Stellar, Soroban and Varial. Meter inspired the design. AI assisted development and testing. The video uses Kokoro narration and an OpenAI Sound score.
