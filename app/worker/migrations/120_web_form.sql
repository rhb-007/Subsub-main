-- 120. The website lead form's words are the account's to edit.
--
-- web_form_settings: the line above the form, the consent statement, the
-- thanks shown after sending, and which trades the form offers. Blank means
-- the standard words. One row per account; no row is the standard form.
--
-- web_consent_texts: every consent statement a form was sent with, under the
-- hash the lead's consent row stores as its version (web-custom-<hash>), so
-- "what did they agree to" is answerable from the record, not from memory.
--
-- One paste, no ALTER TABLE; every statement can be run twice.

CREATE TABLE IF NOT EXISTS web_form_settings (
  account_id   TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  intro        TEXT,
  consent_text TEXT,
  thanks       TEXT,
  services     TEXT NOT NULL DEFAULT '[]',
  updated_by   TEXT,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS web_consent_texts (
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  hash        TEXT NOT NULL,
  text        TEXT NOT NULL,
  first_seen  TEXT NOT NULL,
  PRIMARY KEY (account_id, hash)
);
