-- CreateEnum
CREATE TYPE "ledger_account_type" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "normal_balance" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "journal_direction" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "journal_source_type" AS ENUM ('INVOICE', 'PAYMENT', 'REFUND', 'CREDIT_NOTE', 'SETTLEMENT', 'WRITE_OFF', 'ADJUSTMENT', 'OPENING_BALANCE', 'FX_REVALUATION');

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ledger_account_type" NOT NULL,
    "normal_balance" "normal_balance" NOT NULL,
    "parent_id" TEXT,
    "provider_connection_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" TEXT NOT NULL,
    "business_id" TEXT NOT NULL,
    "entry_number" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "source_type" "journal_source_type" NOT NULL,
    "source_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "reverses_entry_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" TEXT NOT NULL,
    "entry_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "direction" "journal_direction" NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "client_id" TEXT,
    "invoice_id" TEXT,
    "position" INTEGER NOT NULL,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ledger_accounts_business_id_type_idx" ON "ledger_accounts"("business_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_business_id_code_key" ON "ledger_accounts"("business_id", "code");

-- CreateIndex
CREATE INDEX "journal_entries_business_id_occurred_at_idx" ON "journal_entries"("business_id", "occurred_at");

-- CreateIndex
CREATE INDEX "journal_entries_source_type_source_id_idx" ON "journal_entries"("source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_business_id_idempotency_key_key" ON "journal_entries"("business_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_business_id_entry_number_key" ON "journal_entries"("business_id", "entry_number");

-- CreateIndex
CREATE INDEX "journal_lines_account_id_currency_idx" ON "journal_lines"("account_id", "currency");

-- CreateIndex
CREATE INDEX "journal_lines_invoice_id_idx" ON "journal_lines"("invoice_id");

-- CreateIndex
CREATE INDEX "journal_lines_client_id_idx" ON "journal_lines"("client_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_lines_entry_id_position_key" ON "journal_lines"("entry_id", "position");

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "ledger_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ===========================================================================
-- Ledger guards
--
-- Everything below is hand-written. Prisma cannot express it, and these are
-- precisely the rules that must not depend on application code being correct:
-- a bug in a service, a stray psql session or a future migration all have to
-- fail against these. See docs/03-ledger-design.md sections 2 and 5.
-- ===========================================================================

-- Direction carries the sign, so there are no negative amounts to reason
-- about anywhere in the system.
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_amount_positive" CHECK ("amount" > 0);

-- ISO 4217 shape. Cheap, and it stops 'ngn' and 'Naira' entering the books.
ALTER TABLE "journal_lines"
  ADD CONSTRAINT "journal_lines_currency_format" CHECK ("currency" ~ '^[A-Z]{3}$');

-- ---------------------------------------------------------------------------
-- Invariant 1: every entry balances, per currency.
--
-- This is a DEFERRED constraint trigger, which matters: lines are inserted
-- one at a time, so the entry is unbalanced in the middle of every legitimate
-- write. The check therefore has to run at COMMIT, not per row. A multi-
-- currency entry must balance in each currency independently -- we never mix
-- currencies inside one balancing check.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION paysora_assert_entry_balanced() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  unbalanced RECORD;
  line_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO line_count
  FROM "journal_lines" WHERE "entry_id" = NEW."entry_id";

  -- A single-line entry cannot balance, and an entry with no lines is not an
  -- entry. Both indicate a caller that built the entry wrongly.
  IF line_count < 2 THEN
    RAISE EXCEPTION
      'journal entry % has % line(s): an entry needs at least two',
      NEW."entry_id", line_count;
  END IF;

  SELECT
    "currency",
    SUM(CASE WHEN "direction" = 'DEBIT'  THEN "amount" ELSE 0 END) AS debits,
    SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE 0 END) AS credits
  INTO unbalanced
  FROM "journal_lines"
  WHERE "entry_id" = NEW."entry_id"
  GROUP BY "currency"
  HAVING SUM(CASE WHEN "direction" = 'DEBIT'  THEN "amount" ELSE 0 END)
      <> SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE 0 END)
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'journal entry % does not balance in %: debits %, credits %',
      NEW."entry_id", unbalanced."currency", unbalanced.debits, unbalanced.credits;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "journal_lines_balanced"
  AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION paysora_assert_entry_balanced();

-- ---------------------------------------------------------------------------
-- Invariant 5: immutability.
--
-- Append-only is enforced here rather than trusted to the application.
-- Corrections are reversing entries; see paysora_reject_ledger_mutation's
-- message, which tells whoever hits this what to do instead.
--
-- Row-level, not statement-level, and the distinction matters. A statement-
-- level trigger fires even when the statement matches no rows, which makes
-- deleting a business impossible forever: the FK cascade issues a DELETE
-- against journal_entries whether or not the business has any. Row-level
-- fires per row, so a business with empty books deletes cleanly and a
-- business with entries does not -- which is the rule we actually want.
--
-- A DELETE matching zero rows therefore succeeds. That is harmless: nothing
-- was deleted. Removing real history still fails, and TRUNCATE remains the
-- only way to clear these tables, which needs table-level privilege and is
-- not something application code does.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION paysora_reject_ledger_mutation() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION
    '% on % is not allowed: the ledger is append-only. To correct an entry, post a reversing entry (reverses_entry_id) and then the correct one.',
    TG_OP, TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "journal_entries_immutable"
  BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION paysora_reject_ledger_mutation();

CREATE TRIGGER "journal_lines_immutable"
  BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION paysora_reject_ledger_mutation();

-- ---------------------------------------------------------------------------
-- Balances.
--
-- Derived, never stored on the account: a stored running total is the thing
-- that drifts. `balance` is signed in the account's normal direction, so a
-- positive Accounts Receivable balance means money owed to the business and a
-- negative one means the business owes the client.
--
-- The live query in balances.sql is kept as the fallback, and a test asserts
-- the two agree -- so a stale refresh can never quietly misreport.
-- ---------------------------------------------------------------------------
CREATE MATERIALIZED VIEW "ledger_account_balances" AS
SELECT
  a."business_id",
  l."account_id",
  a."code",
  a."normal_balance",
  l."currency",
  SUM(CASE WHEN l."direction" = 'DEBIT'  THEN l."amount" ELSE 0 END)::BIGINT AS "debits",
  SUM(CASE WHEN l."direction" = 'CREDIT' THEN l."amount" ELSE 0 END)::BIGINT AS "credits",
  (CASE WHEN a."normal_balance" = 'DEBIT'
     THEN SUM(CASE WHEN l."direction" = 'DEBIT'  THEN l."amount" ELSE -l."amount" END)
     ELSE SUM(CASE WHEN l."direction" = 'CREDIT' THEN l."amount" ELSE -l."amount" END)
   END)::BIGINT AS "balance"
FROM "journal_lines" l
JOIN "ledger_accounts" a ON a."id" = l."account_id"
GROUP BY a."business_id", l."account_id", a."code", a."normal_balance", l."currency";

-- Required for REFRESH MATERIALIZED VIEW CONCURRENTLY, which lets readers
-- keep using the view while it is being rebuilt.
CREATE UNIQUE INDEX "ledger_account_balances_account_currency_key"
  ON "ledger_account_balances" ("account_id", "currency");

CREATE INDEX "ledger_account_balances_business_code_idx"
  ON "ledger_account_balances" ("business_id", "code");
