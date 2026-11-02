# Roadmap

Each milestone is a **vertical slice that works end to end**, with tests, and ends in a commit and a push. I will not start a milestone until the previous one is green, and I will tell you what I verified and how.

Your original ten milestones are intact. I have made three changes, all explained in [`01-name-stack-hosting.md`](01-name-stack-hosting.md):

1. **Milestone 0 added** — repo creation, which you have to do.
2. **Milestone 5 split in two** (5a visual direction, 5b payments) because you asked to see the design before I build everything, and because 5 was by far the biggest.
3. **Milestone 6 added** — building the Paystack and Flutterwave adapters _inside naija-pay_, since they do not exist yet. This is the one real schedule change.

---

## Milestone 0 — Repo _(you, ~5 minutes)_

**Name decided: Paysora.** Chosen 2026-11-02. The local folder is `C:\Users\Del-York\Desktop\PROJECT\paysora`.

1. Go to <https://github.com/new>.
2. **Owner:** `asgatcreation`. **Repository name:** `paysora`. **Public.**
3. **Do not** tick "Add a README file", "Add .gitignore" or "Choose a license" — I add those, including the all-rights-reserved licence in CarHub's style.
4. Click **Create repository**, then paste me the URL. I will add the remote and push.

Optionally register `paysora.com` while it is free — it was unregistered when I checked on 2026-10-30. Not needed for the demo, which will live on Vercel.

---

## Milestone 1 — Design _(done; name approved 2026-11-02)_

- [x] Name conflict check and clean alternatives
- [x] Stack with versions confirmed from the registry today
- [x] Honest hosting comparison and recommendation
- [x] Data model — ~45 tables across 11 areas
- [x] Ledger design with eight worked examples and eight invariants
- [x] naija-pay audit — the finding that it has no provider adapters yet

**Deliverables:** [`01-name-stack-hosting.md`](01-name-stack-hosting.md), [`02-data-model.md`](02-data-model.md), [`03-ledger-design.md`](03-ledger-design.md), this file.

---

## Milestone 2 — Scaffold, CI, auth, workspaces

Monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/shared`), pnpm + Turborepo, strict TypeScript, ESLint/Prettier, `LICENSE` (all rights reserved, CarHub style), `.env.example` with empty placeholders, `SECURITY.md`, Dockerfile, health checks, Sentry wired on web and API.

GitHub Actions: lint, typecheck, unit tests, build, plus **integration tests against a real Postgres service container**. CI badge in the README.

Better Auth: email + password, one-time email codes, Google sign-in, TOTP 2FA, session/device list, account lockout. Workspaces, memberships, the five roles, invitations, and the workspace switcher.

**Verified by:** the permission matrix from the data model turned into a test that asserts every role × every action, including the negative cases (a Staff user cannot connect provider keys; an Accountant cannot issue a refund). Sign-up → 2FA enrol → sign-in → create second business → switch, checked in the browser at phone and desktop widths, light and dark, console clean.

**Ends with:** first commit and push to `main`.

---

## Milestone 3 — Ledger core

`packages/shared` money utilities on naija-pay's `Money` type. Chart of accounts seeded per business. `journal_entries` / `journal_lines` with the `CHECK`, the deferred balance trigger and the immutability triggers in migration SQL. The posting service, with `SERIALIZABLE` transactions and idempotency keys. Audit log. `/health/ledger` endpoint.

**Verified by:** property-based tests (`fast-check`) generating a few hundred random event sequences and asserting all eight invariants hold; a test that proves `UPDATE` and `DELETE` on journal lines raise a database error; the eight worked examples from the ledger doc as explicit fixtures, asserting the exact kobo figures.

This milestone has no UI. It is the foundation, and it is where the project earns its credibility.

---

## Milestone 4 — Business profile, provider keys, clients, catalogue

Business profile (logo, brand colour, address, TIN, VAT, invoice numbering, terms, signature, currencies). Envelope encryption for provider keys, with verification against the live provider before `verified_at` is set. Clients with contacts, tags and CSV import. Products and tax rates. Onboarding checklist.

**Verified by:** a test that the plaintext secret key never appears in any API response, log line or Sentry payload; key rotation preserving the audit trail; connecting a deliberately wrong key and getting a clear error rather than a silent success.

---

## Milestone 5a — Visual direction _(your review gate)_

Before I build the rest, I show you the real thing, built in code and deployed to a preview URL — not pictures:

- Dashboard
- Invoice editor
- Public invoice / payment page (the one customers see on cheap phones)
- Invoice PDF

Light and dark, phone and desktop. **You approve or redirect before milestone 5b.** Changing the look here costs an afternoon; changing it in milestone 10 costs a week.

---

## Milestone 5b — Quotes, invoices, public page, PDFs

Quotes with one-click online acceptance and conversion to invoices. Invoices: line items, discounts, VAT, WHT, shipping, deposits, part payments, due dates, late fees, attachments, multi-currency with an FX snapshot, duplicate, void, credit notes. Server-rendered public invoice page, deliberately tiny. Send by email (Brevo), SMS (Termii) and WhatsApp share link, with delivered/opened/viewed tracking. Branded PDFs for invoice, receipt, credit note and statement, with a QR code to a public verification page.

**Why `@react-pdf/renderer`:** it renders in-process with no headless Chromium, so it works on a 512 MB Render instance. Puppeteer would need ~300 MB of Chromium plus memory headroom we do not have on $7/month, and would make cold starts far worse. The trade-off is a React-flavoured layout model rather than full CSS — fine for documents we design ourselves.

Payments run against **naija-pay's mock provider** at this stage, so the full flow is testable end to end before any real provider exists.

**Verified by:** Playwright — create invoice → open public page → pay with the mock provider → receipt generated → ledger balanced. Checked at phone and desktop width, light and dark.

---

## Milestone 6 — naija-pay adapters _(the new one)_

In the `naija-pay` repository, not this one:

- **Paystack adapter** — checkout (card, `bank_transfer`, USSD), verify, charge authorization, refunds, plans, subscriptions, settlements, disputes, dedicated virtual accounts, and webhook verification (`x-paystack-signature`, HMAC SHA512 over raw bytes).
- **Flutterwave v3 adapter** — the same surface, as far as v3 supports it.
- The three contract gaps from `01-name-stack-hosting.md` §5: top-level settlements, `dispute.*` events, fee breakdown.
- Webhook tests using each provider's **documented example payloads**.
- Publish `@asgatcreation/naija-pay@0.1.0` to npm so Paysora depends on a real package rather than a workspace link.

**You will need to do:** create Paystack and Flutterwave **test** accounts and paste the test keys into `.env` yourself. I will give you exact click-by-click instructions. I will never ask for live keys.

**Verified by:** sandbox calls against both providers with real test keys, and signature verification against the providers' own documented examples.

---

## Milestone 7 — Real payments, webhooks, reconciliation plumbing

Swap Paysora from the mock provider to the real adapters. Webhook inbox endpoint (raw bytes, verify, insert, `200`, under 50 ms). BullMQ worker: idempotent processing, re-verification against the provider API before any value is given, retries with backoff, dead-letter queue, admin screen to inspect and replay. One-time transfer accounts per invoice via the `bank_transfer` channel. Over/underpayment rules. Manual "mark as paid" with proof upload, audited. Refunds and disputes from webhooks.

**Verified by:** paying a real test invoice with a Paystack test card, end to end, and watching the ledger balance; replaying the same webhook twenty times and proving the ledger is unchanged; killing the worker mid-job and proving recovery; a load test of the webhook endpoint.

---

## Milestone 8 — Reminders, recurring, links, subscriptions

Reminder schedules (before/on/after due), cancelled on payment. Recurring invoices for retainers, with optional auto-charge of a saved card. Payment links, custom fields, QR codes, expiry, usage limits, store page, conversion analytics. Plans and subscriptions with card authorization, automatic charging, dunning with retry schedule and emails, pause/cancel, customer self-service page.

**Verified by:** time-travel tests over a simulated year of a monthly retainer, asserting the ledger and the invoice count; a dunning test where the card fails three times then succeeds.

---

## Milestone 9 — Dashboard, reports, client portal, real-time

Dashboard: income this month vs last, income by client, outstanding receivables, overdue, ageing buckets (0–30, 31–60, 61–90, 90+), cash collected by channel and provider, provider fees, top clients, MRR and forecast, payment-link performance, average days to get paid. Settlement reconciliation (matched / missing / mismatched). CSV and Excel exports, VAT and WHT summaries. Client portal via magic link. Server-Sent Events for "payment received" — SSE rather than WebSockets because it is one-directional, survives proxies, reconnects by itself, and needs no extra infrastructure on a single small instance.

**Verified by:** every reported figure cross-checked against a direct ledger query in tests, so a chart can never disagree with the books.

---

## Milestone 10 — Public API, outgoing webhooks, notifications

Scoped, rotatable test/live API keys. Rate limits. Idempotency keys on every money endpoint. OpenAPI generated from the Zod schemas, with examples. Outgoing signed webhooks with delivery log and replay. In-app notification centre, real-time toast, email and SMS alerts, daily/weekly summary email.

---

## Milestone 11 — Demo, first deploy, live verification

Seeded demo workspaces — a freelance designer and a small agency — with 12 months of history, clients, quotes, invoices in every state, payment links, subscriptions, receipts and settlements, so every chart looks real. One-click demo logins, clearly labelled, on **sandbox keys only**. Nightly reset scoped strictly to `is_demo = true`.

Deploy: Neon, Upstash, Vercel, Render, R2, Brevo, Termii, Sentry, uptime monitoring, public status page. I will give you a numbered list of exactly what to click and paste for each.

**Verified by:** opening the live site anonymously, paying a demo invoice with a Paystack test card, and watching the dashboard, receipt and ledger update. You test the signed-in flows.

---

## Milestone 12 — Paysora's own SaaS, hardening, README

Paysora's own plans (free with limits, Pro, Business), billed with Paysora's own subscription engine. Platform admin console: businesses, plans, usage, webhook health, suspicious-activity flags, support tickets, announcements, and time-limited audited support access. Security hardening (headers, CSRF, rate limits, dependency audit), accessibility pass (keyboard, contrast, screen reader), performance pass (Lighthouse on the public pages), load test of webhook processing. NDPA 2023: privacy policy, terms, data export, account deletion, data processing terms. README with screenshots, architecture diagram, money and security architecture, and the engineering decisions. Final deploy, and a written list of what is left for you to do.

---

## What I need from you, and when

| When                | What                                                                |
| ------------------- | ------------------------------------------------------------------- |
| Now                 | Decide on the $7/month question and the naija-pay adapter question. |
| Milestone 0         | Create the empty public GitHub repo and send me the URL.            |
| Before milestone 4  | Neon account + connection string.                                   |
| Before milestone 5a | Nothing — I will deploy a preview for you to look at.               |
| Before milestone 6  | Paystack and Flutterwave **test** accounts and test keys.           |
| Before milestone 8  | Upstash, Brevo, Termii, Cloudflare R2.                              |
| Before milestone 11 | Vercel, Render, Sentry, uptime monitor.                             |

Each time, step-by-step instructions on exactly what to click and where to paste. You enter every secret yourself; I never ask for live keys.

---

## Open questions

1. ~~**Name?**~~ **Decided: Paysora** (2026-11-02).
2. **$7/month for the demo, or strictly $0?** My recommendation and the trade-off are in §3 of the stack document.
3. **naija-pay adapters inside naija-pay (my recommendation, +1 milestone), or call Paystack directly from Paysora and retrofit later?** You have confirmed naija-pay is still a work in progress, which is the premise of my recommendation — but I have not taken that as the decision itself.
4. **Prisma, or do you want me to argue the Drizzle side harder?** My reasoning is in §2.
5. **Expenses** — you marked these optional. I would keep them in, since "profit view" is cheap once the ledger exists. Say if you would rather drop them.
