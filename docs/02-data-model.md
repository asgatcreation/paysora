# Data model

Postgres (Neon) via Prisma 7.10.1. Conventions used throughout:

- Primary keys are **UUIDv7** (time-ordered, so they index well and sort by creation).
- Every money column is a **`BigInt` of minor units** plus a `currency` column. Never `Float`, never `Decimal` for money.
- Every business-scoped table carries `business_id` and is protected by a composite index starting with it. Tenant isolation is enforced in a Prisma middleware _and_ asserted in tests — never left to the caller remembering a `where` clause.
- `created_at`, `updated_at` on everything; `deleted_at` for soft deletes, except ledger tables, which are append-only.

---

## 1. Identity and workspaces

| Table              | Key columns                                                                                                                                                                                                  | Notes                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `users`            | `email` (unique), `name`, `email_verified_at`, `image`                                                                                                                                                       | Owned by Better Auth.                                            |
| `sessions`         | `user_id`, `token`, `expires_at`, `ip`, `user_agent`                                                                                                                                                         | Powers device management and "sign out everywhere".              |
| `accounts`         | `user_id`, `provider_id`, `account_id`                                                                                                                                                                       | Google sign-in and password credentials.                         |
| `verifications`    | `identifier`, `value`, `expires_at`                                                                                                                                                                          | One-time email codes.                                            |
| `two_factors`      | `user_id`, `secret` (encrypted), `backup_codes` (hashed)                                                                                                                                                     | TOTP.                                                            |
| `login_attempts`   | `email`, `ip`, `succeeded`, `created_at`                                                                                                                                                                     | Drives account lockout and rate limiting.                        |
| `businesses`       | `name`, `slug` (unique), `logo_key`, `brand_color`, `address`, `tin`, `vat_registered`, `vat_rate_bp`, `default_currency`, `invoice_number_format`, `default_payment_terms_days`, `signature_key`, `is_demo` | The workspace. `vat_rate_bp` in basis points (750 = 7.5%).       |
| `memberships`      | `user_id`, `business_id`, `role`, `status`                                                                                                                                                                   | Unique on (`user_id`, `business_id`). One user, many businesses. |
| `invitations`      | `business_id`, `email`, `role`, `token`, `expires_at`, `accepted_at`                                                                                                                                         |                                                                  |
| `onboarding_steps` | `business_id`, `step`, `completed_at`                                                                                                                                                                        | The checklist.                                                   |

**Roles** (`OWNER`, `ADMIN`, `ACCOUNTANT`, `STAFF`, `VIEWER`) are a fixed enum mapped to a permission matrix in `packages/shared`, so web and API cannot disagree. Key constraints, enforced in tests:

| Permission                   | Owner | Admin | Accountant | Staff | Viewer |
| ---------------------------- | ----- | ----- | ---------- | ----- | ------ |
| Connect/rotate provider keys | ✅    | ❌    | ❌         | ❌    | ❌     |
| Issue refunds                | ✅    | ❌    | ❌         | ❌    | ❌     |
| Manage team and roles        | ✅    | ✅    | ❌         | ❌    | ❌     |
| Create/send invoices         | ✅    | ✅    | ❌         | ✅    | ❌     |
| Void / write off             | ✅    | ✅    | ❌         | ❌    | ❌     |
| View reports and exports     | ✅    | ✅    | ✅         | ❌    | ✅     |
| View ledger / journal        | ✅    | ✅    | ✅         | ❌    | ❌     |
| Mark paid offline            | ✅    | ✅    | ❌         | ✅    | ❌     |

---

## 2. Provider connections (bring-your-own)

| Table                    | Key columns                                                                                                                                                                                                                   | Notes                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `provider_connections`   | `business_id`, `provider` (`PAYSTACK`/`FLUTTERWAVE`), `environment` (`TEST`/`LIVE`), `secret_key_ciphertext`, `public_key`, `encrypted_dek`, `key_fingerprint`, `status`, `verified_at`, `capabilities` (jsonb), `last_error` | Unique on (`business_id`, `provider`, `environment`). |
| `provider_key_rotations` | `connection_id`, `rotated_by`, `old_fingerprint`, `created_at`                                                                                                                                                                | Audit trail for key changes.                          |

**Envelope encryption.** A master key lives in the environment (`PAYFLOW_MASTER_KEY`, 32 bytes, base64). Each connection gets its own random 256-bit **data encryption key (DEK)**. The secret key is encrypted with AES-256-GCM under the DEK; the DEK is encrypted under the master key and stored as `encrypted_dek`. Rotating the master key means re-wrapping DEKs, not re-encrypting every secret.

The plaintext secret key is **never** returned by any API, never logged, and never rendered. The UI shows only `key_fingerprint` (a truncated SHA-256) and the last four characters. `verified_at` is set only after a live call to the provider succeeds, so a typo is caught at connect time rather than at first payment.

Only an `OWNER` may connect or rotate keys, and connecting a **live** key requires 2FA to be enabled on that owner's account.

---

## 3. Clients and catalogue

| Table             | Key columns                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clients`         | `business_id`, `name`, `type` (`INDIVIDUAL`/`COMPANY`), `phone`, `billing_address`, `currency`, `tin`, `wht_rate_bp`, `notes`, `tags[]`, `portal_token_hash` |
| `client_contacts` | `client_id`, `email`, `name`, `is_primary`, `receives_invoices`                                                                                              |
| `products`        | `business_id`, `name`, `description`, `unit`, `unit_price`, `currency`, `tax_rate_bp`, `sku`, `active`                                                       |
| `tax_rates`       | `business_id`, `name`, `rate_bp`, `kind` (`VAT`/`WHT`/`OTHER`), `is_default`                                                                                 |

`clients.wht_rate_bp` is why Example B in the ledger design works: a company client defaults to 5% withholding, an individual to zero.

---

## 4. Quotes, invoices, credit notes

| Table                      | Key columns                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `quotes`                   | `business_id`, `client_id`, `number`, `status` (`DRAFT`/`SENT`/`VIEWED`/`ACCEPTED`/`DECLINED`/`EXPIRED`), `valid_until`, `accepted_at`, `accepted_ip`, `converted_invoice_id`, totals                                                                                                                                                                                                      |
| `quote_lines`              | `quote_id`, `product_id`, `description`, `quantity`, `unit_price`, `discount_bp`, `tax_rate_bp`, `position`                                                                                                                                                                                                                                                                                |
| `invoices`                 | `business_id`, `client_id`, `number`, `kind` (`INVOICE`/`PROFORMA`), `status`, `issue_date`, `due_date`, `currency`, `fx_rate_snapshot`, `fx_rate_captured_at`, `subtotal`, `discount_total`, `tax_total`, `wht_total`, `shipping_total`, `total`, `amount_paid`, `amount_credited`, `amount_written_off`, `late_fee_policy`, `notes`, `terms`, `public_token`, `voided_at`, `void_reason` |
| `invoice_lines`            | as `quote_lines`                                                                                                                                                                                                                                                                                                                                                                           |
| `invoice_events`           | `invoice_id`, `type` (`CREATED`/`SENT`/`DELIVERED`/`OPENED`/`VIEWED`/`PAID`/`REMINDED`/`VOIDED`), `channel`, `metadata`, `occurred_at`                                                                                                                                                                                                                                                     |
| `credit_notes`             | `business_id`, `client_id`, `invoice_id`, `number`, `reason`, `status`, totals                                                                                                                                                                                                                                                                                                             |
| `credit_note_lines`        | mirrors `invoice_lines`                                                                                                                                                                                                                                                                                                                                                                    |
| `invoice_number_sequences` | `business_id`, `prefix`, `period`, `next_value`                                                                                                                                                                                                                                                                                                                                            | Unique on (`business_id`, `prefix`, `period`). Allocated inside the invoice transaction with a row lock, so `INV-2026-0001` can never be issued twice. |

`invoices.status` is the **cache** described in the ledger doc: `DRAFT`, `SENT`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `VOID`, `WRITTEN_OFF`. `amount_paid` and friends are recomputed from the ledger, never incremented ad hoc.

`public_token` is a high-entropy random string — the public invoice page is `/i/{public_token}`, unguessable, with no business or client ID in the URL.

---

## 5. Payments

| Table                    | Key columns                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `payments`               | `business_id`, `invoice_id`, `payment_link_id`, `subscription_id`, `client_id`, `provider_connection_id`, `reference` (unique per business), `provider_reference`, `status`, `channel`, `amount`, `amount_paid`, `fee`, `currency`, `paid_at`, `captured_at`, `verified_at`, `raw_provider_payload` (jsonb), `method` (`PROVIDER`/`OFFLINE`), `proof_document_id`, `marked_by` |
| `payment_attempts`       | `payment_id`, `status`, `provider_response`, `created_at`                                                                                                                                                                                                                                                                                                                      |
| `card_authorizations`    | `business_id`, `client_id`, `provider_connection_id`, `authorization_code`, `last4`, `bin`, `brand`, `exp_month`, `exp_year`, `bank`, `reusable`, `signature`                                                                                                                                                                                                                  | Tokens only. **No PAN, no CVV, ever.** |
| `virtual_accounts`       | `business_id`, `invoice_id`, `client_id`, `kind` (`STATIC`/`DYNAMIC`), `account_number`, `account_name`, `bank_name`, `bank_code`, `provider`, `status`, `expires_at`, `amount`                                                                                                                                                                                                |
| `refunds`                | `business_id`, `payment_id`, `credit_note_id`, `amount`, `status`, `provider_reference`, `reason`, `requested_by`, `processed_at`                                                                                                                                                                                                                                              |
| `disputes`               | `business_id`, `payment_id`, `provider_reference`, `status`, `amount`, `reason`, `due_at`, `resolved_at`, `evidence_document_id`                                                                                                                                                                                                                                               |
| `offline_payment_proofs` | `payment_id`, `document_id`, `uploaded_by`                                                                                                                                                                                                                                                                                                                                     |

`payments.status`: `PENDING`, `SUCCESSFUL`, `FAILED`, `ABANDONED`, `REVERSED` — matching naija-pay's `TransactionStatus` exactly, so no translation layer is needed.

`verified_at` is set only after a **server-side re-verification** against the provider API. A payment with `verified_at = null` never produces a ledger entry and never marks an invoice paid, no matter what a webhook claimed.

---

## 6. The ledger

| Table             | Key columns                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ledger_accounts` | `business_id`, `code`, `name`, `type` (`ASSET`/`LIABILITY`/`EQUITY`/`INCOME`/`EXPENSE`), `normal_balance`, `parent_id`, `provider_connection_id`       | Unique on (`business_id`, `code`). |
| `journal_entries` | `business_id`, `entry_number`, `description`, `occurred_at`, `source_type`, `source_id`, `idempotency_key` (unique), `reverses_entry_id`, `created_by` | **Append-only.**                   |
| `journal_lines`   | `entry_id`, `account_id`, `direction` (`DEBIT`/`CREDIT`), `amount` (BigInt, > 0), `currency`, `client_id`, `invoice_id`, `position`                    | **Append-only.**                   |

Guards, in migration SQL rather than application code:

- `CHECK (amount > 0)` — direction carries the sign, so there are no negative amounts to reason about.
- A deferred constraint trigger that rejects any entry whose debits and credits do not match, per currency, at `COMMIT`.
- `BEFORE UPDATE OR DELETE` triggers on both tables that `RAISE EXCEPTION`.
- `UNIQUE (business_id, idempotency_key)` on entries.

`client_id` and `invoice_id` on the line are denormalised on purpose: "income by client" and receivables ageing are then single-table aggregations instead of five joins.

Balances come from a materialized view `ledger_account_balances` refreshed on write, with the live query kept as the fallback and the two compared in tests.

---

## 7. Webhooks

### Incoming

| Table                  | Key columns                                                                                                                                                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webhook_inbox`        | `business_id`, `provider_connection_id`, `provider`, `provider_event_id`, `event_type`, `raw_body` (bytea), `headers` (jsonb), `signature_valid`, `signature_strength`, `received_at`, `status` (`RECEIVED`/`PROCESSING`/`PROCESSED`/`FAILED`/`DEAD`), `attempts`, `last_error`, `processed_at`, `locked_at`, `locked_by` |
| `webhook_dead_letters` | `inbox_id`, `failed_at`, `error`, `replayed_at`, `replayed_by`                                                                                                                                                                                                                                                            |

Unique on (`provider`, `provider_event_id`) — the database rejects a duplicate delivery outright.

The HTTP handler does four things and nothing else: read the **raw bytes**, verify the signature, `INSERT` into `webhook_inbox`, return `200`. Target under 50 ms. All real work happens in the worker, because Paystack retries anything slower than 30 seconds.

### Outgoing

| Table                | Key columns                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `webhook_endpoints`  | `business_id`, `url`, `secret`, `events[]`, `active`, `description`                                                               |
| `webhook_deliveries` | `endpoint_id`, `event_type`, `payload`, `status`, `attempts`, `response_status`, `response_body`, `next_retry_at`, `delivered_at` |

Signed the way Paystack signs ours — HMAC SHA512 over the raw body — so businesses integrating with us can reuse code they already have.

---

## 8. Recurring, links, subscriptions

| Table                         | Key columns                                                                                                                                                                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `payment_links`               | `business_id`, `slug` (unique), `title`, `description`, `amount_mode` (`FIXED`/`CUSTOMER_CHOICES`), `amount`, `min_amount`, `max_amount`, `currency`, `reusable`, `expires_at`, `max_uses`, `use_count`, `success_redirect_url`, `image_key`, `active` |
| `payment_link_fields`         | `payment_link_id`, `label`, `type`, `required`, `options[]`, `position`                                                                                                                                                                                |
| `payment_link_views`          | `payment_link_id`, `viewed_at`, `referrer`, `country`                                                                                                                                                                                                  | Conversion analytics.                   |
| `stores`                      | `business_id`, `slug`, `title`, `description`, `theme`                                                                                                                                                                                                 | The "store page" listing several links. |
| `recurring_invoice_schedules` | `business_id`, `client_id`, `template` (jsonb), `interval`, `interval_count`, `next_run_at`, `end_date`, `auto_send`, `auto_charge`, `card_authorization_id`, `active`, `last_run_at`                                                                  |
| `plans`                       | `business_id`, `name`, `amount`, `currency`, `interval`, `trial_days`, `active`                                                                                                                                                                        |
| `subscriptions`               | `business_id`, `client_id`, `plan_id`, `card_authorization_id`, `status`, `current_period_start`, `current_period_end`, `cancel_at`, `cancelled_at`, `paused_at`                                                                                       |
| `subscription_cycles`         | `subscription_id`, `period_start`, `period_end`, `invoice_id`, `payment_id`, `status`, `attempt_count`, `next_attempt_at`                                                                                                                              | The dunning state machine.              |
| `reminder_schedules`          | `business_id`, `name`, `offsets[]` (days relative to due date, negative = before), `channels[]`, `active`                                                                                                                                              |
| `reminders`                   | `invoice_id`, `schedule_id`, `offset_days`, `scheduled_for`, `sent_at`, `channel`, `status`, `cancelled_reason`                                                                                                                                        |

`next_run_at` columns are indexed, and the scheduler claims due rows with `FOR UPDATE SKIP LOCKED` — so two workers never send the same reminder twice.

---

## 9. Settlements and reconciliation

| Table                    | Key columns                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `settlements`            | `business_id`, `provider_connection_id`, `provider_reference`, `amount`, `fee_total`, `currency`, `settled_at`, `bank_account_last4`, `status`, `raw_payload`                                |
| `settlement_lines`       | `settlement_id`, `payment_id`, `amount`, `fee`                                                                                                                                               |
| `reconciliation_results` | `settlement_id`, `status` (`MATCHED`/`MISSING_IN_SETTLEMENT`/`MISSING_IN_PAYMENTS`/`AMOUNT_MISMATCH`), `expected_amount`, `actual_amount`, `variance`, `notes`, `resolved_by`, `resolved_at` |
| `expenses`               | `business_id`, `category`, `description`, `amount`, `currency`, `incurred_on`, `receipt_document_id`, `vendor`                                                                               |

Reconciliation is the feature that most impresses a fintech client, because it is the one everybody skips: take the provider's settlement report, match it line by line against our payments and fees, and show exactly which rows are matched, missing or mismatched — rather than asserting the numbers agree.

---

## 10. Documents, audit, platform

| Table                                                          | Key columns                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documents`                                                    | `business_id`, `kind` (`INVOICE`/`RECEIPT`/`CREDIT_NOTE`/`STATEMENT`/`QUOTE`/`PROOF`/`LOGO`/`ATTACHMENT`), `number`, `storage_key`, `content_hash`, `size_bytes`, `verification_token` (unique), `source_type`, `source_id`, `generated_at` |
| `document_verifications`                                       | `document_id`, `verified_at`, `ip`, `user_agent`                                                                                                                                                                                            | Logs each QR scan of the public verify page.                                                                    |
| `audit_logs`                                                   | `business_id`, `actor_user_id`, `actor_type`, `action`, `entity_type`, `entity_id`, `before` (jsonb), `after` (jsonb), `ip`, `user_agent`, `request_id`, `created_at`                                                                       | Every money action and every settings change.                                                                   |
| `idempotency_keys`                                             | `business_id`, `key`, `endpoint`, `request_hash`, `response_status`, `response_body`, `created_at`                                                                                                                                          | Unique on (`business_id`, `key`). Replaying a request returns the stored response instead of acting twice.      |
| `api_keys`                                                     | `business_id`, `name`, `prefix`, `key_hash`, `scopes[]`, `environment`, `last_used_at`, `expires_at`, `revoked_at`, `created_by`                                                                                                            | Hashed, shown once.                                                                                             |
| `api_request_logs`                                             | `api_key_id`, `method`, `path`, `status`, `duration_ms`, `idempotency_key`, `created_at`                                                                                                                                                    | Powers rate limits and the developer dashboard.                                                                 |
| `notifications`                                                | `business_id`, `user_id`, `type`, `title`, `body`, `link`, `read_at`                                                                                                                                                                        |
| `support_access_grants`                                        | `business_id`, `granted_by`, `granted_to_staff_id`, `reason`, `expires_at`, `revoked_at`                                                                                                                                                    | Platform staff see a business's client data **only** through a time-limited grant, and every access is audited. |
| `platform_plans` / `platform_subscriptions` / `platform_usage` | Paysora's own SaaS billing, using Paysora's own subscription engine.                                                                                                                                                                        |
| `announcements`, `support_tickets`                             | Platform admin console.                                                                                                                                                                                                                     |
| `demo_resets`                                                  | `business_id`, `reset_at`, `status`                                                                                                                                                                                                         | Nightly reset, scoped to `businesses.is_demo = true` only.                                                      |

---

## 11. Diagram

```
users ──< memberships >── businesses ──< provider_connections
                              │
          ┌───────────────────┼────────────────────┐
          │                   │                    │
       clients            products          ledger_accounts
          │                   │                    │
          ├──< quotes >───────┤              journal_entries
          │       │           │                    │
          └──< invoices >─────┘              journal_lines
                  │                                 ▲
                  ├──< invoice_lines                │ (every money event)
                  ├──< payments ─────────────────────┘
                  │       ├──< card_authorizations
                  │       ├──< refunds ──< disputes
                  │       └──< settlement_lines >── settlements
                  ├──< virtual_accounts
                  ├──< reminders
                  ├──< credit_notes
                  └──< documents

provider ──> webhook_inbox ──> BullMQ ──> worker ──> payments + journal_entries
                  │                          │
                  └──> webhook_dead_letters   └──> webhook_deliveries (outgoing)
```
