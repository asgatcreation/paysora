# Security policy

Paysora handles invoices, payments and a double-entry ledger for real businesses. Security is part of the product, not a layer on top of it.

## Reporting a vulnerability

Please report security issues **privately**, not as a public GitHub issue.

Use GitHub's private vulnerability reporting on this repository (**Security → Report a vulnerability**), or contact the author through <https://github.com/asgatcreation>.

Please include what you found, how to reproduce it, and what an attacker could do with it. I will acknowledge your report, keep you updated while it is investigated, and credit you when it is fixed, unless you would rather stay anonymous.

Please do not test against other people's data. If you need an account to demonstrate something, use the clearly-labelled demo workspaces.

## What Paysora does and does not hold

**Paysora never holds or moves anyone's money.** Each business connects its own Paystack or Flutterwave account, and customers pay directly into that business's account. Paysora records, reconciles and reports on those payments. It is not a payment processor, it does not settle funds, and it therefore needs no CBN licence.

**Paysora never touches raw card details.** No endpoint accepts a card number, CVV or expiry date. Card payments happen on the provider's own hosted checkout, and recurring charges use provider-issued authorization tokens. This keeps the card data environment entirely with the provider, which is what puts Paysora in **PCI DSS SAQ A** scope rather than SAQ D.

## How secrets are protected

**Provider API keys** are the most sensitive data in the system. They are protected with **envelope encryption**:

- Each business's provider connection gets its own random 256-bit data encryption key (DEK).
- The provider secret key is encrypted with AES-256-GCM under that DEK.
- The DEK is itself encrypted under a master key held only in the environment, never in the database.

A stored provider key is **never** returned by any API, written to any log, sent to Sentry, or rendered in the UI. The interface shows only a truncated SHA-256 fingerprint and the last four characters. Rotating the master key re-wraps the DEKs; it does not require re-encrypting every secret.

Only a business **Owner** may connect or rotate provider keys, and connecting a **live** key requires that owner to have TOTP two-factor authentication enabled.

## Controls

| Area             | Control                                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication   | Email and password, one-time email codes, Google sign-in, TOTP two-factor                                                                                             |
| Session security | Device and session list, revoke-all, account lockout after repeated failures                                                                                          |
| Authorisation    | Five roles with a single shared permission matrix, enforced in the API and asserted in tests                                                                          |
| Money actions    | Idempotency keys on every money-moving request and job                                                                                                                |
| Webhooks in      | Signature verified over the raw request bytes with constant-time comparison, stored before processing, re-verified against the provider API before any value is given |
| Webhooks out     | Signed with HMAC SHA-512, retried with backoff, full delivery log                                                                                                     |
| API keys         | Scoped, rotatable, separate test and live keys, stored only as hashes                                                                                                 |
| Documents        | Private object storage, time-limited signed URLs                                                                                                                      |
| Audit            | Every money action and settings change recorded with actor, IP and before/after state                                                                                 |
| Ledger           | Journal entries and lines are append-only, enforced by database triggers; corrections are reversing entries                                                           |
| Transport        | HTTPS only, strict security headers, CSRF protection, rate limiting                                                                                                   |

## Support access to a business's data

Platform staff **cannot** see a business's clients, invoices or ledger by default. A business must grant time-limited support access explicitly, and every such access is recorded in the audit log and visible to the business.

## Data protection

Paysora is built for the **Nigeria Data Protection Act 2023**. Businesses can export their data and delete their account, and data processing terms are published for businesses acting as data controllers over their own clients' information.

## Development practices

- Only **test and sandbox** provider keys are used in development, in CI and in the public demo. The repository contains no live credentials.
- `.env` is never committed. `.env.example` lists every variable with empty values.
- Dependencies are pinned to exact versions and audited in CI.
- CI runs lint, typecheck, unit tests and integration tests against a real PostgreSQL instance on every push.

## Scope

In scope: authentication and session handling, the role and permission model, provider key storage, the ledger's integrity guarantees, webhook verification and idempotency, document access control, the public API, and tenant isolation between businesses.

Out of scope: vulnerabilities in Paystack, Flutterwave or other third-party services; findings that require a compromised developer machine; and reports produced only by automated scanners with no demonstrated impact.
