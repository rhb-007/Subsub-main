-- 121. The ways a homeowner reaches an account from its website -- a call, a
-- text, Facebook Messenger, WhatsApp -- the hours somebody is there, and the
-- messages that arrive through them.
--
-- contact_channels: one row per account. `settings` is the JSON
-- shared/contactchannels.js checks (hours, the numbers, the away reply). The
-- three columns beside it are what an inbound message is looked up by, so
-- each has a unique index: one number or Page answers for one account.
-- `messenger_token_enc` is the Page access token sealed with
-- INTEGRATION_SECRET_KEY, never returned to anybody.
--
-- lead_handles: who a Messenger sender (or a texting number) is, as a lead
-- on this account, so the second message lands on the same lead as the first.
--
-- channel_inbound: the provider's own message id, so a webhook delivered
-- twice records one message.
--
-- One paste, no ALTER TABLE; every statement can be run twice.

CREATE TABLE IF NOT EXISTS contact_channels (
  account_id          TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  settings            TEXT NOT NULL DEFAULT '{}',
  text_number         TEXT,
  whatsapp_number     TEXT,
  messenger_page_id   TEXT,
  messenger_token_enc TEXT,
  text_hook_at        TEXT,
  text_hook_error     TEXT,
  updated_by          TEXT,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_contact_channels_text ON contact_channels(text_number) WHERE text_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_contact_channels_whatsapp ON contact_channels(whatsapp_number) WHERE whatsapp_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_contact_channels_page ON contact_channels(messenger_page_id) WHERE messenger_page_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_handles (
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  channel     TEXT NOT NULL,
  handle      TEXT NOT NULL,
  lead_id     TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (account_id, channel, handle)
);
CREATE INDEX IF NOT EXISTS ix_lead_handles_lead ON lead_handles(lead_id);

CREATE TABLE IF NOT EXISTS channel_inbound (
  provider_id      TEXT PRIMARY KEY,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_message_id  TEXT,
  received_at      TEXT NOT NULL
);
