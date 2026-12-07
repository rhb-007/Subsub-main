-- 119. INTERNAL EVENTS: a hiring account invites one or more companies on its
-- roster to something that is not a job -- a holiday party, a performance
-- review, a training day, a safety meeting -- with a place and a time.
--   crew_events        -- the event, on the account that hosts it;
--   crew_event_invites -- one row per invited company, with their answer.
-- An event is canceled, never deleted: "we did tell them" is what gets asked.
-- Tables only, no ALTER TABLE, so the paste can be run twice.
CREATE TABLE IF NOT EXISTS crew_events (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  title        TEXT NOT NULL,
  location     TEXT,
  date         TEXT NOT NULL,
  start_time   TEXT,
  end_time     TEXT,
  notes        TEXT,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT,
  canceled_at  TEXT,
  canceled_by  TEXT
);
CREATE INDEX IF NOT EXISTS ix_crew_events_account ON crew_events(account_id, date);
CREATE TABLE IF NOT EXISTS crew_event_invites (
  event_id      TEXT NOT NULL REFERENCES crew_events(id) ON DELETE CASCADE,
  company_id    TEXT NOT NULL,
  response      TEXT NOT NULL DEFAULT 'pending',
  responded_at  TEXT,
  responded_by  TEXT,
  emailed_at    TEXT,
  invited_at    TEXT NOT NULL,
  PRIMARY KEY (event_id, company_id)
);
CREATE INDEX IF NOT EXISTS ix_crew_event_invites_company ON crew_event_invites(company_id);
