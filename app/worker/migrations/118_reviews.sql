-- 118. REVIEWS: invitations, the reviews an account records, and replies.
--
-- The review platforms' own APIs need partner approval SubSub does not have
-- yet, so nothing here reads from them or posts to them. What is kept:
--   review_links    -- where the account's reviews live, per platform;
--   review_invites  -- one row per invitation sent, with what was opened and
--                      clicked, so the dashboard can say whether asking works;
--   review_entries  -- each review the account records, with its reply.
-- Tables only, no ALTER TABLE, so the paste can be run twice.
CREATE TABLE IF NOT EXISTS review_links (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  links       TEXT NOT NULL DEFAULT '{}',
  updated_at  TEXT,
  updated_by  TEXT
);
CREATE TABLE IF NOT EXISTS review_invites (
  id              TEXT PRIMARY KEY,
  token           TEXT NOT NULL UNIQUE,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id         TEXT,
  appointment_id  TEXT,
  to_name         TEXT,
  to_email        TEXT,
  channel         TEXT NOT NULL,
  source          TEXT NOT NULL,
  sent_at         TEXT,
  opened_at       TEXT,
  clicked_at      TEXT,
  clicks          TEXT NOT NULL DEFAULT '{}',
  created_by      TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_review_invites_account ON review_invites(account_id, created_at);
CREATE TABLE IF NOT EXISTS review_entries (
  id               TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform         TEXT NOT NULL,
  rating           INTEGER NOT NULL,
  author           TEXT,
  body             TEXT,
  reviewed_on      TEXT NOT NULL,
  url              TEXT,
  lead_id          TEXT,
  response         TEXT,
  response_status  TEXT NOT NULL DEFAULT 'none',
  responded_at     TEXT,
  responded_by     TEXT,
  created_by       TEXT,
  created_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE INDEX IF NOT EXISTS ix_review_entries_account ON review_entries(account_id, reviewed_on);
