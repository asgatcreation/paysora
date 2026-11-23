import 'reflect-metadata';

import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Role } from '@paysora/shared';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module.js';
import { AUTH } from '../src/auth/auth.types.js';
import { configureApp } from '../src/bootstrap.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * Integration test harness.
 *
 * These tests boot the real application module against a real Postgres: real
 * guards, real Prisma, real transactions, real audit writes. Two things are
 * substituted:
 *
 *   Better Auth — replaced by a stub that maps the `x-test-session` header to a
 *     *real* session row in the database. Better Auth's own sign-in flow is the
 *     library's responsibility and is exercised separately through the browser;
 *     what these tests are for is Paysora's authorisation, which begins the
 *     moment a session exists. The stub returns only what the real one does,
 *     and in particular it does NOT return activeBusinessId, so SessionGuard
 *     still has to read that from our session row as it does in production.
 *
 *   Email — captured in memory so an invitation test can assert on what would
 *     have been sent without reaching Brevo.
 *
 * Everything else, including every permission decision, runs for real.
 */

export interface SentMail {
  to: string;
  subject: string;
  text: string;
}

class CapturingMailService {
  readonly sent: SentMail[] = [];

  send(message: { to: string; subject: string; text: string }): Promise<void> {
    this.sent.push({ to: message.to, subject: message.subject, text: message.text });
    return Promise.resolve();
  }
}

/** A signed-in person: a user row, a session row, and the header that proves it. */
export interface TestActor {
  userId: string;
  sessionId: string;
  email: string;
  name: string;
  /** Spread into a supertest `.set()` call to make the request as this person. */
  headers: Record<string, string>;
}

export interface Harness {
  app: INestApplication;
  /**
   * The HTTP server, to hand to supertest. Resolved once here so the test
   * files do not each have to reach through the application object.
   */
  server: Server;
  prisma: PrismaService;
  mail: CapturingMailService;
  /** Creates a user with a live session. */
  signIn(name: string): Promise<TestActor>;
  /** Adds an existing user to a business with the given role. */
  addMember(businessId: string, actor: TestActor, role: Role): Promise<string>;
  /** Points a session at a workspace without going through the endpoint. */
  setActive(actor: TestActor, businessId: string | null): Promise<void>;
  close(): Promise<void>;
}

/**
 * The host, port and database name of a connection string, for an error
 * message. Never the credentials: the password lives in this URL, and an
 * error ends up in terminals and CI logs.
 */
function describeHost(url: string | undefined): string {
  if (!url) return '(no DATABASE_URL set)';
  try {
    const { hostname, port, pathname } = new URL(url);
    return `${hostname}:${port || '5432'}${pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

export async function startHarness(): Promise<Harness> {
  // The database this suite may write to is chosen in test/setup-env.ts,
  // which runs before AppModule is imported and the configuration is read.

  const sessions = new Map<string, { userId: string; sessionId: string }>();

  const authStub = {
    api: {
      getSession({ headers }: { headers: Headers }) {
        const key = headers.get('x-test-session');
        const found = key === null ? undefined : sessions.get(key);
        if (!found) return Promise.resolve(null);
        return prisma.client.user
          .findUniqueOrThrow({ where: { id: found.userId } })
          .then((user) => ({
            // Deliberately the same shape Better Auth returns, and no more.
            user: {
              id: user.id,
              email: user.email,
              name: user.name,
              emailVerified: user.emailVerified,
              twoFactorEnabled: user.twoFactorEnabled,
            },
            session: { id: found.sessionId, userId: user.id },
          }));
      },
    },
    handler: () => new Response(null, { status: 404 }),
  };

  const mail = new CapturingMailService();

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AUTH)
    .useValue(authStub)
    .overrideProvider(MailService)
    .useValue(mail)
    .compile();

  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  await configureApp(app, { webUrl: 'http://localhost:3100', isProduction: false });
  await app.init();

  const prisma = app.get(PrismaService);

  // Checking the variable we set is not enough: it proves our intention, not
  // the application's behaviour. Configuration passes through @nestjs/config
  // on the way to Prisma, and it once overrode this from a developer's .env,
  // pointing a suite that deletes rows at their own database. So ask the live
  // connection what it is actually attached to, and refuse to run otherwise.
  let connectedTo: string;
  try {
    const [connected] = await prisma.client.$queryRaw<
      { current_database: string }[]
    >`SELECT current_database()`;
    connectedTo = connected?.current_database ?? '(unknown)';
  } catch (cause) {
    // Almost always the test database simply is not up. Say so, rather than
    // leaving a developer to read a raw Prisma connection error.
    await app.close();
    throw new Error(
      `Could not reach the test database at ${describeHost(process.env.DATABASE_URL)}. ` +
        'Start it with "docker compose up -d postgres" and try again.',
      { cause },
    );
  }
  if (!connectedTo.endsWith('_test')) {
    await app.close();
    throw new Error(
      `The application connected to "${connectedTo}", not a _test database. ` +
        'Refusing to run: these tests delete rows. Check NODE_ENV=test is set ' +
        'and that nothing is overriding DATABASE_URL.',
    );
  }

  async function signIn(name: string): Promise<TestActor> {
    const token = randomUUID();
    const email = `${token}@paysora.test`;
    // User and Session ids are generated by Better Auth in production, so the
    // schema leaves them without a default; the harness supplies its own.
    const user = await prisma.client.user.create({
      data: { id: randomUUID(), name, email, emailVerified: true },
    });
    const session = await prisma.client.session.create({
      data: {
        id: randomUUID(),
        userId: user.id,
        token,
        expiresAt: new Date(Date.now() + 1000 * 60 * 60),
      },
    });
    sessions.set(token, { userId: user.id, sessionId: session.id });
    return {
      userId: user.id,
      sessionId: session.id,
      email,
      name,
      headers: { 'x-test-session': token },
    };
  }

  async function addMember(businessId: string, actor: TestActor, role: Role): Promise<string> {
    const membership = await prisma.client.membership.create({
      data: { businessId, userId: actor.userId, role },
    });
    return membership.id;
  }

  async function setActive(actor: TestActor, businessId: string | null): Promise<void> {
    await prisma.client.session.update({
      where: { id: actor.sessionId },
      data: { activeBusinessId: businessId },
    });
  }

  return {
    app,
    server: app.getHttpServer(),
    prisma,
    mail,
    signIn,
    addMember,
    setActive,
    async close() {
      await app.close();
    },
  };
}

/**
 * Removes the rows a test file created. Scoped to the users and businesses the
 * test made, so a stray run cannot empty a database someone else is using.
 */
export async function cleanUp(
  prisma: PrismaService,
  ids: { userIds: string[]; businessIds: string[] },
): Promise<void> {
  const { userIds, businessIds } = ids;
  if (businessIds.length > 0) {
    await prisma.client.auditLog.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.client.invitation.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.client.onboardingStep.deleteMany({ where: { businessId: { in: businessIds } } });
    await prisma.client.membership.deleteMany({ where: { businessId: { in: businessIds } } });
  }
  if (userIds.length > 0) {
    await prisma.client.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.client.membership.deleteMany({ where: { userId: { in: userIds } } });
  }
  if (businessIds.length > 0) {
    // The ledger is append-only, and the immutability trigger is statement-
    // level: deleting a business cascades to journal_entries and is refused
    // even when there are no rows to delete. TRUNCATE fires TRUNCATE triggers
    // rather than DELETE ones, so it is the only way past it — deliberately,
    // since it needs table-level privilege and no application code does it.
    await prisma.client.$executeRawUnsafe(
      'TRUNCATE journal_lines, journal_entries RESTART IDENTITY',
    );
    await prisma.client.business.deleteMany({ where: { id: { in: businessIds } } });
  }
  if (userIds.length > 0) {
    await prisma.client.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

/**
 * supertest types `response.body` as `any`, which would spread untyped values
 * through every assertion. This is the single place that narrowing happens,
 * so the tests themselves stay type-checked.
 */
export function json<T>(response: { body: unknown }): T {
  return response.body as T;
}

export interface BusinessRow {
  id: string;
  name: string;
  slug: string;
  type: string;
  defaultCurrency: string;
  vatRateBp: number;
  defaultPaymentTermsDays: number;
  invoiceNumberFormat: string;
  brandColor: string | null;
  tin: string | null;
  phone: string | null;
  vatRegistered: boolean;
  onboardingSteps?: { step: string }[];
}

export interface BusinessSummary {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface CurrentBusinessResponse {
  business: { id: string; slug: string; name: string; role: Role } | null;
}

export interface MembershipRow {
  id: string;
  role: Role;
}

export interface InvitationRow {
  id: string;
  email: string;
  role: Role;
}

export interface MembersResponse {
  members: MembershipRow[];
  invitations: InvitationRow[];
}

export interface ErrorResponse {
  statusCode: number;
  message: string;
}
