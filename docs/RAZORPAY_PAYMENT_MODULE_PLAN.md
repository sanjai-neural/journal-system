# Razorpay payment module: plan for review

**Status:** approved on 26 December 2026 with the recommended choices in §10. Phase 1 is built locally and not released.
The webhook secret and address moved to phase 2, and the receipt details to phase 3, because nothing uses them before
then. The sections below are the plan as approved, so "today" means before phase 1.

Phase 2 is built locally and not released. On 26 December 2026 the owner added one requirement that changes §3.4 and §4.1:
after a confirmed payment, publication is **Automatic** or **Manual**, and a paid paper gets its own status,
`PAID_AWAITING_PUBLICATION`. The rules are in `AGENTS.md` §3.7. It also differs from the plan in these points: the paper's
own endpoints are kept (`/papers/:paperId/payment`), a webhook message is settled before it is answered (a repeat is
harmless), and only `payment.captured` and `order.paid` are needed until refunds exist (phase 3).

## 1. Summary

A first version of payments is already live but switched off: one fee per journal, paid after acceptance through a
Razorpay payment link, with an administrator waiver. This plan **extends** that version. It does not start again.

| Requirement                               | Today                                         | Plan                                                                         |
| ----------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| Credentials in the admin dashboard        | No. Two values in hPanel                      | Encrypted in the database, one set for Test and one for Live                 |
| Test / Live mode, on / off                | Decided by which key is in hPanel             | Two controls in the admin dashboard                                          |
| Webhook settings                          | No webhook                                    | One address and one secret per mode                                          |
| Pricing: research articles                | One fee per journal                           | Kept, plus an optional price per article type                                |
| Pricing: conference papers                | None                                          | One fee per conference                                                       |
| Pricing: book packages                    | **The system has no books at all**            | Package price list, plus a small approved-book record (§3.3)                 |
| Checkout after approval                   | Yes, for journal papers                       | Same rule for all three                                                      |
| Server-side orders and signature checks   | Payment links, checked by asking Razorpay     | Razorpay Orders with signature checks, **and** still asking Razorpay         |
| Duplicate-payment protection              | Yes, for links                                | Extended to orders, webhooks, refunds and late payments                      |
| Transaction dashboard                     | A simple list of the newest 200               | Search, filters, totals, details, CSV export                                 |
| Receipts                                  | None                                          | Numbered PDF receipts                                                        |
| Refunds                                   | Only in Razorpay's own dashboard              | Full or partial, from the admin dashboard                                    |
| Audit log                                 | Yes                                           | Extended to every new action                                                 |

## 2. What the inspection found

### 2.1 Reused as it is

- `PaperStatusService.transition` is the single place where a submitted paper changes status, including conference
  papers. Fees are already requested there on `ACCEPTED` and checked before `IN_PRODUCTION` and `PUBLISHED`. A database
  trigger (`trg_guard_paper_fee_settled`) backs the check.
- Recent two-factor confirmation (`requireRecentStepUp`), the append-only audit log, notifications, e-mails, the PDF
  library, the CSV export helper and AES-256-GCM encryption (used for two-factor secrets) already exist.
- The release sweep already runs in the background and can look for missed payments.
- `PaperPayment` held no rows in production when checked on 26 December 2026, so the change carries little data risk.

### 2.2 Gaps in the current version to fix first

1. **A fee stays payable after the paper leaves acceptance.** If an editor overrides an acceptance or a withdrawal is
   approved, the open payment link is not cancelled. The author could still pay for up to 24 hours.
2. **A test payment counts as real.** A fee paid with a test key is marked as a test, but it still lets the paper move
   to production.
3. **A paid fee has no way back.** If a paid paper is later withdrawn or rejected, the system cannot record a refund.

None of these can happen today, because no keys and no fee are set.

### 2.3 Limits that shape the plan

- **Conference papers stop at `ACCEPTED`.** Camera-ready and proceedings (phases C4 and C5) are not built. A conference
  fee can be collected, but there is no later step for it to unlock yet.
- **Peer-reviewed papers have no article type.** Only direct publication sets one. Papers without a type therefore use
  the journal's standard fee.
- **`AGENTS.md` §3.7 currently says** the keys exist only in environment variables, conference papers have no fee, and
  refunds are not recorded. Each of these changes needs the owner's approval (§10).

## 3. When each payment becomes due

### 3.1 Journal articles (unchanged)

```text
Editor accepts (after review, or directly) -> fee requested -> author pays, or admin waives
   -> paper can move to production -> admin publishes
```

### 3.2 Conference papers

```text
Decisions recorded (secret) -> chair releases all decisions -> accepted papers get a fee -> author pays
```

The fee is created only at the batch release, in the same transaction. Nothing about payment can reveal a decision
early. The fee is due immediately but blocks nothing until phase C4 exists. C4 must then require it to be settled.

### 3.3 Books

No book submission, review or publishing exists. The recommended small version is:

```text
Editor agrees the book outside the system -> admin records it (title, author account, package) and approves it
   -> author pays -> admin sees "Paid"
```

A full book workflow (upload, review, ISBN, publishing) is a separate project, larger than this payment module.

### 3.4 Rules for every payment

- Payment is never asked for at submission, and it never publishes anything by itself.
- The amount is fixed when the fee is requested. Later price changes do not affect it.
- No price means free. Papers accepted while there was no price are never charged.
- Evaluators and public pages never see payment information.
- An administrator cannot waive or refund a fee for their own paper or book.

## 4. Architecture

```mermaid
sequenceDiagram
    participant A as Author's browser
    participant S as Journal server
    participant R as Razorpay
    A->>S: Pay (fee id only, never an amount)
    S->>S: Check owner, stage and amount; lock the fee
    S->>R: Create order
    R-->>S: Order id
    S-->>A: Order id and public key id
    A->>R: Pay in Razorpay's window
    R-->>A: Payment id and signature
    A->>S: Send them for checking
    R->>S: Webhook (signed), even if the browser closed
    S->>S: Check signature
    S->>R: Is this order really paid, and how much?
    R-->>S: Yes, with amount
    S->>S: Mark paid once, create receipt, write audit log
```

**One settlement function, three triggers.** The browser's return, the webhook and the background check all call the
same `settle(orderId)`. A valid signature only *starts* it. The server then asks Razorpay directly and compares order,
amount, currency and captured status before marking anything paid. This keeps today's rule that nothing a browser
reports is trusted.

**Payment links are replaced by Razorpay Orders and Standard Checkout**, because the requirement asks for orders and
signatures. Card and bank details still go only to Razorpay.

### 4.1 Payment states

| From                    | To          | When                                                                       |
| ----------------------- | ----------- | -------------------------------------------------------------------------- |
| (none)                  | `REQUESTED` | Paper accepted, conference decisions released, or book approved            |
| `REQUESTED`             | `PAID`      | Razorpay confirms the full amount                                          |
| `REQUESTED`, `REFUNDED` | `WAIVED`    | Administrator waives, with a reason                                        |
| `REQUESTED`             | `CANCELLED` | The paper is withdrawn, or its acceptance is overridden                    |
| `PAID`                  | `REFUNDED`  | The full amount has been refunded                                          |
| `CANCELLED`, `REFUNDED` | `REQUESTED` | The paper is accepted again (same amount)                                  |
| `PAID` (test only)      | `REQUESTED` | Switching to Live mode, if the paper has not entered production            |

- Only `PAID` and `WAIVED` count as settled. A partial refund leaves the fee `PAID` and records the refunded amount.
- While a withdrawal request is waiting for an answer, checkout is paused but the fee is kept.
- Paper statuses do not change. Payment stays a separate record, as decided earlier.

### 4.2 On / off and Test / Live

- **Off** means checkout is paused: authors see that online payment is temporarily unavailable. Fees already due stay
  due, and new acceptances still create fees. To make publishing free, clear the price.
- **Test** shows a clear "Test mode, no real money" notice to administrators and authors.
- **Switching to Live** requires working Live keys, a Live webhook secret, a two-factor confirmation and typing `LIVE`.
- Each payment attempt remembers its mode, so a later switch never mixes test and real payments.

## 5. Database changes

No table, column or record is removed, so the version running during a deployment keeps working. One check on
`PaperPayment` must be replaced, because it only accepts a payment made through a payment link. Amounts stay in whole
rupees.

**Changed tables**

| Table          | Change                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PaperPayment` | `paperId` becomes optional; add `bookOrderId`, `payerUserId`, `description`, `refundedInr`, `cancelledAt`. A check requires exactly one of paper or book. Keeps its name   |
| `Conference`   | Add `publicationFeeInr` (empty means free)                                                                                                                                |
| Enum           | `PaymentStatus` gains `CANCELLED` and `REFUNDED`, in its own earlier migration                                                                                            |
| Fee trigger    | Blocks production unless the fee is `PAID` or `WAIVED`                                                                                                                    |

`Journal.publicationFeeInr` stays as the standard article fee.

**New tables**

| Table                  | Holds                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PaymentSettings`      | One row: on/off, active mode, receipt details (legal name, address, optional GSTIN), version                                                                   |
| `PaymentCredential`    | One row per mode: key ID, encrypted key secret, encrypted webhook secret, last successful check, last webhook received, who changed it                         |
| `JournalArticleFee`    | Journal, article type, amount. Zero means that type is free                                                                                                    |
| `BookPackage`          | Name, description, amount, active or not                                                                                                                       |
| `BookOrder`            | Code, title, author account, package, who approved it and when, cancelled or not                                                                               |
| `PaymentAttempt`       | One Razorpay order: fee, mode, order ID (unique), payment ID (unique), amount, state, method, paid time                                                        |
| `PaymentRefund`        | Attempt, amount, reason, who, idempotency key (unique), Razorpay refund ID (unique), `PENDING` / `PROCESSED` / `FAILED`                                         |
| `PaymentWebhookEvent`  | Razorpay event ID (unique per mode), type, order or payment ID, received and handled times, result. **Not** the full message, which holds personal details     |
| `PaymentReceipt`       | Unique number and a fixed copy of what the receipt says. A trigger refuses changes and deletion                                                                |

Payment records can never be deleted. Row Level Security must be confirmed on each new table after the production
migration, as before.

## 6. API endpoints

All paths are under `/api/v1`. Every request is validated with Zod. "2FA" means a two-factor confirmation within the last
five minutes.

**Author** (own payments only)

| Method and path                     | Purpose                                                             |
| ----------------------------------- | ------------------------------------------------------------------- |
| `GET /papers/:paperId/payment`      | Kept. Now also answers for conference papers                        |
| `GET /author/payments`              | All fees, including books                                           |
| `GET /author/payments/:id`          | One fee                                                             |
| `POST /author/payments/:id/order`   | Create the Razorpay order, or reuse the open one                    |
| `POST /author/payments/:id/verify`  | Check the signature, then settle                                    |
| `GET /author/payments/:id/receipt`  | Receipt PDF                                                         |

`POST /papers/:paperId/payment` (payment links) is removed.

**Razorpay**

| Method and path                            | Purpose                                                           |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `POST /webhooks/razorpay/:mode`            | `test` or `live`. No sign-in; protected by Razorpay's signature   |

**Admin**

| Method and path                                    | Purpose                                            | 2FA |
| -------------------------------------------------- | -------------------------------------------------- | --- |
| `GET /admin/payments`                              | List with search, filters and paging               |     |
| `GET /admin/payments/summary`                      | Received, due, waived, refunded                    |     |
| `GET /admin/payments/export`                       | CSV                                                | Yes |
| `GET /admin/payments/:id`                          | Attempts, refunds, receipt, history                |     |
| `POST /admin/payments/:id/check`                   | Ask Razorpay again now                             |     |
| `POST /admin/payments/:id/waive`                   | Waive, with a reason                               | Yes |
| `POST /admin/payments/:id/refunds`                 | Full or partial refund, with a reason              | Yes |
| `GET /admin/payments/:id/receipt`                  | Receipt PDF                                        |     |
| `GET /admin/payment-settings`                      | Settings. **Never** returns a secret               |     |
| `PUT /admin/payment-settings`                      | On/off, mode, receipt details                      | Yes |
| `PUT /admin/payment-settings/credentials/:mode`    | Add or replace keys and webhook secret             | Yes |
| `DELETE /admin/payment-settings/credentials/:mode` | Remove a set. Refused for the mode in use while on | Yes |
| `PUT /admin/journals/:id/article-fees`             | Prices per article type                            | Yes |
| `GET`, `POST`, `PATCH /admin/book-packages`        | Package price list                                 | Yes, to change |
| `GET`, `POST /admin/book-orders`                   | Record and approve a book                          |     |
| `POST /admin/book-orders/:id/cancel`               | Cancel an unpaid book order                        |     |

Journal and conference fees keep using the existing journal and conference edit screens and endpoints.

## 7. Screens

**Admin: a new "Payments" item in the side menu.** The Payments tab under Production moves here.

1. **Transactions:** totals for received, due, waived and refunded. Below them, a table with search and filters for
   status, type, mode and date. Test payments carry a badge and are never included in real totals.
2. **Transaction detail:** a timeline of request, attempts, payment and refunds, with Check now, Waive, Refund and
   Receipt.
3. **Prices:** journals with their article types, conferences and book packages on one page.
4. **Books:** approved books and their payment status.
5. **Settings:** on/off, Test/Live, two credential cards, the webhook address to copy with the events to tick, the time
   of the last webhook, and receipt details.

A saved secret is never shown again. The field shows "Saved on 26 Dec 2026" with a **Replace** button.

**Author**

- The paper page keeps its fee notice. **Pay** opens a checkout page with the title, what the fee is for and the amount.
- A new **Payments** page lists every fee, its status and its receipt.
- After paying, the page shows "Confirming your payment" until the server confirms it. It never claims success early.

**Evaluator:** no change.

## 8. Security

### 8.1 Credentials

- Encrypted with AES-256-GCM under a new `PAYMENT_ENCRYPTION_SECRET`, which exists only in hPanel. A copied database is
  then useless without it. Each secret is bound to its mode and purpose, so it cannot be swapped with another.
- If that value is missing or changed, payments pause and the rest of the site keeps working. The keys must then be
  entered again.
- Keys are checked against Razorpay before they are saved. A test key is refused in the Live card, and the reverse.
- Secrets are never returned by the API, written to logs or put in the audit log. Log redaction gains the new fields.
- Changing keys or mode sends a notice to every administrator, because it changes where the money goes.

### 8.2 Payments

| Risk                                       | Protection                                                                                                                    |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Changed amount in the browser              | The browser sends only the fee ID. The server sets the amount and compares it again after payment                             |
| False "paid" message                       | HMAC-SHA256 signature compared in constant time, using the server's own order ID, then confirmed with Razorpay                 |
| False webhook                              | Signature over the exact bytes received, before the message is read. Separate secret per mode                                 |
| Webhook sent twice or out of order         | Unique event ID, and settlement can run any number of times with the same result                                              |
| Double click or two tabs                   | Fee row is locked and the open order is reused. Razorpay allows only one successful payment per order                         |
| Paid twice through two orders              | The second payment is recorded, flagged to administrators and can be refunded. It is never hidden                             |
| Paid after withdrawal or rejection         | Recorded and flagged for refund. It does not revive the paper                                                                 |
| Refund sent twice                          | A pending refund is saved first, then sent with Razorpay's `X-Refund-Idempotency` key. Total can never exceed the amount paid |
| Someone else's payment or receipt          | Ownership checked on the server for every request                                                                             |
| Webhook not received                       | The background check asks Razorpay about open orders                                                                          |

### 8.3 Checkout page

Razorpay's checkout script is not allowed by the site's present security policy, which permits only its own scripts.
The policy will be widened **only for the checkout page**, which therefore loads as a full page. All other pages keep
the strict policy. Razorpay's documentation does not list the exact addresses to allow, so these must be found by
testing with every payment method. The site also isolates its windows
(`Cross-Origin-Opener-Policy: same-origin`), which may stop a bank's pop-up from reporting back, so that setting is tested
and, if needed, relaxed on the checkout page only.

### 8.4 Webhook details

- Razorpay expects an answer within 5 seconds, retries for 24 hours, then switches the webhook off. The server therefore
  saves the event, answers at once and settles afterwards. The background check picks up anything left unfinished.
- Events to subscribe to: `order.paid`, `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
- The route is placed before the general JSON reader so the original bytes are available, with a small size limit and
  its own rate limit.

### 8.5 Refunds and receipts

- Normal refunds take 5 to 7 working days. Razorpay does not allow them for payments older than 6 months, and it keeps
  its original transaction fee.
- A refund never unpublishes an article. A full refund before publication stops the paper until the fee is waived or
  requested again.
- Receipt numbers run in order for each Indian financial year, for example `AAS/2026-27/000001`. Test receipts have a
  separate series marked `TEST`.
- Receipt PDFs are produced when asked for, from the stored copy. No receipt files need to be kept on the server.
- A receipt is **not a GST tax invoice**. That needs an accountant's advice first (§10).

## 9. Phases

Each phase ends with tests, a report and a stop for approval. Existing Admin, Author and Evaluator tests must keep
passing in every phase.

| Phase                          | Contents                                                                                                                              | Finished when                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **1. Settings and safety**     | Update `AGENTS.md`; tables for settings and credentials; Settings screen; fix the first two gaps in §2.2                               | Keys can be saved and checked, no secret appears in any response, log or audit entry, and a cancelled fee cannot be paid       |
| **2. Checkout and webhooks**   | Orders, checkout page, signature checks, webhook, settlement, background check; remove payment links                                   | Pretend-server tests cover duplicates, wrong signatures, wrong amounts and closed browsers. Then real Razorpay **Test mode**  |
| **3. Transactions**            | Payments dashboard, receipts, refunds, CSV, author Payments page                                                                       | Full and partial test refunds agree with Razorpay's dashboard, and a refund sent twice moves money once                       |
| **4. Conference papers**       | Conference fee, created at batch release                                                                                               | A test proves nothing about payment is visible before release                                                                 |
| **5. Article types and books** | Prices per article type, book packages, book orders, Prices screen                                                                     | Each price type is charged correctly, and a changed price does not alter an existing fee                                      |
| **6. Go live**                 | Owner enters Live keys and webhook, one small real payment and refund made by the owner                                                 | Payment, receipt, refund and audit log all agree                                                                              |

Phase 6 can come straight after phase 3 if only journal fees are needed at first.

**Releasing a phase:** back up the production database, apply the migration, deploy, then check the site. If something
goes wrong, switch payments off in Settings and return to the previous version. The added tables can stay.

**Tests added:** signature checks with known values, encryption, every allowed and refused state change, simultaneous
payments and refunds against a real test database, access by each role, and the full author and admin journey in a
browser with the pretend Razorpay server.

## 10. Decisions needed

| # | Question                                                        | Recommended                                                                                                             |
| - | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1 | Keep Razorpay keys encrypted in the database, not in hPanel?     | **Yes**, as requested. One new secret goes in hPanel. This changes `AGENTS.md` §3.7                                      |
| 2 | How much book support?                                          | **The small version** in §3.3. Plan a full book workflow separately                                                     |
| 3 | When do conference authors pay?                                 | **After the chair releases the decisions**                                                                              |
| 4 | Are you registered for GST?                                     | Ask your accountant. Until then, prices are final amounts and the PDF is a simple receipt                               |
| 5 | Who may change keys and make refunds?                           | **Any administrator**, with two-factor confirmation. All administrators have equal rights today                         |
| 6 | Refund policy?                                                  | An administrator decides each case with a recorded reason. A written policy should be public before going live          |

## 11. Not included

Overseas cards and other currencies, discount codes, early-bird prices, prices by country, payment by instalments,
bank-transfer matching, automatic refunds, payment reminders, GST tax invoices, handling of card disputes inside the
system, and a separate finance role. Each can be added later without redoing this design.

## 12. Still unproven

- Nothing has yet been tried against the real Razorpay, in either mode.
- Whether Razorpay's webhooks reach the site through Hostinger without being blocked. Phase 2 tests this.
- Whether Razorpay has approved the account for live payments (KYC).

## 13. Sources

Razorpay documentation, read on 26 December 2026:
[checkout integration and signature](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/),
[webhook checks](https://razorpay.com/docs/webhooks/validate-test/),
[webhook practices](https://razorpay.com/docs/webhooks/best-practices/),
[orders](https://razorpay.com/docs/api/orders/),
[capture settings](https://razorpay.com/docs/payments/payments/capture-settings/),
[refund API](https://razorpay.com/docs/api/refunds/create-normal/),
[refunds](https://razorpay.com/docs/payments/refunds/),
[API keys](https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/).
