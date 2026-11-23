-- Gives every existing business the chart of accounts.
--
-- New workspaces get theirs inside the creation transaction (see
-- businesses.service.ts). This is for the ones that existed before the ledger
-- did. Idempotent: ON CONFLICT DO NOTHING means running it twice adds only
-- what is missing, so it is safe to re-run after adding an account to the
-- chart.
--
--   docker exec -i paysora-postgres psql -U paysora -d paysora \
--     < scripts/backfill-ledger-accounts.sql
--
-- uuidv7() is a Postgres 18 builtin, which keeps these ids consistent with
-- the time-ordered ids Prisma generates everywhere else.

INSERT INTO ledger_accounts
  (id, business_id, code, name, type, normal_balance, created_at, updated_at)
SELECT
  uuidv7(), b.id, c.code, c.name, c.type::ledger_account_type,
  c.normal_balance::normal_balance, now(), now()
FROM businesses b
CROSS JOIN (VALUES
  ('1000', 'Bank',                   'ASSET',     'DEBIT'),
  ('1100', 'Provider Clearing',      'ASSET',     'DEBIT'),
  ('1200', 'Accounts Receivable',    'ASSET',     'DEBIT'),
  ('1300', 'WHT Receivable',         'ASSET',     'DEBIT'),
  ('1400', 'Cash',                   'ASSET',     'DEBIT'),
  ('2000', 'VAT Payable',            'LIABILITY', 'CREDIT'),
  ('2100', 'Customer Credits',       'LIABILITY', 'CREDIT'),
  ('2200', 'Customer Deposits',      'LIABILITY', 'CREDIT'),
  ('3000', 'Opening Balance Equity', 'EQUITY',    'CREDIT'),
  ('4000', 'Revenue',                'INCOME',    'CREDIT'),
  ('4100', 'Late Fees',              'INCOME',    'CREDIT'),
  ('4900', 'FX Gain',                'INCOME',    'CREDIT'),
  ('5000', 'Provider Fees',          'EXPENSE',   'DEBIT'),
  ('5100', 'Bad Debt',               'EXPENSE',   'DEBIT'),
  ('5900', 'FX Loss',                'EXPENSE',   'DEBIT')
) AS c(code, name, type, normal_balance)
ON CONFLICT (business_id, code) DO NOTHING;

SELECT
  b.name AS business,
  COUNT(a.id) AS accounts
FROM businesses b
LEFT JOIN ledger_accounts a ON a.business_id = b.id
GROUP BY b.id, b.name
ORDER BY b.name;
