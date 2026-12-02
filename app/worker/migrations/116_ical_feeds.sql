-- 116. A PRIVATE CALENDAR FEED PER PERSON, for Apple Calendar or anything else
-- that subscribes to an .ics address.
--
-- The token IS the access: anybody holding the address can read the feed, so
-- it is random, never derived, and replaced (not reused) when somebody asks
-- for a new address. A replaced feed is kept with revoked_at set, because "we
-- turned that address off on the 3rd" is a fact worth keeping. One live feed
-- per person per kind, held by the partial unique index.
CREATE TABLE IF NOT EXISTS ical_feeds (
  token         TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  time_zone     TEXT,
  created_at    TEXT NOT NULL,
  revoked_at    TEXT,
  last_read_at  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ical_feed_live ON ical_feeds(user_id, kind) WHERE revoked_at IS NULL;
