# Milestone 1 — Name, stack and hosting

Researched 2026-10-30. Every version below was read from the npm registry on that date, not from memory.

---

## 1. The name: "PayFlow" is not safe to use

I checked, and there is a direct conflict in exactly our product category.

| Conflict                                        | What it is                                                                                                                           | How serious                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| **PayPal Payflow / Payflow Pro / Payflow Link** | PayPal's own payment gateway product family, documented at `developer.paypal.com/docs/payflow/`. A live, trademarked PayPal product. | **Blocking.** Same industry, same words, owned by PayPal. |
| **Payflow** (Spain)                             | Funded earned-wage-access fintech, operating in Spain, Portugal, Colombia and Peru.                                                  | High — active fintech brand.                              |
| **Payflows** (France)                           | Paris SaaS for finance teams: AP, AR, payments, cashflow. Closest competitor by _function_.                                          | High.                                                     |
| **payflow** on npm                              | Already taken.                                                                                                                       | Blocks the package name.                                  |

Naming a payments product "PayFlow" means a client googling it finds PayPal. For a portfolio piece meant to prove judgement, shipping a name that collides with PayPal's own gateway is a bad first impression — and it is the kind of thing a fintech client notices.

I also discarded my own first two suggestions after checking them:

- **Payrail** — too close to **Payrails**, a Berlin payments-orchestration fintech that raised $32M Series A.
- **Invoika** — already an invoicing SaaS (invoika.com, founded 2025).

### Verified-clean shortlist

Checked against npm, `.com` DNS, and a web search for existing companies:

| Name          | npm  | `.com`       | Companies found | Comment                                                                                    |
| ------------- | ---- | ------------ | --------------- | ------------------------------------------------------------------------------------------ |
| **Paysora**   | free | unregistered | none            | Premium, modern, neutral. Reads like a real fintech brand. Easy to say anywhere.           |
| **Owoflow**   | free | unregistered | none            | _Owo_ = money in Yoruba. Keeps the "flow" idea and is proudly Nigerian. Good README story. |
| **Kobobill**  | free | unregistered | none            | Ties to the core design decision (all money is integer kobo). Plainer, more utilitarian.   |
| **Nairabill** | free | unregistered | none            | Clearest, but generic and SEO-crowded.                                                     |

**Recommendation: `Paysora`**, with **`Owoflow`** a close second if you want the Nigerian identity front and centre. Either is clean on npm, domain and company search.

This is a branding call, so it is yours. Nothing else in this document depends on it — only the repo name, package scope and logo change.

---

## 2. Stack — confirmed latest stable versions

Read from the npm registry, 2026-10-30.

| Area     | Choice                                      | Version                                     | Note                                            |
| -------- | ------------------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| Monorepo | pnpm workspaces + Turborepo                 | pnpm 12.10.1 (installed), turbo **2.11.10** |                                                 |
| Language | TypeScript                                  | **6.0.3**                                   | Not 7.0.2 — see the correction below.           |
| Web      | Next.js                                     | **16.4.3**                                  | App Router.                                     |
|          | React                                       | **19.3.1**                                  |                                                 |
|          | Tailwind CSS                                | **4.3.3**                                   |                                                 |
|          | shadcn CLI                                  | **4.23.0**                                  |                                                 |
|          | TanStack Query                              | **5.105.0**                                 |                                                 |
|          | react-hook-form + resolvers                 | **7.91.0** / **6.0.2**                      |                                                 |
|          | Zod                                         | **4.6.7**                                   | Shared schemas in `packages/shared`.            |
| API      | NestJS                                      | **12.3.2**                                  |                                                 |
|          | nestjs-zod                                  | **5.5.0**                                   | One Zod schema drives validation _and_ OpenAPI. |
| Database | PostgreSQL (Neon) + Prisma                  | **7.10.1**                                  | See the Prisma warning below.                   |
| Queues   | BullMQ + ioredis                            | **6.5.1** / **6.0.0**                       | See the Redis warning below.                    |
| PDFs     | @react-pdf/renderer                         | **4.9.0**                                   |                                                 |
| Storage  | @aws-sdk/client-s3                          | **3.1160.0**                                | Cloudflare R2 is S3-compatible.                 |
| Auth     | Better Auth                                 | **1.7.14**                                  |                                                 |
| Errors   | Sentry (`@sentry/nextjs`, `@sentry/nestjs`) | **11.10.0**                                 |                                                 |
| Tests    | Vitest                                      | **5.0.5**                                   |                                                 |
| E2E      | Playwright                                  | **1.64.1**                                  |                                                 |

### Correction: TypeScript 6.0.3, not 7.0.2 _(tested 2026-11-02)_

I originally recommended TypeScript 7.0.2, the new native compiler. Building the scaffold proved that wrong, so the stack table above has been corrected.

**TypeScript 7 ships no programmatic compiler API.** Anything that imports `typescript` as a library rather than running `tsc` as a command fails against it. That is not a corner case for us — it breaks two things we depend on:

- `tsup`'s declaration build, via `rollup-plugin-dts`, which errors with: _"rollup-plugin-dts requires the TypeScript compiler API. The installed typescript@7.0.2 does not provide it."_
- `nest build`, which is a program that imports `typescript`.

There is an official escape hatch, a `@typescript/typescript6` compatibility package that supplies the old API alongside TS 7. I chose not to use it. It would mean two TypeScript packages in a project that handles money, to buy a faster typecheck, and `nest build` resolves `typescript` directly so the shim would not help the API anyway.

So: **TypeScript 6.0.3 everywhere**, one version, no shim. We revisit TS 7 once NestJS and tsup support it natively. The strict flags that actually catch bugs — `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and the rest — are identical either way.

### Warning: pin Prisma to 7.10.1

Prisma's `latest` tag on npm currently points at **8.0.0-rc.29**, a release candidate. The last stable is **7.10.1** (npm's `prev` tag), and `@prisma/client` latest is 7.10.1. Running `pnpm add prisma` would silently pull a release candidate into a project that handles money. **We pin `prisma@7.10.1` and `@prisma/client@7.10.1` exactly.** The Prisma CLI itself prints "Update available 7.10.1 -> 8.0.0-rc.29" on every command, which is exactly the trap being avoided.

Two further Prisma 7 changes found while scaffolding, both of which affect how we deploy:

- **Connection URLs are no longer allowed in `schema.prisma`.** `url` and `directUrl` now live in `prisma.config.ts`. Our config resolves the URL from `process.env` rather than Prisma's own `env()` helper, because that helper throws on a missing variable and would make `prisma generate` fail on a machine with no database configured — code generation needs no connection.
- **The client now requires a driver adapter.** We use `@prisma/adapter-pg` rather than `@prisma/adapter-neon` deliberately: it speaks plain Postgres over TCP, so identical code runs against local Docker Postgres in development and CI and against Neon in production, with only the connection string changing. There is no Neon-only behaviour waiting to surprise us at deploy time. Migrations use the direct, non-pooled URL; the apps use the pooled one.

### Prisma or Drizzle for the ledger?

You asked me to argue if Drizzle is better. **I recommend Prisma:**

- The ledger needs **serializable transactions** and raw SQL for balance aggregations. Prisma supports both (`$transaction` with an isolation level, `$queryRaw` with typed results). This used to be Prisma's weakness and no longer is.
- Prisma Migrate gives a reviewable, ordered migration history. Our append-only ledger needs DB-level guards (triggers blocking `UPDATE`/`DELETE` on journal lines); having those in versioned migration SQL is what we want, and both tools allow it.
- The relational model is wide (~35 tables, many relations). Prisma's generated client keeps that readable; Drizzle is better for hand-tuned SQL but noisier across this many joins.
- Prisma 7 dropped the Rust engine for Postgres, so the old cold-start and bundle-size objections are gone.

Drizzle's real advantages are raw-SQL ergonomics and edge-runtime size. Our ledger queries are a handful of well-understood aggregations that we will write as raw SQL views under either tool — so that advantage does not pay for itself here.

### Auth: Better Auth, not Auth.js

**Better Auth 1.7.14.** Auth.js v5 is still on a `beta`/`next` tag (stable `next-auth` is 4.24.15, the old major). We need email + one-time code, Google, **TOTP 2FA**, organizations/workspaces with roles, session and device management, and account lockout. Better Auth ships organization, two-factor and multi-session as first-class plugins with a database schema we own. On Auth.js we would hand-roll 2FA and the org model. For a product whose selling point is security, that is the wrong trade.

---

## 3. Hosting — the honest version

You asked for an honest comparison, so here is the part that breaks the "all free" plan.

### Problem 1: a free web service that sleeps cannot receive webhooks reliably

Render's free web services **spin down after ~15 minutes idle and take roughly a minute to wake**. Paystack's webhook attempt times out after 30 seconds in test mode. So the first webhook after an idle period is likely to _fail_, and we would depend on Paystack's retry schedule (every 3 min × 4, then hourly for 72 h) to recover.

The ledger would still end up correct — that is exactly what the inbox + re-verify design is for. But a visitor clicking "pay this demo invoice" would wait a minute and see nothing happen. That is the most important moment in your portfolio demo, and it would look broken.

### Problem 2: Upstash's free Redis cannot run BullMQ

Upstash's free tier allows **500,000 commands/month**. Upstash's own BullMQ documentation warns that BullMQ polls Redis continuously even with no jobs, and recommends a Fixed plan for BullMQ workloads. A worker idling at default poll settings burns roughly **518,000 commands/month doing nothing at all** — over the cap before a single invoice exists. Past the cap the database returns `ERR max requests limit exceeded`, taking the whole queue down.

Tuning `drainDelay`, `stalledInterval` and using blocking reads cuts this a long way, but it is tight, and "my queue dies on the 28th of the month" is not a good demo.

### Comparison

| Option                         | Cost                                     | Always on?                             | Verdict                                                                                   |
| ------------------------------ | ---------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Render Free** (web + worker) | $0                                       | No — sleeps at 15 min, ~60s cold start | Fine for development. Not for the demo.                                                   |
| **Render Starter**             | $7/mo per service                        | Yes                                    | Simple, same platform as CarHub. API + worker in one service keeps it at $7.              |
| **Railway Hobby**              | $5/mo incl. $5 usage credit              | Yes                                    | Good value; Redis and Postgres as add-ons in one place.                                   |
| **Fly.io**                     | ~$2–7/mo per machine, per-second billing | Yes                                    | Cheapest if tuned, most control, steepest learning curve. No free allowance for new orgs. |
| **Vercel Hobby** (web)         | $0                                       | Yes (serverless)                       | Correct choice for `apps/web`.                                                            |
| **Neon Free** (Postgres)       | $0                                       | Scale-to-zero, cold starts             | Fine. 1 GB/project storage, 100 CU-hours. Plenty.                                         |
| **Upstash Free** (Redis)       | $0                                       | Yes                                    | **Not viable with BullMQ.** See above.                                                    |
| **Upstash Fixed 250 MB**       | ~$10/mo                                  | Yes                                    | Upstash's own recommendation for BullMQ.                                                  |
| **Render Key Value Starter**   | ~$10/mo, 256 MB                          | Yes                                    | Billed per instance, not per command — idle polling is free. Better BullMQ fit.           |

### Recommendation

**Build on free, deploy the demo on about $7–17/month.**

- **Development (milestones 2–8):** Vercel Hobby + Neon Free + Render Free + Upstash Free. Costs nothing. Sleep and command caps do not matter while developing, and tuned BullMQ settings keep us under the Upstash cap.
- **Live demo (milestone 9 onward):**
  - `apps/web` → **Vercel Hobby**, $0.
  - `apps/api` + `apps/worker` → **one Render Starter service, $7/month**, running the HTTP server and the BullMQ worker in the same container. Always on, so webhooks land immediately.
  - Postgres → **Neon Free**, $0.
  - Redis → start on **Upstash Free with tuned polling**, watch the command counter, move to **Render Key Value Starter (~$10/mo)** if it gets tight.
  - R2, Brevo, Termii, Sentry → free tiers are genuinely sufficient.

**Realistic total: $7/month, rising to ~$17/month if we move Redis.** If you would rather stay at exactly $0, say so and I will build it that way — but I would then drop the "pay a live demo invoice and watch it update in real time" headline, because I cannot make that feel instant on a service that sleeps.

I will also add a **cron ping** to keep the service warm, which helps on free tiers without fully solving it.

> Prices and free-tier limits were read from search results and vendor changelogs on 2026-10-30, and these change often. Confirm on each vendor's own pricing page before you pay anything.

---

## 4. Provider reality check (read from the live docs today)

### Paystack — confirmed

- Base URL `https://api.paystack.co`. `POST /transaction/initialize`, `GET /transaction/verify/:reference`, `POST /transaction/charge_authorization`.
- Checkout `channels`: `card`, `bank`, `bank_transfer`, `ussd`, `qr`, `mobile_money`, `apple_pay`, `eft`, `payattitude`. So **card, transfer and USSD are all one checkout call**.
- Webhooks: header **`x-paystack-signature`**, **HMAC SHA512 of the raw body**, keyed with the secret key. Retries every 3 min × 4, then hourly for 72 h. Source IPs: `52.31.139.75`, `52.49.173.169`, `52.214.14.220`.
- Recurring: `authorization_code` from a successful card charge, reused via `charge_authorization`. No raw card data touches us (**PCI SAQ A**).

### Paystack virtual accounts — this changes a feature

You asked for **a dedicated virtual account per invoice**. Paystack cannot do that:

- Paystack's Dedicated Virtual Accounts are **per customer, permanent** — not per transaction.
- They are **only available to registered Nigerian/Ghanaian businesses that have completed go-live**. We _can_ develop and demo against them with `preferred_bank: "test-bank"` and Paystack's demo bank app.
- Default limit is 1,000 accounts per business.

**What we do instead:** use the **`bank_transfer` checkout channel**, which issues a one-time transfer account scoped to that single transaction. That gives exactly the automatic reconciliation we wanted — money arrives already tied to the invoice — with no DVA approval and no customer KYC. Per-customer DVAs become an optional extra for businesses that have them enabled.

This is a better design anyway: it works on day one, for every business, with no approval gate.

### Flutterwave — v3 first, v4 later

Flutterwave is mid-migration. **v4 is still public beta** and moves to OAuth 2.0 with a new webhook signature scheme. v3 is still supported with no announced deprecation date. We build the **v3 adapter first** and add v4 behind the same naija-pay interface when it leaves beta. I will re-check this before milestone 5 rather than trusting today's reading.

---

## 5. The naija-pay problem — please read this one

This is the biggest risk in the plan, and better said now than in week six.

I cloned and read `asgatcreation/naija-pay`. Its design document is genuinely excellent — a careful, opinionated API contract, and the best part of the project. But:

- **There are no provider adapters. None.** No Paystack file, no Flutterwave file. Searching the repository for either name returns nothing.
- `PLAN.md` confirms it: milestones 1–3 (research, scaffold, core) are done; **milestone 4 (Paystack) and milestone 5 (Flutterwave) are "Not started"**, as are 6–11.
- What exists is ~4,400 lines: money, errors, HTTP, redaction, capabilities, bank matching, signatures, events, and a **mock provider**, plus tests.
- It is **not published to npm**. `@asgatcreation/naija-pay` is at version `0.0.0`, and no adapter is sandbox-verified.

So "payments via naija-pay" currently means "payments via a package that cannot yet talk to a payment provider."

### How I propose we handle it

Not by hacking around it, and not by stopping to finish naija-pay first either.

1. **Code Paysora against naija-pay's interface from day one** — the `DESIGN.md` contract, the `Transaction` / `NaijaPayEvent` / `Money` types, the error hierarchy. That contract is well designed and stable enough to build on.
2. **Use naija-pay's existing mock provider** for all development and all automated tests. It already simulates inflows and signs webhooks, so milestones 2–8 are _not blocked at all_.
3. **Build the Paystack adapter inside naija-pay** — as a contribution to your own SDK, not as Paysora code — at the point Paysora first needs real money to move (milestone 5). Same for Flutterwave v3. This is the honest version of "built on naija-pay", and it makes both projects stronger: naija-pay gets its first real adapters, Paysora gets a real integration, and your portfolio shows an SDK and a product that genuinely fit together.
4. **Keep a running list** of anything Paysora needs that the contract does not cover, and add it to naija-pay rather than working around it. First entries:
   - **Settlements API** — `DESIGN.md` exposes `settlements()` only on split accounts. Our reconciliation feature needs a top-level `pay.settlements.list({ from, to })` plus a `settlement.completed` event. Paystack has this; the contract does not expose it.
   - **Disputes / chargebacks** — the event list has no `dispute.*` type, but Paystack raises `charge.dispute.create`, `.remind` and `.resolve`. Paysora tracks disputes, so these need adding.
   - **Fee breakdown on `Transaction`** — we have `fees`, but reconciliation needs the provider fee separated from VAT charged on that fee.

**This adds roughly one milestone of work.** I think it is the right call, but it is your project — tell me if you would rather I call Paystack directly from Paysora and retrofit naija-pay later. I do not recommend that: it would make "built on naija-pay" untrue.
