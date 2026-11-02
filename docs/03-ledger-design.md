# Ledger design

This is the part fintech clients actually care about. The rule is simple:

> **The ledger is the truth. Every balance, report and chart in the product is computed from it. Nothing is ever edited or deleted.**

An invoice's `status` and `amount_paid` columns are a **cache** for fast lists and filters. If they ever disagree with the ledger, the ledger wins and the cache is rebuilt. A built-in check proves they agree.

---

## 1. Plain-English version

Double-entry bookkeeping means every money event is recorded **twice**: once as where the money went (a debit) and once as where it came from (a credit). The two sides must always be equal. If they are not, something is wrong, and you know immediately rather than three months later.

An example. You invoice a client ₦100,000. Two things are true at that moment:

- The client now **owes** you ₦100,000 — that is an asset of yours, called **Accounts Receivable**.
- You have **earned** ₦100,000 — that is **Revenue**.

So we write both: debit Accounts Receivable ₦100,000, credit Revenue ₦100,000. They match, so the books balance. When the client pays, Accounts Receivable goes down and your Bank goes up — again, two sides, equal.

The value of doing it this way is that you cannot lose money silently. If a provider fee is forgotten, or a refund is recorded once instead of twice, the totals stop matching and the check fails.

---

## 2. Rules

1. **Money is an integer in the currency's minor unit.** Kobo for NGN, cents for USD. No floats, anywhere, ever — not in the database, not in the API, not in test fixtures. This matches naija-pay's `Money` type.
2. **Every journal entry balances, per currency.** `sum(debits) == sum(credits)` for each currency within the entry. A multi-currency entry balances in each currency independently.
3. **Journal lines are append-only.** Database triggers reject `UPDATE` and `DELETE` on `journal_lines` and `journal_entries`. Not a convention — enforced by Postgres.
4. **Corrections are reversals.** To undo entry `J-100`, post `J-101` with every line's debit and credit swapped, and `reverses_entry_id = J-100`. Then post the correct entry. The mistake stays visible. That is the point.
5. **Every entry names its cause.** `source_type` and `source_id` point at the invoice, payment, refund, credit note or settlement that caused it, so every number is traceable to a business event.
6. **Every entry is idempotent.** An entry carries a unique `idempotency_key` derived from its cause (for example `payment:{paymentId}:captured`). Replaying the same webhook twenty times produces one entry.

---

## 3. Chart of accounts

Each business gets its own chart, created when the workspace is created. `normal_balance` tells us which direction increases the account.

| Code | Account                | Type      | Normal balance | What it means                                                                                                 |
| ---- | ---------------------- | --------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| 1000 | Bank                   | Asset     | Debit          | Money that has actually landed in the business's bank account.                                                |
| 1100 | Provider Clearing      | Asset     | Debit          | Money the provider has collected but not yet paid out. One sub-account per provider connection.               |
| 1200 | Accounts Receivable    | Asset     | Debit          | What clients owe.                                                                                             |
| 1300 | WHT Receivable         | Asset     | Debit          | Withholding tax a client deducted and will remit to FIRS on the business's behalf. A tax credit, so an asset. |
| 1400 | Cash                   | Asset     | Debit          | Offline/cash payments marked as paid manually.                                                                |
| 2000 | VAT Payable            | Liability | Credit         | VAT collected on behalf of FIRS. Not the business's money.                                                    |
| 2100 | Customer Credits       | Liability | Credit         | Overpayments and unused credit notes — owed back to the client.                                               |
| 2200 | Customer Deposits      | Liability | Credit         | Money taken before the work is invoiced (unearned).                                                           |
| 3000 | Opening Balance Equity | Equity    | Credit         | Used only when importing historical balances.                                                                 |
| 4000 | Revenue                | Income    | Credit         | Earned income.                                                                                                |
| 4100 | Late Fees              | Income    | Credit         |                                                                                                               |
| 4900 | FX Gain                | Income    | Credit         |                                                                                                               |
| 5000 | Provider Fees          | Expense   | Debit          | Paystack/Flutterwave charges.                                                                                 |
| 5100 | Bad Debt               | Expense   | Debit          | Written-off invoices.                                                                                         |
| 5900 | FX Loss                | Expense   | Debit          |                                                                                                               |

---

## 4. Worked examples

All amounts shown in naira for readability; stored as kobo. Paystack's NGN card fee is **1.5% + ₦100, with the ₦100 waived below ₦2,500 and the total capped at ₦2,000** — confirm current rates before go-live, and note that fees come from the provider's own response, never from our own calculation.

### Example A — Simple invoice paid by card

A freelance designer invoices ₦250,000 for a brand identity. VAT 7.5% = ₦18,750. Invoice total **₦268,750**.

**A1. Invoice issued**

| Account                  | Debit          | Credit         |
| ------------------------ | -------------- | -------------- |
| 1200 Accounts Receivable | 268,750.00     |                |
| 4000 Revenue             |                | 250,000.00     |
| 2000 VAT Payable         |                | 18,750.00      |
|                          | **268,750.00** | **268,750.00** |

**A2. Client pays by card.** Fee: 1.5% of 268,750 = 4,031.25, + 100 = 4,131.25, above the ₦2,000 cap → **fee ₦2,000**. Provider holds 268,750 − 2,000 = **266,750**.

| Account                  | Debit          | Credit         |
| ------------------------ | -------------- | -------------- |
| 1100 Provider Clearing   | 266,750.00     |                |
| 5000 Provider Fees       | 2,000.00       |                |
| 1200 Accounts Receivable |                | 268,750.00     |
|                          | **268,750.00** | **268,750.00** |

Accounts Receivable is now zero. The invoice is paid.

**A3. Paystack settles to the bank (T+1)**

| Account                | Debit          | Credit         |
| ---------------------- | -------------- | -------------- |
| 1000 Bank              | 266,750.00     |                |
| 1100 Provider Clearing |                | 266,750.00     |
|                        | **266,750.00** | **266,750.00** |

**Resulting balances**

| Account                  | Balance       |
| ------------------------ | ------------- |
| 1000 Bank                | 266,750.00 Dr |
| 1100 Provider Clearing   | 0             |
| 1200 Accounts Receivable | 0             |
| 5000 Provider Fees       | 2,000.00 Dr   |
| 4000 Revenue             | 250,000.00 Cr |
| 2000 VAT Payable         | 18,750.00 Cr  |

Debits 268,750.00 = Credits 268,750.00. The books balance, and the designer can see she earned ₦250,000, owes FIRS ₦18,750, and paid ₦2,000 in fees.

### Example B — B2B invoice with withholding tax

This is the Nigerian case most invoicing tools get wrong. Same ₦268,750 invoice, but the client is a company that must withhold **5% WHT on the ₦250,000 fee = ₦12,500**, remit it to FIRS, and pay the designer only **₦256,250** — then issue a WHT credit note.

The designer has _not_ lost ₦12,500. She has a tax credit for it. Recording it as a discount or a fee would be wrong and would misstate her income.

**B1. Invoice issued** — identical to A1.

**B2. Client pays ₦256,250 by bank transfer.** Transfer fee capped at ₦2,000 → provider holds 254,250.

| Account                  | Debit          | Credit         |
| ------------------------ | -------------- | -------------- |
| 1100 Provider Clearing   | 254,250.00     |                |
| 5000 Provider Fees       | 2,000.00       |                |
| 1200 Accounts Receivable |                | 256,250.00     |
|                          | **256,250.00** | **256,250.00** |

**B3. WHT credit note recorded** (₦12,500 withheld on the designer's behalf)

| Account                  | Debit         | Credit        |
| ------------------------ | ------------- | ------------- |
| 1300 WHT Receivable      | 12,500.00     |               |
| 1200 Accounts Receivable |               | 12,500.00     |
|                          | **12,500.00** | **12,500.00** |

Accounts Receivable: 268,750 − 256,250 − 12,500 = **0**. The invoice is fully settled, revenue is still the full ₦250,000, and ₦12,500 sits in WHT Receivable for the accountant to claim. This is the correct treatment.

### Example C — Overpayment

Invoice ₦107,500. The client transfers **₦110,000**. Fee ₦2,000. Inflow rule `overpayment: "credit_full"`.

| Account                  | Debit          | Credit         |
| ------------------------ | -------------- | -------------- |
| 1100 Provider Clearing   | 108,000.00     |                |
| 5000 Provider Fees       | 2,000.00       |                |
| 1200 Accounts Receivable |                | 107,500.00     |
| 2100 Customer Credits    |                | 2,500.00       |
|                          | **110,000.00** | **110,000.00** |

The invoice closes, and the extra ₦2,500 becomes a visible liability — money owed back to the client, usable against their next invoice. It is never silently absorbed into revenue.

### Example D — Underpayment (part payment)

Same ₦107,500 invoice; the client pays ₦50,000 now. Fee ₦850 (1.5% of 50,000 = 750, + 100). Inflow rule `underpayment: "credit_partial"`.

| Account                  | Debit         | Credit        |
| ------------------------ | ------------- | ------------- |
| 1100 Provider Clearing   | 49,150.00     |               |
| 5000 Provider Fees       | 850.00        |               |
| 1200 Accounts Receivable |               | 50,000.00     |
|                          | **50,000.00** | **50,000.00** |

Accounts Receivable keeps a ₦57,500 balance. The invoice becomes `partially_paid`, and reminders continue for the remainder only.

### Example E — Credit note and refund

After Example A, the designer agrees to credit ₦50,000 of the work. Credit note: ₦50,000 + ₦3,750 VAT = **₦53,750**.

**E1. Credit note issued** — reverses revenue and the VAT liability

| Account                  | Debit         | Credit        |
| ------------------------ | ------------- | ------------- |
| 4000 Revenue             | 50,000.00     |               |
| 2000 VAT Payable         | 3,750.00      |               |
| 1200 Accounts Receivable |               | 53,750.00     |
|                          | **53,750.00** | **53,750.00** |

Accounts Receivable is now **₦53,750 credit** — the designer owes the client.

**E2. Refund paid through the provider**

| Account                  | Debit         | Credit        |
| ------------------------ | ------------- | ------------- |
| 1200 Accounts Receivable | 53,750.00     |               |
| 1100 Provider Clearing   |               | 53,750.00     |
|                          | **53,750.00** | **53,750.00** |

Accounts Receivable returns to zero; Revenue is correctly reduced to ₦200,000; VAT Payable to ₦15,000. Note the provider fee from A2 is **not** refunded — that is real and stays as an expense, which is exactly what happens in reality.

### Example F — Write-off

A ₦107,500 invoice is never going to be paid.

| Account                  | Debit          | Credit         |
| ------------------------ | -------------- | -------------- |
| 5100 Bad Debt            | 107,500.00     |                |
| 1200 Accounts Receivable |                | 107,500.00     |
|                          | **107,500.00** | **107,500.00** |

Revenue stays as originally earned, and the loss appears as an expense — not by deleting the invoice.

### Example G — Correcting a mistake

A fee was posted as ₦200 instead of ₦2,000 in entry `J-100`.

**G1. Reversal `J-101`**, `reverses_entry_id = J-100` — every line flipped:

| Account                  | Debit      | Credit     |
| ------------------------ | ---------- | ---------- |
| 1200 Accounts Receivable | 268,750.00 |            |
| 1100 Provider Clearing   |            | 268,550.00 |
| 5000 Provider Fees       |            | 200.00     |

**G2. Correct entry `J-102`** — as A2 should have been.

Net effect is correct, nothing was edited, and an auditor can see what happened and when. Three entries, full history.

### Example H — Foreign currency

A USD invoice of **$1,000.00** (100,000 cents), snapshot rate **1 USD = ₦1,580** stored on the invoice.

**H1. Invoice issued** — recorded in USD, with the NGN equivalent carried for reporting:

| Account                  | Debit    | Credit   | Currency |
| ------------------------ | -------- | -------- | -------- |
| 1200 Accounts Receivable | 1,000.00 |          | USD      |
| 4000 Revenue             |          | 1,000.00 | USD      |

**H2. Paid when the rate has moved to ₦1,600.** The USD side still balances exactly; the ₦20,000 difference in reporting value is posted to FX Gain in a separate NGN-denominated entry. The rule holds: **each entry balances in each currency it touches.** We never mix currencies inside one balancing check.

---

## 5. Invariants — what the built-in check proves

These run as property-based tests (via `fast-check`) and as a live `/health/ledger` endpoint plus an admin screen.

1. **Entry balance.** For every journal entry and every currency in it, `sum(debits) == sum(credits)`.
2. **Trial balance.** For every business and currency, the sum of all debits equals the sum of all credits across the entire ledger.
3. **Accounts Receivable agrees with invoices.** The 1200 balance equals `Σ (invoice.total − paid − credited − written_off)` over all non-draft, non-void invoices.
4. **Provider Clearing agrees with payments.** The 1100 balance per provider equals `Σ captured − fees − settled − refunded`.
5. **Immutability.** Attempting `UPDATE` or `DELETE` on `journal_lines` raises a database error. Tested directly.
6. **Idempotency.** Replaying any webhook payload N times produces exactly the same ledger as processing it once.
7. **No orphan entries.** Every entry resolves to an existing source record.
8. **Split exactness.** For any amount and any set of basis-point shares, the parts sum to exactly the whole (naija-pay's rule: the remainder goes to the main account).

The property tests are the interesting ones: generate a random sequence of a few hundred events — invoices, part payments, overpayments, refunds, credit notes, write-offs, settlements, reversals — apply them all, then assert invariants 1–4 still hold. That is the test that proves the ledger is actually correct, rather than correct on the five cases I happened to think of.

---

## 6. Concurrency

Two webhooks for the same invoice can arrive at the same moment. The rules:

- Ledger writes happen inside a **`SERIALIZABLE`** transaction, retried on serialization failure.
- The `idempotency_key` on `journal_entries` has a **unique index**, so a duplicate entry fails at the database rather than relying on application checks.
- Webhook events are claimed with `SELECT ... FOR UPDATE SKIP LOCKED`, so two workers never process the same inbox row.
- The invoice status cache is recomputed from the ledger inside the same transaction, never patched incrementally.
