-- 122. How each signature on an agreement is recorded: the signer's title and
-- the time zone the signing time is stated in.
--
-- A table rather than columns on agreements, because ALTER TABLE ... ADD
-- COLUMN is the one statement that cannot be run twice, and four of them is
-- four pastes. One row per side per agreement: 'sub' is the subcontractor's
-- signature, 'hiring' the hiring account's. The time itself stays on
-- agreements (signed_at / countersigned_at); this says how to read it.
--
-- The zone is STAMPED at signing, never read live, so an account that changes
-- its time zone later cannot move a signature.
CREATE TABLE IF NOT EXISTS agreement_signers (
  agreement_id TEXT NOT NULL REFERENCES agreements(id) ON DELETE CASCADE,
  side         TEXT NOT NULL CHECK (side IN ('sub','hiring')),
  title        TEXT NOT NULL,
  time_zone    TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (agreement_id, side)
);

-- The account's own time zone, when it has chosen one. With no row, the zone
-- is worked out from the account's state (shared/signstamp.js).
CREATE TABLE IF NOT EXISTS account_settings (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  time_zone  TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
