# Running Paysora locally

Short, practical notes. The README will carry the public-facing version; this
file is for working on the code.

## Ports

Deliberately unusual, so they never collide with anything else you have
running. 3000 and 8000 are left alone on purpose.

| Thing         | Port  |
| ------------- | ----- |
| Web (Next.js) | 3100  |
| API (NestJS)  | 3101  |
| Postgres      | 55434 |
| Redis         | 56381 |

Postgres and Redis are bound to `127.0.0.1`, not `0.0.0.0`, so nothing on the
network can reach them.

## First run

```bash
pnpm install
cp .env.example .env          # then fill in DATABASE_URL and BETTER_AUTH_SECRET
docker compose up -d          # Postgres 18 and Redis 8
pnpm db:migrate               # apply migrations to the development database
pnpm dev
```

`BETTER_AUTH_SECRET` must be at least 32 characters. Generate one with
`openssl rand -base64 32`. The API refuses to start on a missing or invalid
environment variable rather than failing later on the first request.

With no `BREVO_API_KEY` set, development logs one-time codes and invitation
links to the console instead of sending email. In production a missing key is
a startup error, because silently not sending an invitation is worse than not
booting.

## Tests

```bash
pnpm test
```

Two kinds, both run by that command:

- **`packages/shared`** — unit and property-based tests. The money and rounding
  functions are checked with [fast-check](https://fast-check.dev) over
  thousands of generated inputs, because a rounding bug that only appears on
  one amount in ten thousand is exactly the bug that costs someone money. One
  of these caught a real remainder-distribution bug during development.

- **`apps/api`** — integration tests. These boot the whole application against
  a real Postgres and call it over HTTP: real guards, real transactions, real
  audit writes. Only two things are substituted — Better Auth's sign-in flow
  (the library's own responsibility) and outbound email, which is captured in
  memory so a test can assert on what would have been sent.

  The permission matrix is the point of them. Every guarded route is called
  once by every role, and **both** the allow and the deny are asserted. A guard
  that let everyone through would pass a suite that only checked the happy
  path; removing `PermissionsGuard` from the controller makes 14 of these
  tests fail.

### The test database

The integration tests create and delete rows, so they use a database of their
own and refuse to run against one whose name does not end in `_test`.

```bash
pnpm test:db
```

That creates `paysora_test` if it is missing and applies every migration. Set
`TEST_DATABASE_URL` to use a different one; CI points it at its own Postgres
service.

The API's test task is deliberately **not** cached by Turborepo. Its result
depends on the state of a database, which Turborepo cannot see, so a cache hit
would be a lie.

## Useful commands

| Command           | What it does                                    |
| ----------------- | ----------------------------------------------- |
| `pnpm dev`        | Every app in watch mode                         |
| `pnpm lint`       | Type-aware ESLint across the monorepo           |
| `pnpm typecheck`  | `tsc --noEmit` in every package                 |
| `pnpm test`       | Every test                                      |
| `pnpm test:db`    | Create and migrate the test database            |
| `pnpm db:migrate` | New migration from schema changes (development) |
| `pnpm db:deploy`  | Apply existing migrations (production and CI)   |
| `pnpm db:studio`  | Prisma Studio, to browse the data               |
| `pnpm format`     | Prettier                                        |

## Things that will trip you up

- **Relative imports need `.js`.** NestJS 12 ships ESM only, so `apps/api` is
  an ESM package. `import { X } from './x.js'` even though the file is `x.ts`.
  Use `import.meta.dirname`, never `__dirname`.
- **Vitest needs SWC in `apps/api`.** Vitest transforms TypeScript with
  esbuild, which does not emit `design:paramtypes` metadata, and Nest resolves
  constructor dependencies from exactly that. Without the SWC plugin in
  `vitest.config.ts` every injected service arrives as `undefined`.
- **Prisma 7 takes connection URLs from `prisma.config.ts`,** not from
  `schema.prisma`, and the client needs a driver adapter.
- **Attach Zod pipes to parameters, not methods.** A method-level `@UsePipes`
  runs against _every_ parameter, including `@CurrentUser()`, and will quietly
  replace the user object with a parsed request body.
