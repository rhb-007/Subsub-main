-- 117. SENDING FROM YOUR OWN EMAIL, AND OUTLOOK CALENDAR.
--
-- One paste, every statement IF NOT EXISTS, no ALTER TABLE.
--
-- mail_connections: the mailbox a person's lead emails go from. Per person,
-- because a lead email is written by a person. `provider` is gmail, outlook
-- or smtp. The secret is sealed (secretbox.js, INTEGRATION_SECRET_KEY): a
-- Gmail refresh token or an SMTP password. An Outlook mailbox holds no secret
-- of its own; it uses the Microsoft connection below.
CREATE TABLE IF NOT EXISTS mail_connections (
  user_id       TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  email         TEXT NOT NULL,
  secret_enc    TEXT,
  smtp_host     TEXT,
  smtp_port     INTEGER,
  smtp_user     TEXT,
  last_error    TEXT,
  connected_at  TEXT NOT NULL,
  last_used_at  TEXT
);

-- One use, fifteen minutes: the trip to Google or Microsoft and back.
CREATE TABLE IF NOT EXISTS mail_states (
  state       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    TEXT NOT NULL,
  return_to   TEXT,
  time_zone   TEXT,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  used_at     TEXT
);

-- A person's Microsoft connection: Outlook mail and Outlook Calendar share it.
CREATE TABLE IF NOT EXISTS ms_connections (
  user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ms_email           TEXT,
  refresh_enc        TEXT NOT NULL,
  time_zone          TEXT,
  jobs_on            INTEGER NOT NULL DEFAULT 1,
  sales_on           INTEGER NOT NULL DEFAULT 1,
  jobs_calendar_id   TEXT,
  sales_calendar_id  TEXT,
  last_synced_at     TEXT,
  last_error         TEXT,
  connected_at       TEXT NOT NULL
);

-- Which Outlook event is which visit or appointment, so a moved time updates
-- the event rather than adding a second one.
CREATE TABLE IF NOT EXISTS ms_events (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  item_key     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,
  synced_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, item_key)
);
