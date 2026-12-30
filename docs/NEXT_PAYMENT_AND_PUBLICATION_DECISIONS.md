# Payment step: decisions and open questions

**Status:** decided and built on 25 December 2026; the rules now live in `AGENTS.md` §3.7 and Rule 14. The owner chose:

- pay **after acceptance**, through **Razorpay**, in **rupees only**;
- an unpaid paper **stops until paid or waived** (an administrator waives with a recorded reason);
- one flat fee **per journal**, set by an administrator; empty means free;
- a **separate payment record**, not a new paper status (the design choice below).

**Still open** (not built): GST and invoices (§4, §7), refunds inside the system (they are made in the Razorpay
dashboard), overseas cards, partial discounts, payment deadlines and reminders. The rest of this page is the original
list of questions, kept for those.

Please answer each question. "Suggested" is only a starting point for you to accept or change. Questions about tax,
invoices and contracts should be confirmed with your accountant or lawyer.

## 1. Fee model and amount

1. Do you charge at all? An article processing charge (APC) on acceptance, a submission fee, or nothing?
   *Suggested: an APC on accepted papers only, never a submission fee.*
2. One flat amount, or different amounts (article type, author's country, society members, page count)?
3. Which amount and which currencies? Who absorbs exchange-rate differences and bank or gateway charges?
4. Which fee applies if you change the price: the one shown at submission, or at acceptance?
5. Where will the fee and waiver policy be published before authors submit?

## 2. Payment provider

6. Razorpay, Stripe, another provider, bank transfer only, or a combination?
   Check each provider's current terms for your country, your legal entity and international cards.
7. Who is the legal entity receiving the money, and is its merchant account approved?
8. Do some payers (universities, funders) need to pay by invoice and bank transfer? Who confirms those, and how?
9. Who may pay: only the corresponding author, any co-author, or an institution with a payment link?

## 3. When payment is requested

10. At acceptance, after a revision is accepted, or later (for example after proofs)?
    *Suggested: only after the final `ACCEPT` decision.*
11. How long does the author have to pay? How many reminders, and what happens at the deadline
    (stay waiting, or be withdrawn by an editor)?
12. May production work (copy-editing, DOI, volume and issue) start before payment arrives?
13. Editorial independence: confirm that evaluators never see anything about payment, and that editors decide
    without knowing whether an author can or will pay. May the deciding editor see payment status at all?

## 4. Invoices and receipts

14. Is an invoice needed when payment is requested, a receipt when it arrives, or both?
15. What must they show (legal name, address, tax numbers, purchase-order number, paper ID)? What numbering series?
16. Does the system generate them, or the provider, or your accounting software?
17. How long must they be kept, and who may download them?

## 5. Waivers, discounts and refunds

18. Who qualifies for a full or partial waiver (country list, hardship, invited papers, editors' own papers)?
19. Who approves a waiver, is a written reason required, and can an author ask before submitting?
20. When is a refund due: withdrawal before publication, a failure on the journal's side, retraction, double payment?
    Full or partial, and within how many days? Who approves it?
21. What happens when a payment fails, is disputed or is charged back after publication?

## 6. Unpaid accepted papers

22. Do unpaid accepted papers stay **out of the public archive** until paid or waived?
    *Suggested: yes.* (Today nothing is public until an administrator publishes it.)
23. If an accepted paper is never paid for: does it stay accepted, or lapse? May the author take it elsewhere?
24. May an editor publish an unpaid paper as an exception? If so, who, with what recorded reason?

## 7. Tax / GST

25. Is the receiving entity registered for GST (or VAT)? In which country and state?
26. Is the fee shown with tax included, or is tax added?
27. How are authors outside your country treated, and what must invoices to them say?
28. Do institutional payers deduct tax at source, and how is a short payment reconciled?
29. Which tax details must be collected from the payer?

## Status flow first proposed (not used)

```text
DECISION_PENDING ──ACCEPT──▶ ACCEPTED ──fee requested──▶ AWAITING_PAYMENT
                                                              │
                                   payment confirmed, or waiver recorded
                                                              ▼
                                                        IN_PRODUCTION ──▶ PUBLISHED
```

- **No automatic publishing.** Payment only opens the way to production. An administrator still publishes.
- A payment counts only when the **server** has verified it with the provider (a signed webhook or a server-side
  check), never because the author's browser says it succeeded. Each confirmation must be safe to receive twice.
- A waiver is recorded with who approved it and why, and moves the paper on in the same way as a payment.
- Card and bank details stay with the provider; this system would store only references, amounts and states.
- Every fee request, payment, waiver, refund and exception is written to the audit log.
- To decide: where a paper goes from `AWAITING_PAYMENT` if the decision is overridden or the author withdraws.

**One design choice to settle first.** Instead of a new paper status, the paper could stay `ACCEPTED` while a separate
payment record holds `REQUESTED / PAID / WAIVED / REFUNDED`, and "Move to production" would require `PAID` or `WAIVED`.
This keeps money apart from the editorial lifecycle, which suits the project's rule of separate status categories,
and it handles refunds without moving the paper backwards. A new `AWAITING_PAYMENT` status is easier to see in lists.

## What building the proposed status would touch

- `AGENTS.md`: Rule 14 and the paper lifecycle (§5.1) must be changed first, with your approval.
- The database: a trigger currently allows `IN_PRODUCTION` **only from** `ACCEPTED`, so it needs a new migration.
- The status rules in the API, the admin Submissions stage groups and counts, status badges, the author's view,
  notifications and e-mails, and all related tests.
