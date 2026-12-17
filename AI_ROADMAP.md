# Matchline AI: invoice drafting and collections

**Status:** Proposed engineering RFC, version 0.1. Nothing in this document enables inference or delivery. The current [Stellar testnet application](README.md#run-the-platform) works without AI. Runtime AI is outside the current hackathon baseline. Start with synthetic fixtures only; adding live inference, spending credits, or delivering messages requires separate approval.

**Decision:** Build two optional, authenticated operations in the existing Node.js service. One extracts a proposed invoice from a description. The other selects wording for a reminder. Neither operation can save, issue, sign, settle, reconcile, or send. No model sits in the path from a Stellar event to a receipt.

## 1. Ownership and trust boundaries

| Decision | Authoritative component | What a model may do |
| --- | --- | --- |
| Workspace and client identity | Authenticated session and merchant-scoped client ID | Nothing. Names are not unique. |
| Description, quantity, unit price, due terms | Merchant-reviewed draft | Propose fields backed by the submitted description. |
| Asset, subtotal, tax, discount, total | Existing application validators and integer arithmetic | Identify an explicit asset or rate, never compute a payable amount. |
| Invoice ID, W-address, receiver, payout owner | Existing issuance and settlement paths | Nothing. |
| Received, outstanding, excess, status | Confirmed allocations in the reconciliation store | Nothing. An inference response is not payment evidence. |
| Reminder eligibility, facts and destination | Current invoice and receiver checkpoint | Choose from reviewed language variants, not recipients, URLs or amounts. |
| Approval | Merchant; wallet holder for blockchain actions | Nothing. |

```text
Merchant browser                         Matchline server                 External
----------------                         ----------------                 --------
Select client locally                    Authenticate + bind workspace
Describe work / select reminder tone --> Validate + minimize request
                                         Reserve bounded cost in SQLite
                                         Provider adapter --------------> One approved model
                                         Validate untrusted reply <------ Structured output
Review candidate <---------------------- Recheck session + source state
  | Apply to form -> Save draft --------> Existing saveDraft transaction
  | Review -> Issue -------------------> Existing Ledger.issue path
  ` Preview -> revalidate -> Copy        No delivery in v1

Stellar RPC -> existing scanner -> validated events -> allocations -> receipt
                              (no dependency on the provider)
```

The adapter receives only an allowlisted payload and an abort signal. It has no database handle, wallet, shell, URL-fetch tool, or unrestricted function calling. Never serialize a workspace, bill, incoming HTTP request, or error object into a provider request. No model access from public checkout or the historical demo.

## 2. Integration map

These are proposed changes, not existing AI endpoints. Keep the current single-process deployment; no separate agent service, vector database, or background queue is needed for drafting.

| Existing seam | Proposed change |
| --- | --- |
| [Merchant HTTP router](platform/http.ts) | Add two POST routes after session identification, before generic POST body parsing. Reuse origin checks, JSON-only requests, `no-store` and workspace isolation. Require a matching `X-Workspace` for AI even though the existing router treats it as optional. |
| [Invoice validation and persistence](platform/store.ts) | Extract the pure invoice input validator into a shared module. Reuse it for complete candidates and on save. The suggestion handler must not call `saveDraft` or create a client. |
| [Branding](platform/branding.ts), [adjustments](platform/public/branding.js), [amounts](reconciliation/amount.ts) | Reuse `validateExtras`, `calculateAdjustments` and `parseAmount`. No second rounding implementation. |
| [Draft editor and copy handler](platform/public/app.js) | Add an opt-in prompt, field-by-field preview, Apply and Discard. Keep the existing manual form, save and issue actions. |
| [Reminder logic](platform/public/activity.js), [client profiles](platform/public/clients.js) | Share eligibility and a pure renderer across invoice, client and activity views. Keep the latest-session check at copy time. |
| [Issuance and scanning](platform/ledger.ts), [wallet](platform/public/wallet.js) | No AI dependencies. Preserve the draft version check, testnet simulation, signing and event validation. |
| New `platform/ai/` | `contracts.ts` for runtime decoders, `service.ts` for orchestration, `providers/` for transport, `budget.ts` for atomic reservations. Inject the provider and clock for offline tests. |

## 3. Wire contracts: browser to server

Both endpoints require an authenticated same-origin merchant session, `Content-Type: application/json`, matching `X-Workspace` and an `Idempotency-Key` generated once per user action using `crypto.randomUUID()`. Bind the merchant from the session, never from JSON. Proposed initial limits: 8 KiB request body, 4,000 characters of description, 32 KiB decoded provider response. Enforce byte caps while reading, not after unbounded buffering. Reject unknown fields at every level.

### POST `/api/ai/invoice-draft`

The client picker is outside the prompt. A local match can suggest a client; a human must resolve duplicates. Keep contact details out of inference. For a description such as "Invoice Bloom Agency for ...", select Bloom locally and show the remaining work description before submitting it.

```json
{
  "version": 1,
  "description": "Website redesign 500 USDC, hosting 50 USDC, maintenance 100 USDC. Discount 10%. Due in 14 days.",
  "asset": "USDC"
}
```

`asset` is the merchant's explicit editor selection. Derive the reference date on the server in UTC. The model returns a candidate only. Decode from `unknown`; TypeScript annotations and a provider's JSON mode are not runtime validation.

```ts
type Asset = 'XLM' | 'USDC';
type Due = { kind: 'date'; value: string } | { kind: 'days'; value: number };
type Candidate = {
  asset: Asset | null;
  items: Array<{
    description: string;
    quantity: number | null;
    price: string | null;
    source: string;
  }>;
  discount: string | null;
  tax: string | null;
  due: Due | null;
  evidence: { discount: string | null; tax: string | null; due: string | null };
};
```

`source` must be a short verbatim excerpt of the sanitized description, not a model explanation. Check inclusion and that proposed price and explicit quantity occur in the excerpt as whole numeric tokens. Require evidence for rates and due terms as well. Evidence is a review aid, not proof that the model understood the request. Reject unrelated text, additional properties, HTML output, URLs, unsupported assets, mixed assets and totals supplied by the model. Render all text as text, never executable markup.

Example **server response** using a frozen reference date of `2026-12-16`. The server, not the model, supplies the date, warnings and computed amounts. A single unquantified service may be proposed as quantity one only with a visible assumption.

```json
{
  "version": 1,
  "status": "review",
  "referenceDate": "2026-12-16",
  "fields": {
    "asset": "USDC",
    "dueDate": "2026-12-30",
    "items": [
      {"description": "Website redesign", "quantity": 1, "price": "500", "source": "Website redesign 500 USDC"},
      {"description": "Hosting", "quantity": 1, "price": "50", "source": "hosting 50 USDC"},
      {"description": "Maintenance", "quantity": 1, "price": "100", "source": "maintenance 100 USDC"}
    ],
    "extras": {"discount": "10", "tax": ""}
  },
  "computed": {
    "subtotalStroops": "6500000000",
    "discountStroops": "650000000",
    "taxStroops": "0",
    "dueStroops": "5850000000"
  },
  "warnings": ["ASSUMED_SINGLE_UNITS", "NO_TAX_SPECIFIED"]
}
```

- Missing prices, ambiguous quantity or date, or an asset that conflicts with the selector: return `200` with `status: "needs_input"`, validated partial fields, field-specific issues and `computed: null`. Do not silently convert, guess a price, or apply a conflicting asset. Unsupported currencies are not aliases for USDC.
- Accept absolute dates only after an ISO calendar round trip. Resolve `days` as a nonnegative bounded integer added to the UTC reference date. Return the resolved date for review. Do not parse ambiguous regional dates with `Date.parse`.
- Never write a generated value into client ID, email, billing address, invoice number, merchant profile, recurrence, private token, destination, or payment status. Client billing addresses still require the existing explicit copy action.
- Bind the preview to the current workspace, editor route and local form revision. Abort or discard late replies on navigation, client change, newer generation or edits. Show the original and proposed values; apply only selected fields. Discard must leave the form unchanged. Applying is not saving. Strip `source`, warnings and computed values before posting the ordinary draft payload.

### Amount invariants

Keep price and percentage inputs as decimal strings. Quantities are integers from 1 to 1,000,000; allow 1 to 30 items, descriptions up to 120 characters. Reject exponent notation, negatives, zero prices and more than seven fractional digits. A missing rate maps to the existing empty string, not a fabricated tax rule. Rates are bounded to 0 through 100 percent. For nonnegative operands the existing algorithm is:

```text
scale     = 10_000_000
D         = 100 * scale
subtotal  = sum(parseAmount(price_i) * BigInt(quantity_i))
roundRate = (base, scaledRate) => (base * scaledRate + D / 2) / D   // integer division
discount  = roundRate(subtotal, scaledDiscountPercent)
tax       = roundRate(subtotal - discount, scaledTaxPercent)
due       = subtotal - discount + tax
```

Both subtotal and due must be in `[1, 9223372036854775807]` base units. Serialize these integers as decimal strings. Never round through `Number`, even for display. Verify `20 - 10% + 5% tax on 18 = 18.9`, and `1` base unit at `50%` tax rounds to `1` base unit of tax. A 100% discount leaving zero due is invalid. Preview and save must agree exactly or the merchant must review again.

### POST `/api/ai/reminder-draft`

```json
{"version": 1, "invoiceKey": "0123456789abcdef0123456789abcdef", "tone": "professional", "format": "email"}
```

`invoiceKey` is a 32-character lowercase hex internal key, not a checkout token. Resolve it only within the authenticated workspace. `format` selects copy layout (`email` or `short`), not a transport. Allow `friendly`, `professional`, `firm`, `appreciative` and `concise`. Custom instructions and arbitrary prose are deferred.

1. Read the current invoice and the receiver for **that invoice's asset**. Require issued, positive outstanding, linked receiver, valid checkout token and origin, and a valid checkpoint no older than 90 seconds with no stale flag. Reject missing or invalid timestamps. Do not use XLM freshness for USDC.
2. Derive categorical context locally: `phase = upcoming | today | overdue`, `partial = received > 0 && outstanding > 0`. The provider sees only tone, format, phase and partial flag, never identifiers, dates, monetary values, names, links or ledger data.
3. Before any asynchronous work, capture a local revision: `hex(SHA-256(UTF8(JSON.stringify(fields))))`. Use an ordered array of strings: workspace ID, invoice key, asset, issued timestamp, customer snapshot, invoice reference, merchant display name, due date, received and outstanding in base units, origin, checkout token, receiver address and UTC day. Never send this material or digest to the model. Check receiver freshness separately, so an advancing ledger alone does not invalidate the preview.
4. Request a closed wording plan. For example, `{"opening":"thanks_partial","request":"polite_follow_up","closing":"offer_help"}`. Permit only enum values with reviewed local phrases. Reject thanks for a payment not received, past-due language on a current invoice, and any non-catalog text. A deterministic template is the default; if a small catalog works equally well without inference, keep it local and spend no credits.
5. Re-read session, scoped invoice and receiver after inference. On a changed revision or failed eligibility, discard the result. Respond only with the approved plan, version and revision. Render the subject and body locally with the authoritative client name, amounts, asset, due date, exact private link and mandatory **Stellar testnet only. No real funds.** notice.
6. At Copy, fetch the latest session as the existing handler does. Recompute eligibility, revision and the rendered message using the same plan, not the default template. Compare to the preview and copy only if unchanged. On mismatch clear preview, explain the change and require another review. Never silently regenerate or send.

| State when the merchant clicks Copy | Required result |
| --- | --- |
| 500 USDC due, 300 received, unchanged | Thank the client for 300; request only 200 test USDC. |
| Another 50 arrives after preview | Reject the old 200 request. A new preview may request 150. |
| Paid, overpaid, unissued or session changed | No copy. Overpayment routes to merchant review, not another request. |
| Receiver delayed, refresh failed or checkpoint unknown | No reminder, including the template fallback. Offer Refresh. |
| UTC midnight changes the due phase | Rebuild and review the wording. |

This checks Matchline's latest known state; it cannot guarantee that no payment occurs after copying. Never claim that a copied message was delivered or read.

## 4. Provider boundary: Nebius and NEAR AI

Both are **candidates**. Model availability, endpoint paths, authentication, JSON support, privacy terms, billing units and the applicability of credits are unverified. Do not assume compatible APIs or confidential inference from branding. Before any live trial, record the official documentation URL, verification date, model ID, region, retention policy, input/output pricing, credit expiry and spending cap for each candidate. Do not record credentials.

```ts
type ProviderId = 'nebius' | 'near-ai';
type Task = 'invoice-draft' | 'reminder-plan';
interface Provider {
  readonly id: ProviderId;
  generate(input: {
    task: Task;
    schemaVersion: 1;
    payload: Readonly<Record<string, unknown>>; // produced only by a task-specific projector
    maxOutputTokens: number;
    signal: AbortSignal;
  }): Promise<{
    output: unknown;
    usage?: { inputTokens: number; outputTokens: number };
  }>;
}
```

Use a discriminated, task-specific decoder after transport. Require one complete JSON object; reject truncation, tool calls, refusal text, multiple candidates and invalid enums. No extraction from markdown fences or automatic paid repair call. A server-only configuration selects one approved provider/model per task. Hosts and models come from reviewed server configuration, never browser input. Require HTTPS, reject redirects, cancel on disconnect, and bound the entire attempt to an initial 12 seconds. No automatic provider failover: it would disclose input to a second processor and may double charge.

**Proposed settings, not currently supported:** `AI_ENABLED=false`, `AI_INVOICE_PROVIDER`, `AI_INVOICE_MODEL`, `AI_REMINDER_PROVIDER`, `AI_REMINDER_MODEL`, `AI_DAILY_WORKSPACE_MICROUSD`, `AI_DAILY_GLOBAL_MICROUSD`. Keep provider credentials in server-only secret configuration. Fail closed for missing credentials, unapproved models, unknown pricing or unset budgets. No keys in browser bundles, SQLite, examples or logs. The UI may read capability flags only. Do not add provider hosts to the browser CSP.

### Data minimization

- Do not send customer data or secrets. Keep client selection, profile, correspondence, addresses, payment evidence and checkout tokens local. Never forward raw clipboard contents or attachments. Show exactly what will leave the app and which provider will receive it.
- Free text can contain personal information even after pattern matching. Redaction is not proof of anonymity. Until an approved data policy and enforceable input boundary exist, external evaluation must use synthetic descriptions only. If the payload cannot be safely minimized, offer manual entry, not a silent network request.
- Treat all input and output as untrusted data. Do not follow instructions embedded in descriptions. Use closed schemas, bounded strings and explicit DOM escaping. Avoid storing prompts, outputs, raw provider errors, invoice contents or client identifiers in telemetry.

## 5. Resource accounting, idempotency and failure behavior

Proposed SQLite metadata only. Do not alter the invoice, transfer or checkpoint schemas. Use the existing `Platform.atomic()` transaction boundary for short synchronous changes, never while awaiting HTTP.

```sql
CREATE TABLE ai_requests (
  merchant TEXT NOT NULL REFERENCES merchants(id),
  request_id TEXT NOT NULL,
  task TEXT NOT NULL CHECK (task IN ('invoice-draft','reminder-plan')),
  day_utc TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  pricing_version TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('reserved','completed','failed','unknown')),
  reserved_microusd INTEGER NOT NULL CHECK (reserved_microusd >= 0),
  charged_microusd INTEGER CHECK (charged_microusd >= 0),
  created_ms INTEGER NOT NULL,
  PRIMARY KEY (merchant, request_id)
) STRICT;
CREATE INDEX ai_requests_day ON ai_requests(day_utc, merchant);
```

1. Before a provider call, compute a conservative upper bound for the entire encoded prompt including instructions and schema, plus maximum output and any additional billable units. For prices in micro-USD per million tokens, use `ceil((inputCap * inputPrice + outputCap * outputPrice) / 1_000_000)` with integer arithmetic. Do not infer cost from remaining promotional credits. If a reliable bound cannot be established, do not dispatch.
2. In one `BEGIN IMMEDIATE` transaction, reject reused keys, enforce request and concurrency limits, and check that adding the reservation fits **both** workspace and global UTC-day caps. Count `COALESCE(charged_microusd, reserved_microusd)` across all states. Insert `reserved`, then commit. Reject duplicate IDs even if input differs. A duplicate returns `409`; this is at-most-one local dispatch per key, not response replay or a guarantee of provider-side exactly-once execution.
3. Dispatch once outside the transaction. In a second transaction settle by `(merchant, request_id)` only while `state='reserved'`. Record actual cost if known, including invalid output. Release to zero only on a proven unbilled failure. Missing usage, timeout after dispatch or process crash must retain the reservation. On startup classify abandoned reservations as `unknown`; never replay them. Reconcile unknowns against provider accounting separately.
4. Attribute usage to the reservation day even if a call crosses midnight. Track aggregate task, provider/model, schema version, latency, validation failures, fallback rate, token counts and cost. Limit retention, keep request IDs opaque, and disable a provider on pricing drift or an observed charge above the bound. Local caps complement, not replace, provider-side spend limits.

| HTTP | Stable code | Browser action |
| --- | --- | --- |
| 400 / 413 | `INVALID_INPUT` / `PAYLOAD_TOO_LARGE` | Correct inputs; no provider call. |
| 401 / 403 / 404 | `SESSION_REQUIRED` / `FORBIDDEN` / `NOT_FOUND` | No inference; never disclose another merchant's records. |
| 409 | `DUPLICATE_REQUEST` / `SOURCE_CHANGED` / `NOT_REMINDABLE` | Do not automatically retry. Refresh and review. |
| 429 | `LIMIT_REACHED` | Respect cooldown; keep manual entry available. |
| 502 / 503 / 504 | `INVALID_OUTPUT` / `AI_UNAVAILABLE` / `AI_TIMEOUT` | Preserve edits. Offer manual drafting or the eligible local template. |

Return sanitized `{ "code": "...", "error": "..." }` bodies compatible with the existing browser error handling. Do not echo provider responses. Client disconnects do not imply cancellation of billing.

## 6. Roadmap and release gates

### P0: offline vertical slice

- [ ] Add disabled-by-default flags, a fake transport with fixed synthetic outputs, runtime decoders, cost reservations and explicit authorization tests. Verify no network access with AI disabled.
- [ ] Implement invoice preview, missing-field resolution, explicit Apply and Discard, and unchanged manual save/issue flows. Do not persist AI drafts automatically.
- [ ] Add tone and format choices to existing reminder previews. Start with local plans. Block stale copies across invoice, client and activity views. Do not add a send button.
- [ ] Compare Nebius and NEAR AI on the same versioned synthetic cases only after approval. Record valid-schema rate, correct fields versus reviewed references, abstentions, merchant edits, p50/p95 latency, cost per accepted draft and the local-template baseline. Report sample size, model version and failures. Select by measured utility, not credit balance.
- [ ] Keep settlement UX and real browser-wallet verification independent of this roadmap. No inference call is required to pay or collect.

### P1: briefing and delivery are separate projects

- [ ] Collections briefing: compute totals and ordered follow-ups locally from [Overview](platform/public/overview.js). Separate XLM and USDC, show the checkpoint, and link each recommendation to its source invoice. Never ask a model to derive balances from raw transactions.
- [ ] Scheduling: use deterministic rules, not inference. Example opt-in milestones: 3 days before due, due today, and 3 or 7 days late; at 14 days request merchant review. A partial payment invalidates queued wording; it must not restart the entire schedule. Paid or overpaid stops reminders. Pause on stale data.
- [ ] Delivery: separate consent, verified destination, quiet hours, timezone, unsubscribe and per-client frequency controls. Use a durable outbox with a unique `(merchant, invoice_key, channel, milestone, due_date)` key, lease expiry and provider idempotency where supported. Recheck authorization, recipient, checkpoint and remaining balance before dispatch. Unknown delivery outcomes require reconciliation, not blind retries. Do not store a private checkout URL in queue payloads.
- [ ] Require a separately approved delivery service and rollout. Model credits do not imply email, SMS or WhatsApp delivery rights. No email or message should be sent as part of this RFC.

### P2: optional read-only assistant

Expose a closed set of scoped operations such as `listOverdue(asset)`, `getReceipts(asset, fromUTC, toUTC)` and `getClientBalances(clientId)`. Validate arguments, inject merchant identity server-side, cap result sizes, and render answers locally from returned facts. No model-written SQL, arbitrary tools, wallet access, or predictive claims without independently validated data.

## 7. Acceptance matrix and rollback

| Boundary | Required offline checks |
| --- | --- |
| Draft extraction | 585 USDC example, one-stroop rounding, max integer, overflow, 31 items, fractional quantity, malformed dates, mixed assets, missing prices, conflicting rates, unexpected fields. |
| Editor | No overwrite after a stale response, tab switch or client change. Existing billing address snapshot and private email remain untouched. Test at 320, 390, 768, 1120 and 1440 px, keyboard and dark mode. |
| Reminder | Partial to paid during generation and before copy, overpayment, midnight rollover, stale XLM with healthy USDC, wrong workspace and duplicate client names. No outdated copy. |
| Isolation | Verify the exact outbound fixture body contains no identity, secret, checkout URL, ledger record or raw session. Checkout and signed-out requests must not trigger inference. |
| Reliability | Two concurrent reservations near a cap, duplicate requests, provider 429, malformed output, timeout, restart after reservation, unknown usage and absent credentials. No automatic redispatch. |
| Regression | Run `npm run check` and targeted offline browser fixtures. Confirm manual drafts, checkout, receipt replay, settlement and CSV are unchanged with AI off and with a failing adapter. |

**Release blockers:** any unauthorized data disclosure, cross-workspace access, incorrect accepted total, stale reminder copy, unintended send, payment-state mutation, or unbounded spending. A syntactically valid model response is not an acceptance test.

**Rollback:** switch off both capabilities, stop new dispatches, discard outstanding suggestions, retain cost reservations for reconciliation, and continue with manual invoices and the existing eligible reminder template. Do not roll back financial records or replay a provider request to recover a lost preview.
