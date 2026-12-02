-- 115. KEEP MARKETS FROM OVERLAPPING, as an account setting.
--
-- One row per account. No row is the default: ON, a ZIP or a town belongs to
-- one market. Its own table rather than a column on crm_settings, because
-- ALTER TABLE ... ADD COLUMN is the one statement that cannot be pasted twice.
CREATE TABLE IF NOT EXISTS market_prefs (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  no_overlap  INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL
);
