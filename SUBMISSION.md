# Matchline | Stellar Hacks: Full Orbit

Two clients owe the same amount. Which invoice just cleared? Matchline gives each bill its own Stellar destination and shows what is still owed, without asking the payer to enter a memo.

## One-minute walkthrough

With Node 24 LTS and npm, run `npm ci --ignore-scripts` then `npm run demo`. The links below point to your local machine, not a hosted service. This is a replay of recorded testnet payments, not a new payment.

For the separate [multi-merchant platform](README.md#run-the-platform), stop the demo and run `npm start`. It opens an empty workspace after account creation. The platform's [Varial extension flow](README.md#browser-wallet-experimental) is experimental; all recorded testnet transactions were signed using the CLI. The following walkthrough applies only to the original demo.

1. **0-10s:** Open the [signed-out demo](http://127.0.0.1:4176/demo). A and B each request 5 test XLM.
2. **10-30s:** Compare A's invoice address with B's. Open B's receipt. Only B is paid in full.
3. **30-45s:** Expand Technical details. Match the decoded invoice ID to [B's captured transfer](evidence/receipt.json), then follow the explorer link.
4. **45-55s:** Inspect [C's receipt](evidence/receipt-c.json). It received 3 of 5 test XLM; 2 remain outstanding.
5. **55-60s:** Reload [the workbench](http://127.0.0.1:4175/) and check all three totals. [Restart and replay evidence](evidence/reconciliation-bc.json) shows each event counted once.

## Why Stellar

CAP-84 lets many W-addresses share one receiver contract. The native Stellar Asset Contract credits that receiver and emits the destination's 64-bit ID as `to_muxed_id`. Matchline allocates by that ID after checking the network, asset, payer, receiver, invoice boundary, amount and transaction status. SQLite commits transfers and checkpoints together.

- **Receiver:** [`CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN`](https://stellar.expert/explorer/testnet/contract/CBWPUOOH7RZWNX55JLJ55AAEODPQLZGRPVM2XLNS4LWGHMYK77FG76KN)
- **Invoice B — paid in full:** ledger `6248356`, event `0026836484673892352-0000000000`, transaction [`97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472`](https://stellar.expert/explorer/testnet/tx/97003ae9a5995b214b7ccfa0aa0dea2b201b436fc2b6acdfdd271b9b3fc6b472)
- **Invoice C — 3 of 5 test XLM:** ledger `6252161`, event `0026852827024388096-0000000000`, transaction [`0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22`](https://stellar.expert/explorer/testnet/tx/0e3d3fb59245e8b5f071c4355ac400773461cd223bf176649b58066f39639a22)

`npm run verify:receipts` compares both saved receipts with live testnet RPC while the network retains the history. `npm run verify:receipts -- --offline` checks the retained event data only and cannot independently prove network finality. See the [README](README.md#recorded-testnet-proof) for the full evidence list.

## USDC payment proof

In the [separate platform run](README.md#recorded-usdc-payments), three invoices each requested 5 test USDC. Bloom paid in full, Orbit paid 3 then 2, and Acme stayed unpaid. The merchant [collected 10 test USDC](evidence/usdc-payout.json) without changing any invoice balance. Restart and replay retained exactly three receipts and one payout. Run `npm run verify:usdc` for read-only testnet verification or add `-- --offline` to inspect the saved evidence.

## Can merchants collect?

Yes, on the platform's new receivers. In a [separate testnet run](README.md#two-merchant-settlement-check), two independent payers sent 5 test XLM each. Merchant one collected 5 while merchant two's 5 stayed in place. Merchant two then collected its own 5. Both receivers ended at zero. After restart, both paid invoices stayed paid and the equal-amount control stayed unpaid.

Run `npm run verify:settlement` for read-only RPC verification, or `npm run verify:settlement -- --offline` to inspect [archived evidence](evidence/settlement.json) without checking network finality. The historical demo receiver still cannot release funds.

## Release check

Tested revision `72d38ee` from a local clone with Node 24.10.0. No wallet, existing browser session or new transfer was used.

- `npm run check` passed TypeScript, browser script syntax and all 28 offline tests. Both receipt checks passed. Live RPC returned exactly two matching transfers in ledgers 6248353 through 6252161, both with `SUCCESS`.
- In separate Chrome sessions, the 1440px merchant view and 390px signed-out demo showed A awaiting, B paid and C partial. B's expanded receipt matched its transaction hash and invoice ID. C showed 2 test XLM outstanding. Reloading the merchant view preserved all three balances.
- The Rust test, formatting and Clippy checks passed. `stellar contract build` with CLI 30.0.1 produced a 358-byte receiver matching the [recorded deployment hash](README.md#recorded-testnet-proof).

This checks the original B and C payments. A [fresh-ID repeat](README.md#repeat-with-fresh-ids) requires a separate authorized testnet run.

## Scope and disclosure

- Target users are freelancers and small agencies. Demand is a hypothesis; no customer interviews or adoption claims are implied.
- The original demo uses native test XLM and a non-withdrawable receiver. Separate platform runs cover invoice matching and settlement for both XLM and USDC. All recorded transfers used Stellar CLI signing, not a browser extension.
- AI assistance was used for implementation, tests and documentation. No runtime AI determines payment status. Original SVG art; [dependency and font credits](README.md#credits).
