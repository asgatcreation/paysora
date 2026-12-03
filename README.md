# Paysora

[![CI](https://github.com/asgatcreation/paysora/actions/workflows/ci.yml/badge.svg)](https://github.com/asgatcreation/paysora/actions/workflows/ci.yml)

Invoicing, payment links and recurring billing for Nigerian freelancers, agencies and
SMEs — built on a double-entry ledger.

Most invoicing tools treat money as a number on a row. When a payment arrives twice, a
refund is partial, a provider deducts a fee, or a client withholds tax, that number
stops agreeing with the bank. Paysora records every movement of value as a balanced
journal entry instead, so the books can be reconciled against a bank statement and a
dashboard can never disagree with them.

> **Status: in development.** The foundations are built and tested — see
> [What works today](#what-works-today). There is no public demo yet; this README will
> carry the link and the screenshots when there is.

---

## Why a ledger

Nigerian invoicing has specifics that a single `amount_paid` column handles badly:

- **VAT at 7.5%** on the invoice, owed to FIRS whether or not the client has paid.
- **Withholding tax**, which the client deducts at source and remits on your behalf. The
  money is gone from your bank but it is **not** a discount and **not** a fee — it is a
  tax credit you still own. Paysora posts it to `1300 WHT Receivable`.
- **Provider fees** deducted before settlement, so what Paystack pays out is never what
  the customer was charged.
- **Part payments, over-payments and deposits**, which are liabilities until invoiced
  against.
- **Multi-currency work** for diaspora clients, where the rate on the invoice date and
  the rate on the payment date differ, and the difference is a real gain or loss.

Each of those is a posting rule with a worked example in
[`docs/03-ledger-design.md`](docs/03-ledger-design.md), and each worked example is a
test asserting the exact figure in kobo.

### The rules the database enforces

Application code can be wrong. These are constraints and triggers in the migration SQL,
so they hold regardless of which code path, script or hand-written query does the
writing:

| Rule                                           | How                                                |
| ---------------------------------------------- | -------------------------------------------------- |
| Every entry balances, per currency             | `DEFERRABLE INITIALLY DEFERRED` constraint trigger |
| Entries and lines are never updated or deleted | `BEFORE UPDATE OR DELETE` row triggers             |
| A line's amount is always positive             | `CHECK (amount > 0)` — direction carries the sign  |
| An entry has at least two lines                | Checked by the same deferred trigger               |
| Currency codes are well formed                 | `CHECK (currency ~ '^[A-Z]{3}$')`                  |
| The same cause posts at most once              | `UNIQUE (business_id, idempotency_key)`            |
| Entry numbers are unique per business          | `UNIQUE (business_id, entry_number)`               |
| An account in use cannot be removed            | Foreign key `ON DELETE RESTRICT`                   |

Corrections are reversing entries, never edits: the original stays readable and the
reversal points back at it. `GET /health/ledger` returns **503** when the books do not
balance, so an uptime monitor treats broken accounts as the outage they are.

Money is always an integer in minor units — kobo, cents. No floats anywhere.

---

## What works today

Built, tested and committed:

- **Monorepo and tooling** — pnpm workspaces, Turborepo, strict TypeScript, type-aware
  ESLint, Prettier, and this CI pipeline running the integration tests against a real
  Postgres service container.
- **Authentication** — Better Auth with email and password, one-time email codes, Google
  sign-in and TOTP two-factor.
- **Workspaces and roles** — businesses, memberships, invitations, a workspace switcher,
  and five roles whose every permission is asserted in both directions: every guarded
  route is called by every role, and the denials are tested as carefully as the allows.
- **Audit trail** — who did what, to which workspace, when.
- **The ledger core** — chart of accounts seeded per business, `journal_entries` and
  `journal_lines` with the guards above, a posting service using `SERIALIZABLE`
  transactions with retry, idempotency keys derived from the cause, a materialized
  balance view asserted to agree with a live query, and `/health/ledger`.
- **Web app** — sign-in, two-factor, onboarding, dashboard, settings and team
  management, light and dark, phone and desktop.

Not built yet: invoices and quotes, the public payment page, PDFs, real provider
payments and webhooks, reminders and subscriptions, reporting, and the public API. The
plan and its order are in [`docs/04-roadmap.md`](docs/04-roadmap.md).

---

## Stack

| Layer    | Choice                                                 |
| -------- | ------------------------------------------------------ |
| Web      | Next.js (App Router), React, Tailwind                  |
| API      | NestJS, ESM, Zod at every boundary                     |
| Database | Postgres 18, Prisma 7 with a driver adapter            |
| Auth     | Better Auth                                            |
| Queues   | BullMQ on Redis                                        |
| Payments | Paystack and Flutterwave, through `naija-pay` adapters |
| Tests    | Vitest, supertest, fast-check                          |

The reasoning behind each choice, with the alternatives that were rejected and why, is
in [`docs/01-name-stack-hosting.md`](docs/01-name-stack-hosting.md).

---

## Running it locally

Needs Node 22.18 or newer, pnpm, and Docker for Postgres and Redis.

```bash
pnpm install
cp .env.example .env     # fill in BETTER_AUTH_SECRET at minimum
docker compose up -d     # Postgres 18 and Redis 8, on 127.0.0.1 only
pnpm db:migrate
pnpm dev
```

Web on <http://localhost:3100>, API on <http://localhost:3101>. Ports 3000 and 8000 are
deliberately left free.

With no `BREVO_API_KEY` set, development logs one-time codes and invitation links to the
console instead of sending email.

### Tests

```bash
pnpm test:db   # create paysora_test and apply migrations
pnpm test
```

The integration tests boot the whole application against a real Postgres and call it
over HTTP — real guards, real transactions, real audit writes, real database triggers.
Only Better Auth's sign-in flow and outbound email are substituted. They create and
delete rows, so they refuse to run against any database whose name does not end in
`_test`.

[`docs/05-development.md`](docs/05-development.md) has the longer version, including the
things that will trip you up.

---

## Documentation

| Document                                                    | What is in it                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| [`01-name-stack-hosting.md`](docs/01-name-stack-hosting.md) | Stack decisions with versions, and an honest hosting comparison |
| [`02-data-model.md`](docs/02-data-model.md)                 | The data model, around 45 tables across 11 areas                |
| [`03-ledger-design.md`](docs/03-ledger-design.md)           | Chart of accounts, eight worked examples, eight invariants      |
| [`04-roadmap.md`](docs/04-roadmap.md)                       | The milestones, what each one proves, and what is left          |
| [`05-development.md`](docs/05-development.md)               | Working on the code                                             |
| [`SECURITY.md`](SECURITY.md)                                | Reporting a vulnerability                                       |

---

## Licence

Copyright © 2026 Akanji Oluwaseun Gabriel ([@asgatcreation](https://github.com/asgatcreation)).
All rights reserved.

This repository is public so that clients, employers and reviewers can read the source.
That is not a licence to use it — see [`LICENSE`](LICENSE).
