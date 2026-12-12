-- SubSub schema — Phase 1 (persistence).
-- Mirrors the prototype's in-memory shape (companies/accounts/engagements/
-- memberships) directly, so the API layer is a thin translation rather than
-- a redesign. Compound/array fields (crews, coverage, docReview, categories,
-- assignments, etc.) are stored as JSON TEXT for now — the same shape the
-- UI already reads and writes — and can be normalized into their own tables
-- later if query patterns demand it (see DEPLOYMENT.pdf for the fully
-- normalized version of crews/documents/etc).

PRAGMA foreign_keys = ON;

-- A hiring company's workspace (what the UI calls an "account").
CREATE TABLE accounts (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  subdomain         TEXT UNIQUE NOT NULL,
  -- Who the account is. A general contractor and a subcontractor have no
  -- building list; the other three manage a standing portfolio and scope
  -- vendors to specific properties. A subcontractor is the one kind here that
  -- is HIRED rather than hiring, and it exists because the
  -- send-your-compliance-pack loop is aimed at them: without it a roofer had to
  -- call itself a general contractor to get a hireable account.
  --
  -- Note that a database grown through the migrations has NO check here at all:
  -- 003 added `kind` as plain TEXT on purpose, because constraining an existing
  -- table needs a full rebuild. So this list and a live database can disagree,
  -- and adding a kind means updating both this and 047. CHECK.sql reports which
  -- shape the database in front of you actually has.
  kind              TEXT NOT NULL DEFAULT 'general_contractor'
                      CHECK (kind IN ('general_contractor','subcontractor',
                                      'property_manager','building_owner',
                                      'portfolio_manager')),
  plan              TEXT NOT NULL DEFAULT 'basic' CHECK (plan IN ('basic','scale')),
  billing           TEXT NOT NULL DEFAULT 'monthly' CHECK (billing IN ('monthly','annual')),
  logo_key          TEXT,               -- R2 object key; NULL = default mark
  use_default_mark  INTEGER NOT NULL DEFAULT 1,
  trades            TEXT,               -- JSON array of category ids the account hires out;
                                         -- NULL = never chosen, which is not the same as none
  -- Stripe linkage. Stripe stays the source of truth for money; these are a
  -- local cache of what it last told us. subscription_status is Stripe's own
  -- vocabulary kept verbatim; NULL means nobody ever subscribed, which is not
  -- the same as canceled.
  -- Complimentary: Scale features without payment. Outranks Stripe rather
  -- than being inferred from the absence of a subscription.
  comped                 INTEGER NOT NULL DEFAULT 0,
  comp_note              TEXT,
  stripe_customer_id     TEXT,
  stripe_subscription_id TEXT,
  subscription_status    TEXT,
  current_period_end     TEXT,
  -- 013. Without this the app had to guess, and it guessed "renews" -- telling
  -- somebody who cancelled that they will be charged again is a support ticket,
  -- and telling somebody who did not that their access ends is worse.
  cancel_at_period_end   INTEGER NOT NULL DEFAULT 0,
  theme             TEXT,               -- JSON: {bg,surface,text,accent,btnText} — the two
                                         -- pages a subcontractor sees before signing in
                                         -- (sign-in + public application form); NULL = defaults
  -- 010. The branded hostname, as Cloudflare last reported it:
  --   NULL          never asked for
  --   'pending'     registered, certificate not issued yet
  --   'active'      live; the customer can open it
  --   'failed'      Cloudflare refused; hostname_error says what it said
  --   'removed'     deliberately taken down (downgrade, or account deleted)
  hostname_status   TEXT,
  -- Cloudflare's own words, kept verbatim. A paraphrase is not something
  -- support can search for.
  hostname_error    TEXT,
  hostname_checked_at TEXT,
  -- 023. The subcontractor this account has named to take urgent call-outs.
  -- Nothing dispatches itself until somebody sets it deliberately: a feature
  -- that spends money on its own should not arrive switched on.
  emergency_company_id TEXT,
  -- 031. An account is a company too, for the kinds that can be hired. The row
  -- is what somebody else's roster points at. CHECK.sql's m031_hireable_without
  -- and m031_others_with are the invariant: every hireable kind has one, and no
  -- other kind does.
  company_id        TEXT REFERENCES companies(id),
  -- 065. Auto-schedule a turnaround. NULL and 0 are both off, so every account
  -- that exists keeps assigning by hand until somebody ticks it. A unit
  -- between tenancies is empty and its scope came off a walk somebody already
  -- did, which is why this is about turnarounds and not about jobs -- and why
  -- it turns on the CHOOSING and the ASKING rather than the booking, which is
  -- still the crew's to grant.
  auto_turnaround   INTEGER,
  created_at        TEXT DEFAULT CURRENT_TIMESTAMP
);

-- A business in the world. One row no matter how many accounts engage them.
-- Deduped on license_number where present.
CREATE TABLE companies (
  id                 TEXT PRIMARY KEY,
  company             TEXT NOT NULL,
  contact              TEXT,
  phone                TEXT,
  email                TEXT,
  license              TEXT,             -- WA L&I license number, the dedup key
  ubi                  TEXT,
  license_check        TEXT,             -- JSON: cached verifyLicense() result
  city                 TEXT,
  state                TEXT,
  zip                  TEXT,
  mail_street          TEXT,
  mail_city            TEXT,
  mail_state           TEXT,
  mail_zip             TEXT,
  crews                TEXT NOT NULL DEFAULT '[]',   -- JSON: [{id,name,available,unavailableDays,members:[{name,role}]}]
  coverage             TEXT NOT NULL DEFAULT '{}',   -- JSON: {mode:'cities'|'radius', cities:[...], radii:[{zip,miles}]}
  available            INTEGER NOT NULL DEFAULT 1,
  unavailable_days     TEXT NOT NULL DEFAULT '[]',   -- JSON array of YYYY-MM-DD
  warranty             TEXT,             -- JSON
  insurance            INTEGER NOT NULL DEFAULT 0,   -- has a file uploaded (filename lives in doc_files)
  bond                 INTEGER NOT NULL DEFAULT 0,
  contract             INTEGER NOT NULL DEFAULT 0,
  w9                   INTEGER NOT NULL DEFAULT 0,
  doc_files            TEXT NOT NULL DEFAULT '{}',   -- JSON: {insurance,bond,contract,w9: filename}
  notify               TEXT NOT NULL DEFAULT '{"email":true,"sms":false}', -- JSON
  -- 030. What their QR code carries. Minted on first use rather than
  -- backfilled: a code nobody has been told about is just a column.
  connect_code         TEXT,
  -- 038. Overflow eligibility. Opting in is theirs to do; overflow_since is
  -- when they did, and is NOT what the three-month rule counts from -- that
  -- runs from when they joined, or this column would make a year-old
  -- subcontractor "too new" for a quarter.
  overflow_opt_in      INTEGER NOT NULL DEFAULT 0,
  overflow_trades      TEXT NOT NULL DEFAULT '[]',   -- JSON array of category ids
  overflow_since       TEXT,
  created_at           TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX idx_companies_license ON companies(license) WHERE license IS NOT NULL AND license != '';

-- The account <-> company relationship. Everything relationship-specific.
CREATE TABLE engagements (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status         TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','active','paused','ended')),
  doc_review     TEXT NOT NULL DEFAULT '{}',   -- JSON: per-kind {status,limits,checks,overrides,verifiedBy,verifiedAt,note}
  categories     TEXT NOT NULL DEFAULT '[]',   -- JSON array of trade ids this company covers for this account
  caps           TEXT NOT NULL DEFAULT '[]',   -- JSON array of capability ids
  rating         REAL NOT NULL DEFAULT 0,
  rated_jobs     INTEGER NOT NULL DEFAULT 0,
  accepted       INTEGER NOT NULL DEFAULT 0,
  declined       INTEGER NOT NULL DEFAULT 0,
  auto_schedule  INTEGER NOT NULL DEFAULT 0,
  -- 058. 'subcontractor' or 'handyman'. NULL means subcontractor, which is
  -- what every row written before this is. Per-engagement and never on
  -- `companies`, because that row is shared: one account's handyman is
  -- another account's contractor.
  engaged_as     TEXT,
  notes          TEXT,
  invited_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (account_id, company_id)
);
CREATE INDEX idx_engagements_account ON engagements(account_id);
CREATE INDEX idx_engagements_company ON engagements(company_id);

-- A person. Global identity — one login, many memberships.
CREATE TABLE users (
  id             TEXT PRIMARY KEY,
  auth_id        TEXT UNIQUE,        -- external auth provider's subject id
  name           TEXT NOT NULL,
  email          TEXT UNIQUE NOT NULL,
  phone          TEXT,
  notify         TEXT,               -- 018. JSON: {email,sms}; NULL = never chosen
  avatar_key     TEXT,               -- 032. R2 object key; a person's photograph,
                                     -- which is not a company logo and sits behind auth
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Joins a user to an account with a role. A contractor membership carries
-- company_id (which company they represent there); admin/pm do not.
CREATE TABLE memberships (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- admin | pm | owner | contractor. No CHECK: widening one in SQLite means
  -- rebuilding the table, and the API validates the role on every write.
  role           TEXT NOT NULL,
  company_id     TEXT REFERENCES companies(id),   -- set when role = 'contractor'
  -- Which flat, door or unit, when role = 'tenant'. Free text: "4B",
  -- "Flat 2, rear" and "Shop 3" are all real answers and none of them parse.
  unit           TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, account_id)
);
CREATE INDEX idx_memberships_account ON memberships(account_id);
CREATE INDEX idx_memberships_user ON memberships(user_id);

-- Every project fact lives here.
CREATE TABLE jobs (
  id                  TEXT PRIMARY KEY,
  account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  client              TEXT,
  address             TEXT,
  area                TEXT,            -- city label from the AREAS list
  zip                 TEXT,
  property_id         TEXT,            -- set when the job is at a managed property
  lat                 REAL,
  lng                 REAL,
  sqft                INTEGER,
  stories             INTEGER,
  date                TEXT,            -- YYYY-MM-DD start date
  time                TEXT DEFAULT '07:00',
  trades              TEXT NOT NULL DEFAULT '[]',  -- JSON array of trade ids
  scope               TEXT,
  material_source     TEXT,                       -- the display line: "ABC Supply — Ballard"
  material_supplier   TEXT,                       -- its id from shared/suppliers.js, or 'other'
  material_branch     TEXT,
  materials_paid_by   TEXT,
  measurement_docs    TEXT NOT NULL DEFAULT '[]',  -- JSON: [{key,name,uploadedAt}]
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
  completed_at        TEXT,
  notes               TEXT,
  created_by          TEXT REFERENCES users(id),
  -- A building owner can raise work on their own property, but it must not
  -- reach a subcontractor until the account has priced it and agreed to it.
  -- requested_by set with approved_at null is a request; both set is a job.
  requested_by        TEXT REFERENCES users(id),
  approved_at         TEXT,
  -- 020/021. A report taken back by the person who made it, and a request the
  -- account turned down. Both keep the row: the question afterwards is what was
  -- asked for and what happened to it.
  withdrawn_at        TEXT,
  withdrawn_note      TEXT,
  declined_at         TEXT,
  declined_note       TEXT,
  -- 022. What a tenant actually reported. `photos` is a JSON array of R2 keys;
  -- `report_detail` holds { problem, started, words, unit } and `scope` is
  -- composed from it, so a contractor still reads one sentence.
  photos              TEXT,
  report_detail       TEXT,
  severity            TEXT,           -- 023. app/shared/severity.js decides it
  -- 025. Last activity, so a job somebody is working on floats. Deliberately
  -- not completed_at, which holds a date with no time.
  updated_at          TEXT,
  created_at          TEXT DEFAULT CURRENT_TIMESTAMP,
  -- 060. Who has to be there to let somebody in: tenant | manager | none.
  -- NULL means not answered, and `accessFor` falls back to the rule 019 has
  -- been running (a tenant's own report waits on that tenant, anything else is
  -- booked straight away). Only 'tenant' costs a round trip.
  access         TEXT,
  -- 062. WHICH tenant has to be let in, when it is not the person who asked.
  -- Deliberately not `requested_by`: that column means who asked for the work
  -- and is what the Work requests panel reads, so writing a tenant into it
  -- would put a sentence on a dashboard saying they asked for something they
  -- never asked for. NULL keeps 019's rule -- the only person who can confirm
  -- a window is whoever reported the repair.
  access_user_id TEXT REFERENCES users(id)
);
CREATE INDEX idx_jobs_account_status ON jobs(account_id, status);

-- One work order per trade per job. Immutable once issued — to change
-- terms, void (status stays but a `voided_at` is set — see below) and
-- reissue as a new row; never UPDATE trade_scope/value_cents after issuing.
CREATE TABLE work_orders (
  id                 TEXT PRIMARY KEY,
  wo_number          TEXT UNIQUE NOT NULL,   -- WO-1234
  job_id             TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  trade              TEXT NOT NULL,
  company_id         TEXT NOT NULL REFERENCES companies(id),
  engagement_id      TEXT NOT NULL REFERENCES engagements(id),
  crew_name          TEXT,
  trade_scope        TEXT,
  value_cents        INTEGER,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  auto_scheduled     INTEGER NOT NULL DEFAULT 0,
  response_window    TEXT,             -- e.g. '24h'; NULL when auto-scheduled
  respond_by         TEXT,
  responded_at       TEXT,
  rating             INTEGER,          -- 1-5, set after job completion
  distance           REAL,
  in_range           INTEGER,
  signed_file_key    TEXT,
  voided_at          TEXT,
  -- 024. Hourly work. value_cents keeps meaning the most this work order can
  -- cost -- rate x cap for an hourly one -- so every total already written
  -- against it goes on working untouched.
  pay_kind           TEXT NOT NULL DEFAULT 'fixed',   -- 'fixed' | 'hourly'
  rate_cents         INTEGER,
  cap_hours          REAL,
  -- 034. Retainage held back from each release, in basis points.
  retainage_bps      INTEGER NOT NULL DEFAULT 0,
  -- 036. Whether the subcontractor is supplying materials. 'labor_only' is a
  -- declaration somebody signs rather than an absence nobody recorded, and it
  -- moves the lien exposure UP to the hiring account's own supply house.
  scope_kind         TEXT NOT NULL DEFAULT 'labor_materials',
  issued_at          TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (job_id, trade, voided_at)    -- one *live* WO per trade per job (voided ones don't collide)
);
CREATE INDEX idx_wo_company ON work_orders(company_id, status);
CREATE INDEX idx_wo_job ON work_orders(job_id);
CREATE INDEX idx_wo_engagement ON work_orders(engagement_id);

-- Cached WA L&I registry checks. Keep every check rather than overwriting —
-- when a dispute turns on whether someone was registered on the day they
-- worked, the history is the answer.
CREATE TABLE license_checks (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id                TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  state                     TEXT,      -- which state's registry this check ran against (WA, OR, CT, IA, IL, TX, DC)
  status                    TEXT,      -- ACTIVE / EXPIRED / SUSPENDED / NOT_FOUND / UNSUPPORTED_STATE
  license_type              TEXT,
  effective_date            TEXT,
  expiration_date           TEXT,
  suspend_date              TEXT,
  bond_amount_cents         INTEGER,
  bond_surety               TEXT,
  insurance_coverage_cents  INTEGER,
  insurance_carrier         TEXT,
  field_mapping_verified    INTEGER NOT NULL DEFAULT 0,  -- see STATE_LICENSING_APIS.md — only WA's field
                                                          -- names come from confirmed dataset knowledge;
                                                          -- every other state's are best-effort guesses
                                                          -- from search results, not a live schema check
  raw                       TEXT,      -- full JSON response — the source of truth if the mapping above is wrong
  checked_at                TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_license_checks_company ON license_checks(company_id, checked_at);

-- Uniform orders (Scale-plan feature).
CREATE TABLE uniform_orders (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  items          TEXT NOT NULL DEFAULT '[]',  -- JSON: [{sku,label,size,qty}]
  note           TEXT,
  ship           TEXT,                        -- JSON: {street,city,state,zip}
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_uniform_orders_account ON uniform_orders(account_id);

-- Service calls (warranty / callback) raised against a completed job.
CREATE TABLE service_calls (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id         TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  trade          TEXT NOT NULL,
  company_id     TEXT NOT NULL REFERENCES companies(id),
  crew_name      TEXT,
  kind           TEXT NOT NULL CHECK (kind IN ('warranty','callback')),
  issue          TEXT,
  return_date    TEXT,
  status         TEXT NOT NULL DEFAULT 'awaiting-confirmation'
                 CHECK (status IN ('awaiting-confirmation','scheduled','resolved')),
  sub_note       TEXT,
  raised_by      TEXT,
  raised_at      TEXT DEFAULT CURRENT_TIMESTAMP,
  confirmed_at   TEXT,
  resolved_at    TEXT
);
CREATE INDEX idx_service_calls_account ON service_calls(account_id);

-- Append-only audit log.
CREATE TABLE events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id     TEXT,
  actor_id       TEXT,
  kind           TEXT NOT NULL,   -- wo.issued, wo.accepted, job.completed, doc.uploaded, doc.reviewed, ...
  subject_id     TEXT,
  payload        TEXT,            -- JSON
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_events_account ON events(account_id, created_at);

-- ---------------------------------------------------------------------------
-- Properties (portfolio / property managers)
-- ---------------------------------------------------------------------------
-- A property belongs to one account. An engagement can be scoped to specific
-- properties; scoped to none means "available everywhere on this account",
-- which is how a general contractor uses it.
CREATE TABLE properties (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  address     TEXT,
  city        TEXT,
  state       TEXT,
  zip         TEXT,
  units       INTEGER,
  notes       TEXT,
  -- 039. account_id means WHO OPERATES IT; this means who owns it. Equal for
  -- every row that existed before 039, which is the truthful backfill -- and
  -- the reason 040 exists, since that equality cannot tell a building an agent
  -- owns from one they merely typed in. CHECK.sql's m039_unowned must read 0.
  owner_account_id TEXT REFERENCES accounts(id),
  -- 040. Said out loud, with a name and a date against it: this firm owns this
  -- building. Per building, never per account, and it never outranks ownership.
  owner_declared_at TEXT,
  owner_declared_by TEXT REFERENCES users(id),
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  occupied_units INTEGER
);
-- 084. occupied_units: how many units are lived in, typed by the manager. NULL
-- is "not said" and is billed as full. Never more than units -- CHECK.sql
-- counts it. The comment sits out here because a comment before the last
-- column makes SQLite's DROP COLUMN rewrite the table into invalid SQL.
CREATE INDEX idx_properties_account ON properties(account_id);

-- Which properties an engagement is scoped to. No rows = every property.
-- Which properties a membership may see. No rows means no restriction, which
-- is what an admin or project manager has; a building owner is scoped to the
-- buildings listed here and an owner with none listed sees nothing.
CREATE TABLE membership_properties (
  membership_id  TEXT NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
  property_id    TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, property_id)
);
CREATE INDEX idx_mp_membership ON membership_properties(membership_id);
CREATE INDEX idx_mp_property ON membership_properties(property_id);

-- 053. The same thing one axis over: a PROJECT manager narrowed to named jobs.
-- A general contractor has no buildings, so membership_properties gives their
-- pm seat nothing to be scoped by. No rows means no restriction, which is what
-- leaves every seat that existed before this untouched.
CREATE TABLE membership_jobs (
  membership_id TEXT NOT NULL REFERENCES memberships(id) ON DELETE CASCADE,
  job_id        TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  PRIMARY KEY (membership_id, job_id)
);
CREATE INDEX idx_mj_membership ON membership_jobs(membership_id);
CREATE INDEX idx_mj_job ON membership_jobs(job_id);

CREATE TABLE engagement_properties (
  engagement_id TEXT NOT NULL REFERENCES engagements(id) ON DELETE CASCADE,
  property_id   TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  PRIMARY KEY (engagement_id, property_id)
);
CREATE INDEX idx_engagement_properties_property ON engagement_properties(property_id);

-- ---------------------------------------------------------------------------
-- Change orders
-- ---------------------------------------------------------------------------
-- A work order is never edited once accepted. Every change is a numbered
-- change order the other side accepts or declines, so the original stays
-- intact and the revised value is derived. Either side can raise one.
CREATE TABLE change_orders (
  id                TEXT PRIMARY KEY,
  work_order_id     TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL,            -- 1, 2, 3 … per work order
  kind              TEXT NOT NULL,               -- added | deducted | no_cost
  origin            TEXT NOT NULL CHECK (origin IN ('gc','sub')),
  scope             TEXT NOT NULL,
  value_delta_cents INTEGER NOT NULL DEFAULT 0,  -- negative for deductions
  status            TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','accepted','declined','expired')),
  raised_by         TEXT REFERENCES users(id),
  raised_at         TEXT DEFAULT CURRENT_TIMESTAMP,
  respond_by        TEXT,
  responded_at      TEXT,
  note              TEXT,
  UNIQUE (work_order_id, seq)
);
CREATE INDEX idx_change_orders_wo ON change_orders(work_order_id, status);

-- The revised value is derived, never stored on the work order.
CREATE VIEW work_order_revised AS
SELECT w.id,
       w.value_cents AS original_cents,
       w.value_cents + COALESCE(SUM(CASE WHEN c.status = 'accepted'
                                         THEN c.value_delta_cents END), 0) AS revised_cents,
       COUNT(CASE WHEN c.status = 'pending' THEN 1 END) AS pending_count
FROM work_orders w
LEFT JOIN change_orders c ON c.work_order_id = w.id
GROUP BY w.id;

-- ---------------------------------------------------------------------------
-- Platform console (SubSub's own staff) — see DEPLOYMENT.pdf section 9
-- ---------------------------------------------------------------------------
-- Deliberately NOT a role in the app's own role table: staff get a separate
-- surface on a separate hostname, checked server-side on every route.
CREATE TABLE superadmins (
  user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT NOT NULL CHECK (role IN ('superadmin','standard')),
  finance      INTEGER NOT NULL DEFAULT 0,   -- may see revenue (superadmin only)
  impersonate  INTEGER NOT NULL DEFAULT 0,   -- may sign in as an account (superadmin only)
  created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Per-account activity stream. The app writes it; the console reads it.
-- Store the rendered sentence at write time: the rows it referenced change.
CREATE TABLE activity (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  at          TEXT NOT NULL,
  user_id     TEXT REFERENCES users(id),   -- NULL for system / staff actions
  kind        TEXT NOT NULL,               -- login, doc_verified, wo_issued, plan_changed, …
  text        TEXT NOT NULL,
  meta        TEXT                         -- JSON, optional
);
CREATE INDEX idx_activity_account_at ON activity(account_id, at DESC);
CREATE INDEX idx_activity_user_at    ON activity(user_id, at DESC);

-- Append-only subscription history. Current account state cannot tell you what
-- expansion or churn happened in a given month; this can, and it is
-- unrecoverable if not kept. MRR is normalized: annual ÷ 12.
CREATE TABLE subscription_events (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  at              TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN
                    ('created','upgraded','downgraded','cycle','canceled','reactivated','comped')),
  from_plan       TEXT,
  to_plan         TEXT,
  cycle           TEXT CHECK (cycle IN ('monthly','annual')),
  mrr_delta_cents INTEGER NOT NULL DEFAULT 0,
  source          TEXT NOT NULL DEFAULT 'stripe'   -- stripe | platform_admin | system
);
CREATE INDEX idx_subscription_events_month ON subscription_events(substr(at, 1, 7));

-- Mirrored from Stripe webhooks. Stripe stays the source of truth for money
-- collected — never derive revenue from the accounts table alone.
CREATE TABLE invoices (
  id            TEXT PRIMARY KEY,                -- Stripe invoice id
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  amount_cents  INTEGER NOT NULL,
  status        TEXT NOT NULL,                   -- paid | open | void | uncollectible
  period_start  TEXT NOT NULL,
  period_end    TEXT NOT NULL,
  paid_at       TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0       -- dunning visibility
);
CREATE INDEX idx_invoices_account ON invoices(account_id);

-- Nightly rollup, so MRR-over-time doesn't scan live tables and yesterday's
-- number stays yesterday's number.
CREATE TABLE platform_daily_stats (
  day                 TEXT PRIMARY KEY,
  mrr_cents           INTEGER NOT NULL,
  arr_cents           INTEGER NOT NULL,
  accounts_basic      INTEGER NOT NULL,
  accounts_scale      INTEGER NOT NULL,
  accounts_annual     INTEGER NOT NULL,
  new_accounts        INTEGER NOT NULL,
  conversions         INTEGER NOT NULL,
  churned             INTEGER NOT NULL,
  gmv_accepted_cents  INTEGER NOT NULL,
  basic_at_limit      INTEGER NOT NULL          -- the upgrade pipeline
);

-- ---------------------------------------------------------------------------
-- Public-endpoint rate limiting
-- ---------------------------------------------------------------------------
-- A Worker keeps no state between requests, so the ceiling on the two
-- unauthenticated endpoints (signup and apply) lives here. One row per
-- (bucket, window); the window is a truncated timestamp, so rows age out on
-- their own and a sweep is optional rather than required.
CREATE TABLE rate_limits (
  bucket   TEXT NOT NULL,
  window   TEXT NOT NULL,
  hits     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window)
);
CREATE INDEX idx_rate_limits_window ON rate_limits(window);

-- ---------------------------------------------------------------------------
-- Outbound email
-- ---------------------------------------------------------------------------
-- What was actually sent, from the app's own side. Bodies are not stored: they
-- are reconstructible from the template, and keeping a copy of every notice
-- means keeping personal data with no expiry story.
CREATE TABLE email_log (
  id           TEXT PRIMARY KEY,
  account_id   TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  company_id   TEXT REFERENCES companies(id) ON DELETE SET NULL,
  to_email     TEXT NOT NULL,
  kind         TEXT NOT NULL,          -- doc_request | wo_issued | application_received
  subject      TEXT NOT NULL,
  status       TEXT NOT NULL,          -- sent | failed
  provider_id  TEXT,
  error        TEXT,
  sent_by      TEXT REFERENCES users(id),
  at           TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_email_log_account_at ON email_log(account_id, at DESC);
CREATE INDEX idx_email_log_company ON email_log(company_id, at DESC);

-- One-time invite links a customer generates and sends themselves.
--
-- The public application form at a customer's own subdomain is a Scale
-- feature: it is always on and a contractor can find it unprompted. This is
-- the Basic equivalent and deliberately weaker -- the customer has to hand
-- out each link, one contractor at a time -- so the two do not collapse into
-- the same thing.
--
-- The token is the credential. It is the only thing standing between a
-- stranger and a row in someone's contractor list, so it is generated from
-- crypto.getRandomValues, expires, and is spent on first use.
-- An invitation to become a tenant of a building. Separate from sub_invites
-- because the two are accepted by answering completely different questions:
-- a company, a licence and a trade list on one side, a building and a
-- password on the other.
CREATE TABLE tenant_invites (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- NULL means the tenant picks from the account's buildings when they
  -- accept, which is how one link on a noticeboard would be used.
  property_id  TEXT REFERENCES properties(id) ON DELETE CASCADE,
  token        TEXT UNIQUE NOT NULL,
  label        TEXT,
  created_by   TEXT REFERENCES users(id),
  created_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  expires_at   TEXT NOT NULL,
  -- Only set when something actually left, by email or by text. An invite
  -- marked sent that never went is worse than one marked nothing.
  sent_at      TEXT,
  used_at      TEXT,
  user_id      TEXT REFERENCES users(id),
  revoked_at   TEXT
);

-- The same idea for the people who work at the account -- see migration 028
-- for why this is not a row in the table above.
CREATE TABLE user_invites (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token       TEXT UNIQUE NOT NULL,
  email       TEXT,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  expires_at  TEXT NOT NULL,
  sent_at     TEXT,
  used_at     TEXT,
  revoked_at  TEXT
);
CREATE INDEX idx_user_invites_account ON user_invites(account_id, created_at);
CREATE INDEX idx_tenant_invites_account ON tenant_invites(account_id);

CREATE TABLE sub_invites (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  token       TEXT UNIQUE NOT NULL,
  -- Who it was meant for, so a list of outstanding links is readable. Not
  -- enforced against what the applicant then types: a link passed on to the
  -- right person at the wrong company is still a real application.
  label       TEXT,
  -- Where SubSub sent it, and when it went. sent_at stays null for a link
  -- the account made to hand over itself -- see migration 027.
  email        TEXT,
  phone        TEXT,
  contact      TEXT,
  company_name TEXT,
  sent_at      TEXT,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  expires_at  TEXT NOT NULL,
  -- Set on use. A spent invite is kept rather than deleted: the customer's
  -- list should be able to say "accepted", not just go quiet.
  used_at     TEXT,
  company_id  TEXT REFERENCES companies(id),
  revoked_at  TEXT,
  -- 059. What they will be to this account once they arrive -- subcontractor
  -- or handyman. A held intention rather than a fact about anybody, applied
  -- to the engagement at redemption, correctable until then. NULL means
  -- subcontractor, exactly as it does on `engagements`.
  engaged_as  TEXT
);
CREATE INDEX idx_sub_invites_account ON sub_invites(account_id, created_at DESC);

-- Stripe retries a webhook until it gets a 2xx, and will deliver the same
-- event twice on its own. Every handler writes something, so "have I seen
-- this event id" is the difference between one upgrade and three rows saying
-- so.
CREATE TABLE stripe_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  received_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_accounts_stripe_customer ON accounts(stripe_customer_id);


-- ===========================================================================
-- EVERYTHING BELOW ARRIVED BY MIGRATION
-- ===========================================================================
--
-- This file and worker/migrations/ are two records of one database, and they
-- have to agree. This file is what a FRESH database is built from -- a new
-- environment, a preview, and every Worker test that calls freshDb(). The
-- migrations are what the LIVE database was built from, one hand-run paste at
-- a time.
--
-- They stopped agreeing somewhere around 010 and nobody noticed for
-- thirty-five migrations, because nothing compared them. By 045 this file was
-- missing twenty-six tables, eighty indexes and thirty columns, which had two
-- costs. A fresh install was born broken -- CHECK.sql could not even be RUN
-- against it, so the one tool for spotting the drift was disabled by the
-- drift. And every Worker test got a database no customer has: a route reading
-- a post-010 column threw "no such column", which the Worker deliberately
-- reports as `migration_needed` rather than a 500, so a real bug read as a
-- database behind the code and a route that quietly does nothing when a column
-- is missing passed while writing nothing at all.
--
-- `npm run test:schemadrift` is the check that was missing. ADD A COLUMN OR A
-- TABLE HERE IN THE SAME CHANGE AS THE MIGRATION, not afterwards.
--
-- The blocks below are lifted verbatim from the migration that introduced
-- them, comments included, and IF NOT EXISTS is kept: these statements are
-- read by people who are about to run something against a real database, and
-- the reasoning is the half worth having.

-- ---------------------------------------------------------------------------
-- 025 / 031 — two indexes on tables that already existed
-- ---------------------------------------------------------------------------

-- Jobs with recent activity float to the top of the list, so the ordering key
-- is indexed with the scope it is always read under.
CREATE INDEX IF NOT EXISTS idx_jobs_updated ON jobs(account_id, updated_at);

-- Two accounts must never share one company row. Partial, because most
-- accounts have none and NULL is the ordinary case rather than an error.
CREATE UNIQUE INDEX IF NOT EXISTS ux_accounts_company
  ON accounts(company_id) WHERE company_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 011 — outbound text messages
-- ---------------------------------------------------------------------------

-- Every SMS SubSub sends, what it cost and what it was billed at.
--
-- Nothing writes to this yet -- SMS is not wired up. It exists now because
-- the platform console reports SMS usage and revenue, and a dashboard metric
-- backed by a number typed into the interface is a number that will still be
-- wrong the day it starts mattering. Backed by this, the tile reads zero
-- today and starts being true the moment the first message is sent, with no
-- further console work.
--
-- Two money columns, deliberately:
--
--   cost_cents    what the carrier charges us. A cost, not revenue.
--   billed_cents  what the account is charged for it. Zero while messages
--                 are included in a plan; the margin between the two is the
--                 whole reason to record both rather than inferring one.
CREATE TABLE IF NOT EXISTS sms_log (
  id           TEXT PRIMARY KEY,
  account_id   TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  company_id   TEXT REFERENCES companies(id) ON DELETE SET NULL,
  to_phone     TEXT NOT NULL,
  kind         TEXT NOT NULL,                   -- wo_issued | doc_request | reminder | …
  -- Carriers bill per 160-character segment, not per message, so a long
  -- message is several. Counting messages would understate the bill.
  segments     INTEGER NOT NULL DEFAULT 1,
  cost_cents   INTEGER NOT NULL DEFAULT 0,
  billed_cents INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL,                   -- sent | failed
  provider_id  TEXT,
  error        TEXT,
  at           TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sms_log_at ON sms_log(at);

CREATE INDEX IF NOT EXISTS idx_sms_log_account_at ON sms_log(account_id, at DESC);

-- ---------------------------------------------------------------------------
-- 012 — staff acting as a customer
-- ---------------------------------------------------------------------------

-- Staff acting inside a customer's account, for as long as it takes to see
-- what they are seeing.
--
-- "Sign in as this account" set the browser's idea of who it was and handed
-- over nothing the API would accept: the staff member's own login has no
-- membership in the customer's account, so every call was refused and the
-- app fell back to its last resort -- role "contractor" with no contractor
-- record -- and showed an empty screen. The button had been advertising a
-- session it could not issue.
--
-- The grant is this row, not the header carrying it. That is the whole
-- point: it expires on its own, it can be handed back, and it is one
-- account and one identity rather than a general-purpose key. A token that
-- leaks is worth half an hour of one customer's account and is revocable
-- the moment anybody notices, which is not true of a signed blob nobody can
-- take back.
--
-- It also cannot reach the platform console: /api/platform/* authenticates
-- staff separately and never consults this table, so an impersonation
-- session can do what the customer can do and nothing more.
CREATE TABLE IF NOT EXISTS impersonation_sessions (
  token           TEXT PRIMARY KEY,          -- 32 bytes from crypto.getRandomValues, hex
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Whose seat they are sitting in. An admin of that account, so the role
  -- and permissions are the customer's own rather than anything invented.
  act_as_user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- And who is really doing it. Every request under this token is
  -- attributable to a person, which is what makes the banner's promise
  -- ("actions are recorded") true rather than decorative.
  staff_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason          TEXT,
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at      TEXT NOT NULL,
  ended_at        TEXT                       -- set when handed back, before it expires
);

CREATE INDEX IF NOT EXISTS idx_impersonation_account
  ON impersonation_sessions(account_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 019 — proposed visit times
-- ---------------------------------------------------------------------------

-- Migration 019 — a proposed time for a repair, confirmed by the tenant.
--
-- A report used to go from "contractor assigned" to "done" with the person
-- who lives there told nothing about when anybody would turn up. A visit is
-- the manager's (or the contractor's) proposed date and window, which the
-- tenant confirms or declines in the app. Only a confirmed visit puts a
-- date on the job and reads as "Scheduled" to the tenant.
--
-- One live visit per job: proposing again supersedes whatever was there.
--
--   npx wrangler d1 execute subsub-db --config=wrangler.toml \
--     --file=./worker/migrations/019_visits.sql
--
-- Safe to re-run.
CREATE TABLE IF NOT EXISTS visits (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id        TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  proposed_by   TEXT REFERENCES users(id),
  date          TEXT NOT NULL,           -- YYYY-MM-DD
  start_time    TEXT,                    -- HH:MM, 24h
  end_time      TEXT,
  note          TEXT,                    -- from whoever proposed it
  -- proposed | confirmed | declined | superseded
  status        TEXT NOT NULL DEFAULT 'proposed',
  tenant_note   TEXT,                    -- why it doesn't work, when it doesn't
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  responded_at  TEXT,
  -- 061. The contractor's half. `responded_at` and `tenant_note` stay the
  -- TENANT's -- giving them a second meaning would make every row written
  -- before 061 ambiguous about who it was that answered. `status` is the
  -- COMBINED verdict: proposed while anybody who must agree has not.
  contractor_at   TEXT,
  contractor_note TEXT,
  -- 064. The hiring side's own leg, which is what makes the three parties a
  -- CHAIN rather than a broadcast. They agree to their own proposal by making
  -- it, and have agreed to nothing when the contractor comes back with a
  -- different time -- so this is the middle link, and NULL on a row written
  -- before it means that row settles on exactly the parties it always did.
  manager_at      TEXT,
  company_id      TEXT
);
-- 098. visits.company_id: whose appointment this is. NULL is one for the whole
-- job. (After the table, because a comment before the last column breaks
-- SQLite's DROP COLUMN rewrite.)

CREATE INDEX IF NOT EXISTS idx_visits_job ON visits(job_id);
CREATE INDEX IF NOT EXISTS ix_visits_job_company ON visits(job_id, company_id);

CREATE INDEX IF NOT EXISTS idx_visits_account ON visits(account_id);

-- ---------------------------------------------------------------------------
-- 030 — asking a company already here to connect
-- ---------------------------------------------------------------------------

-- Connecting to a contractor who is already on SubSub.
--
-- Two things arrive here, and they are the same thing underneath.
--
-- A general contractor types a subcontractor's email or licence into the
-- add-a-contractor form, and that company is already on SubSub -- working
-- for two other accounts, with its trades, crews, coverage, insurance and
-- bond already filled in and verified. Until now the form made them type
-- the whole profile again, and the server quietly reused the existing
-- company at the end without telling anybody. Worse than the retyping: the
-- engagement appeared with no word to the contractor at all.
--
-- And a subcontractor standing in front of a general contractor wants to
-- be added without spelling out an email address. They show the QR code in
-- their portal, it is scanned, and the same thing happens.
--
-- Both now create a REQUEST that the contractor answers. The reason is
-- that connecting is not the hiring account's to grant: it hands over that
-- contractor's documents, crews and availability to a company they may
-- never have heard of. An engagement is created only when they accept.
CREATE TABLE IF NOT EXISTS connect_requests (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id    TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','accepted','declined','cancelled')),
  -- How it was started, so the contractor can see whether they showed
  -- somebody a code or whether a stranger typed their address in.
  via           TEXT NOT NULL DEFAULT 'lookup' CHECK (via IN ('lookup','code')),
  requested_by  TEXT REFERENCES users(id),
  message       TEXT,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  responded_at  TEXT
);

-- One LIVE request per pair. A partial index rather than a plain UNIQUE,
-- because a contractor who declined in March must be askable again in
-- September, and a plain unique constraint would make the first refusal
-- permanent.
CREATE UNIQUE INDEX IF NOT EXISTS ux_connect_pending
  ON connect_requests (account_id, company_id) WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS ix_connect_company ON connect_requests (company_id, status);

CREATE INDEX IF NOT EXISTS ix_connect_account ON connect_requests (account_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS ux_company_connect_code
  ON companies (connect_code) WHERE connect_code IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 033 — the payment ledger
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- What the work is broken into.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wo_milestones (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  -- Denormalised on purpose: every read of this table is scoped to one
  -- account, and joining three tables to prove it is how a scoping bug gets
  -- written.
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  label          TEXT NOT NULL,
  amount_cents   INTEGER NOT NULL DEFAULT 0,
  -- reached: the subcontractor says this part is done.
  -- verified: the hiring account agrees. Only then is anything owed.
  -- Two parties, and neither can do both -- that is what makes the record
  -- worth something to somebody who was not there.
  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','reached','verified','rejected')),
  reached_at     TEXT,
  reached_by     TEXT REFERENCES users(id),
  verified_at    TEXT,
  verified_by    TEXT REFERENCES users(id),
  note           TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_milestone_seq ON wo_milestones (work_order_id, seq);

CREATE INDEX IF NOT EXISTS ix_wo_milestone_wo ON wo_milestones (work_order_id, status);

CREATE INDEX IF NOT EXISTS ix_wo_milestone_acct ON wo_milestones (account_id, status);

-- ---------------------------------------------------------------------------
-- What happened, in order, for ever.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wo_events (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  milestone_id   TEXT REFERENCES wo_milestones(id) ON DELETE SET NULL,
  kind           TEXT NOT NULL,
  -- Who, in three parts, because "the contractor" is not an answer when the
  -- contractor is a company with four people on it.
  actor_user_id  TEXT REFERENCES users(id),
  actor_role     TEXT,
  actor_company_id TEXT REFERENCES companies(id),
  at             TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Whatever the event needs: photo keys, a note, the amounts as they stood.
  -- Amounts are copied in rather than referenced, because a release has to
  -- keep saying what it said even after a change order moves the total.
  payload        TEXT,
  -- A retry must not write the event twice. Every writer supplies one.
  idem_key       TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_event_idem ON wo_events (idem_key) WHERE idem_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_wo_event_wo ON wo_events (work_order_id, at);

CREATE INDEX IF NOT EXISTS ix_wo_event_acct ON wo_events (account_id, at);

-- ---------------------------------------------------------------------------
-- What is owed, and whether it has gone.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wo_releases (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  milestone_id   TEXT REFERENCES wo_milestones(id) ON DELETE SET NULL,
  -- Who is owed. Not derived from the work order at read time: a company can
  -- be replaced on a job, and who was owed in March must stay March's answer.
  company_id     TEXT NOT NULL REFERENCES companies(id),
  gross_cents    INTEGER NOT NULL,
  retainage_cents INTEGER NOT NULL DEFAULT 0,
  -- The rate AND the money. The rate is stamped at the moment the release is
  -- made so a fee change next year cannot rewrite what was charged last
  -- year. Zero until payment processing exists, which is the point: the
  -- column is here from the first row rather than added once there is
  -- history to backfill.
  fee_bps        INTEGER NOT NULL DEFAULT 0,
  fee_cents      INTEGER NOT NULL DEFAULT 0,
  net_cents      INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'due'
                   CHECK (status IN ('due','paid','void')),
  -- The seam. 'manual' is a cheque, a transfer, whatever they already do,
  -- with the reference typed in. A processor becomes another value here and
  -- a transfer id in `reference`; nothing else about this table changes.
  method         TEXT,
  reference      TEXT,
  settled_at     TEXT,
  settled_by     TEXT REFERENCES users(id),
  idem_key       TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_release_idem ON wo_releases (idem_key) WHERE idem_key IS NOT NULL;

-- One release per milestone. Paying the same milestone twice is the failure
-- this whole table exists to make impossible, so it is a constraint and not
-- a check somebody remembers to write.
CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_release_milestone
  ON wo_releases (milestone_id) WHERE milestone_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_wo_release_wo ON wo_releases (work_order_id, status);

CREATE INDEX IF NOT EXISTS ix_wo_release_acct ON wo_releases (account_id, status);

CREATE INDEX IF NOT EXISTS ix_wo_release_company ON wo_releases (company_id, status);

-- ---------------------------------------------------------------------------
-- 035 — lien waivers, as a chain
-- ---------------------------------------------------------------------------

-- Lien waivers, as a chain rather than a filing cabinet.
--
-- The thing a general contractor is actually exposed to is not their
-- subcontractor. It is whoever their subcontractor did not pay. A waiver
-- binds only the party that signs it, so a signed waiver from Cascade
-- Roofworks does nothing about the supply house Cascade still owes -- that
-- supplier can lien the owner's building and the general contractor can end
-- up paying twice.
--
-- So a waiver is not a document attached to a payment. It is a link in a
-- chain, and the chain is what is worth anything:
--
--   tier 0   the account's own contractor signs to the account
--   tier 1   that contractor's supplier or lower-tier sub signs to them
--   tier 2+  rarer, and capped by the account rather than by this table
--
-- Which means the same row shape at every level, a parent pointer, and a
-- roll-up that is a STATUS and never a list: a general contractor is
-- entitled to know their subcontractor's chain is clear, and is not
-- entitled to their subcontractor's supplier list. That is the
-- subcontractor's book -- their sources and, by inference, their margins --
-- and handing it over is the mining this product does not do.
--
-- AND OFTEN THERE IS NO CHAIN AT ALL. A great deal of the time the general
-- contractor buys the materials and the subcontractor is labour; jobs
-- already record which supplier, because the general contractor is the one
-- who chose it (see 026). Then the subcontractor has nobody below them and
-- the exposure moves UP: the general contractor's own supply house can lien
-- the owner. Same table, read in the other direction -- owner, contractor,
-- subcontractor -- which is why `to_company_id` is a company and not "the
-- account".
--
-- scope_kind is what makes that case safe rather than skipped. "Labour only,
-- no materials or equipment furnished" is an attestation somebody signs, not
-- an absence nobody recorded.
--
-- SubSub authors no document here. It requests, tracks, gates payment on,
-- and stores what was signed. Generating waiver text is a separate decision
-- with a lawyer attached: roughly a dozen states prescribe the exact
-- wording and a form that deviates can be void.
CREATE TABLE IF NOT EXISTS lien_waivers (
  id             TEXT PRIMARY KEY,
  job_id         TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  -- The account whose chain this belongs to. Denormalised so every read is
  -- scoped without a three-table join to prove it.
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,

  -- Who signs: the party being paid.
  from_company_id TEXT REFERENCES companies(id),
  -- ...or a supply house with no company row and no reason to want one. A
  -- yard is not signing up to SubSub because one roofer asked, so the
  -- bottom of the chain signs from a link, the way every other way into
  -- this product already works.
  from_name      TEXT,
  from_email     TEXT,
  -- Who receives it: the party paying. A company, not "the account",
  -- because the same row serves owner-from-contractor and
  -- contractor-from-subcontractor.
  to_company_id  TEXT REFERENCES companies(id),

  tier           INTEGER NOT NULL DEFAULT 0,
  parent_id      TEXT REFERENCES lien_waivers(id) ON DELETE CASCADE,
  work_order_id  TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
  -- Tier 0 hangs off a release. A supplier's waiver usually does not --
  -- there is no SubSub release behind money a subcontractor paid their yard.
  release_id     TEXT REFERENCES wo_releases(id) ON DELETE SET NULL,

  kind           TEXT NOT NULL CHECK (kind IN
                   ('conditional_progress','unconditional_progress',
                    'conditional_final','unconditional_final')),
  -- The whole point, and the easiest thing here to get wrong. A waiver
  -- covers work THROUGH A DATE. Material delivered the next morning is not
  -- covered, so "clear" with no date against it is a lie waiting to happen
  -- and the chain re-opens as work continues.
  through_date   TEXT NOT NULL,
  amount_cents   INTEGER NOT NULL DEFAULT 0,

  scope_kind     TEXT NOT NULL DEFAULT 'labor_materials'
                   CHECK (scope_kind IN ('labor_only','labor_materials','materials_only')),
  -- Lien law follows the PROPERTY, not the signer. An Oregon roofer on a
  -- Washington building signs under Washington law. Stamped at creation so
  -- editing the property later cannot change what a signed waiver meant.
  governing_state TEXT,

  status         TEXT NOT NULL DEFAULT 'requested'
                   CHECK (status IN ('requested','signed','declined','void')),

  -- What was signed. Without the hash the record proves somebody signed
  -- something, which is not the same as proving what.
  doc_key        TEXT,
  doc_sha256     TEXT,
  signed_at      TEXT,
  signed_by_name TEXT,
  signed_by_email TEXT,
  signed_ip      TEXT,
  declined_note  TEXT,

  -- How somebody with no account signs. Single use, like every other token
  -- in here.
  token          TEXT,
  requested_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  requested_by   TEXT REFERENCES users(id),
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_waiver_token ON lien_waivers (token) WHERE token IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_waiver_job ON lien_waivers (job_id, tier, status);

CREATE INDEX IF NOT EXISTS ix_waiver_acct ON lien_waivers (account_id, status);

CREATE INDEX IF NOT EXISTS ix_waiver_parent ON lien_waivers (parent_id);

CREATE INDEX IF NOT EXISTS ix_waiver_release ON lien_waivers (release_id);

CREATE INDEX IF NOT EXISTS ix_waiver_wo ON lien_waivers (work_order_id, status);

-- Who a party says is below them on this job, and their warranty that the
-- list is complete.
--
-- Declared by the party being paid, because only they know. Which is the
-- weakness: under-declare and the chain reads clear when it is not. Two
-- things answer that and neither is this table -- a contract clause making
-- the list a warranty, so an incomplete one is an indemnity claim, and the
-- preliminary notices the owner receives in the post, which are the only
-- input about the chain that does not come from the subcontractor.
CREATE TABLE IF NOT EXISTS lower_tier_parties (
  id             TEXT PRIMARY KEY,
  job_id         TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  work_order_id  TEXT REFERENCES work_orders(id) ON DELETE CASCADE,
  -- Whose list this is: the company declaring who is below them.
  company_id     TEXT NOT NULL REFERENCES companies(id),
  name           TEXT NOT NULL,
  email          TEXT,
  phone          TEXT,
  role           TEXT NOT NULL DEFAULT 'supplier'
                   CHECK (role IN ('supplier','subcontractor','equipment','other')),
  -- Matched to the supplier list in shared/suppliers.js where it is one of
  -- the yards already known, so "ABC Supply" and "abc supply — ballard" are
  -- one answer rather than two strings.
  supplier_id    TEXT,
  declared_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  declared_by    TEXT REFERENCES users(id),
  -- The warranty. A list somebody swore to is worth something; a list
  -- somebody typed is worth less.
  complete_attested INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS ix_lower_tier_job ON lower_tier_parties (job_id, company_id);

CREATE INDEX IF NOT EXISTS ix_lower_tier_wo ON lower_tier_parties (work_order_id);

-- 069. The paper each waiver is made of, and one open request per link.
-- See migrations/069_waiver_forms.sql for the reasoning.
CREATE TABLE IF NOT EXISTS waiver_forms (
  waiver_id        TEXT PRIMARY KEY REFERENCES lien_waivers(id) ON DELETE CASCADE,
  source           TEXT NOT NULL CHECK (source IN ('subsub_standard', 'uploaded')),
  template_id      TEXT,
  template_version TEXT,
  parties          TEXT NOT NULL DEFAULT '{}',
  file_name        TEXT,
  file_type        TEXT,
  uploaded_by      TEXT REFERENCES users(id),
  uploaded_side    TEXT CHECK (uploaded_side IN ('claimant', 'recipient')),
  emailed          INTEGER NOT NULL DEFAULT 0,
  answered_at      TEXT,
  created_at       TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_waiver_open
  ON lien_waivers (release_id, kind) WHERE status = 'requested' AND tier = 0 AND release_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_waiver_open_lower
  ON lien_waivers (parent_id, from_email, kind) WHERE status = 'requested' AND parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_lower_tier_acct ON lower_tier_parties (account_id);

-- ---------------------------------------------------------------------------
-- 037 — a document is a row, not a flag
-- ---------------------------------------------------------------------------

-- Documents that actually stay current.
--
-- Until now `insurance` was a 1 and a filename, and "compliant" meant a file
-- exists. Nothing recorded when the certificate ran out. So a subcontractor
-- uploads a COI, it gets approved, and eighteen months later their card is
-- still green -- which is worse than a missing certificate, because a
-- missing one makes somebody ask and an expired one makes everybody stop
-- asking.
--
-- The only expiry dates in the system arrived from a state licensing
-- registry, for Washington, and only when the licence was found. For most
-- subcontractors there was no date at all.
--
-- A TABLE, NOT COLUMNS ON `companies`. The question that gets asked in a
-- dispute is not "are they insured" but "were they insured on the day of
-- that job", and that needs the certificate that was current then, not the
-- one current now. So each upload is a row and the old ones stay.
--
-- The existing booleans and doc_files are left exactly as they are. They
-- answer "is there a file", which is still a true and useful thing, and
-- every screen and query already written against them goes on working. This
-- adds what the file SAYS.
CREATE TABLE IF NOT EXISTS company_docs (
  id             TEXT PRIMARY KEY,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL CHECK (kind IN ('insurance','bond','contract','w9')),

  file_key       TEXT,
  file_name      TEXT,

  -- What the certificate says. Captured at approval, because that is the
  -- moment somebody is looking at it -- they were already reading it, they
  -- just were not writing any of it down.
  issuer         TEXT,          -- carrier, surety, whoever wrote it
  policy_no      TEXT,
  coverage_cents INTEGER,       -- whole cents, like every other amount here
  effective_on   TEXT,          -- ISO day
  expires_on     TEXT,          -- ISO day. The one that matters.

  -- A W-9 and a signed contract do not expire, and pretending they do
  -- would put two thirds of a roster permanently amber. NULL expires_on is
  -- "does not expire", not "unknown".
  uploaded_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  uploaded_by    TEXT REFERENCES users(id),
  approved_at    TEXT,
  approved_by    TEXT REFERENCES users(id),
  -- Superseded rather than deleted: the certificate that covered March has
  -- to still be findable in September.
  superseded_at  TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

-- The current one per kind is the one nothing has replaced.
CREATE INDEX IF NOT EXISTS ix_company_doc_current
  ON company_docs (company_id, kind, superseded_at);

CREATE INDEX IF NOT EXISTS ix_company_doc_expiry
  ON company_docs (expires_on) WHERE superseded_at IS NULL AND expires_on IS NOT NULL;

-- What has already been chased, so a nightly sweep does not send the same
-- warning every night for thirty days.
CREATE TABLE IF NOT EXISTS doc_reminders (
  id             TEXT PRIMARY KEY,
  company_doc_id TEXT NOT NULL REFERENCES company_docs(id) ON DELETE CASCADE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- 30, 14, 3, 0 -- and -1 for the urgent one raised when a certificate
  -- lapses under a job that is already booked. That job is NOT blocked:
  -- stranding scheduled work over paperwork helps nobody. It is chased
  -- instead, hard.
  days_out       INTEGER NOT NULL,
  sent_at        TEXT DEFAULT CURRENT_TIMESTAMP,
  emailed        INTEGER NOT NULL DEFAULT 0,
  texted         INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_doc_reminder
  ON doc_reminders (company_doc_id, days_out);

CREATE INDEX IF NOT EXISTS ix_doc_reminder_company ON doc_reminders (company_id, sent_at);

-- ---------------------------------------------------------------------------
-- 038 — overflow: broadcast, not browse
-- ---------------------------------------------------------------------------

-- One broadcast. Belongs to the account that posted it.
CREATE TABLE IF NOT EXISTS overflow_posts (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  trade           TEXT NOT NULL,
  severity        TEXT NOT NULL DEFAULT 'urgent',   -- 911 | urgent | standard
  scope           TEXT,                              -- what the work is
  value_cents     INTEGER,                           -- the ceiling offered
  -- Stamped at the moment the post is made, exactly like wo_releases.fee_bps
  -- and for the same reason: switching the rate on next year must not rewrite
  -- what was charged this year. Zero until payment processing ships.
  fee_bps         INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open','filled','cancelled','expired')),
  -- Past this it is not an emergency any more and answering helps nobody.
  expires_at      TEXT NOT NULL,
  filled_company_id TEXT REFERENCES companies(id),
  filled_wo_id    TEXT,
  created_by      TEXT REFERENCES users(id),
  created_at      TEXT DEFAULT CURRENT_TIMESTAMP,
  closed_at       TEXT
);

CREATE INDEX IF NOT EXISTS ix_overflow_post_account ON overflow_posts (account_id, status);

CREATE INDEX IF NOT EXISTS ix_overflow_post_open ON overflow_posts (status, expires_at);

-- One live post per job and trade. Two broadcasts for the same slot would
-- have two companies each told they were being asked about the same work.
CREATE UNIQUE INDEX IF NOT EXISTS ux_overflow_post_slot
  ON overflow_posts (job_id, trade) WHERE status = 'open';

-- WHO IT WENT TO. Server-side only. Nothing returns this to any account, and
-- no aggregate of it either -- see the header. It exists so a post is not
-- re-sent to the same company twice and so support can answer "did they get
-- it" without guessing.
CREATE TABLE IF NOT EXISTS overflow_invites (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES overflow_posts(id) ON DELETE CASCADE,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sent_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  emailed     INTEGER NOT NULL DEFAULT 0,
  texted      INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_overflow_invite ON overflow_invites (post_id, company_id);

CREATE INDEX IF NOT EXISTS ix_overflow_invite_company ON overflow_invites (company_id, sent_at);

-- WHO ANSWERED. This is what the posting account is allowed to see, and only
-- for their own posts.
--
-- A response is an OFFER. It does not book anybody: the account still picks,
-- and picking is what issues the work order. So a company answering has not
-- committed their calendar to a job they may not get.
CREATE TABLE IF NOT EXISTS overflow_responses (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL REFERENCES overflow_posts(id) ON DELETE CASCADE,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'offered'
                CHECK (status IN ('offered','withdrawn','passed')),
  -- What they will do it for, if they want to say. Blank means the posted
  -- ceiling is fine.
  price_cents INTEGER,
  -- When they can be there. The thing the account actually needs to know.
  can_start   TEXT,
  note        TEXT,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at  TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_overflow_response ON overflow_responses (post_id, company_id);

CREATE INDEX IF NOT EXISTS ix_overflow_response_post ON overflow_responses (post_id, status);

-- ---------------------------------------------------------------------------
-- 039 — a building changes hands
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS ix_properties_owner ON properties (owner_account_id);

-- A handover in flight. Two-party: one side asks, the other agrees, and
-- neither can move a building alone.
--
-- `direction` records who asked, because the two are different conversations.
-- An owner asking to be given their building is a client leaving; a manager
-- offering to hand it back is a manager resigning the instruction. Both end in
-- the same place and the audit should not have to guess which happened.
CREATE TABLE IF NOT EXISTS property_transfers (
  id                TEXT PRIMARY KEY,
  property_id       TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- The account operating it when the request was raised.
  from_account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Where it is going. For a handover to an owner this is their own account,
  -- which must exist first -- an owner cannot be handed a building they have
  -- nowhere to put.
  to_account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- WHICH ACCOUNT ASKED. The two-party rule is "the side that asked has
  -- already agreed, so the other side decides", and that needs to be a fact on
  -- the row rather than something inferred from `direction`.
  --
  -- Inferring it does not survive both kinds. On a handover the owner is the
  -- `to` side; on an appointment the owner is the `from` side. A rule written
  -- in terms of owner/manager therefore points at the requester for one of
  -- them -- which lets one party move a building alone, the single thing this
  -- table exists to prevent.
  requested_by_account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Kept for the audit: an owner taking a building back and a manager resigning
  -- an instruction end in the same place and should not read the same.
  direction         TEXT NOT NULL CHECK (direction IN ('owner_requested','manager_offered')),
  kind              TEXT NOT NULL DEFAULT 'handover'
                      CHECK (kind IN ('handover','appointment')),
  status            TEXT NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','accepted','declined','cancelled')),
  note              TEXT,
  requested_by      TEXT REFERENCES users(id),
  decided_by        TEXT REFERENCES users(id),
  created_at        TEXT DEFAULT CURRENT_TIMESTAMP,
  decided_at        TEXT
);

CREATE INDEX IF NOT EXISTS ix_ptransfer_property ON property_transfers (property_id, status);

CREATE INDEX IF NOT EXISTS ix_ptransfer_from ON property_transfers (from_account_id, status);

CREATE INDEX IF NOT EXISTS ix_ptransfer_to ON property_transfers (to_account_id, status);

-- One live request per building. Two open handovers would mean two people
-- each believing they were about to receive the same property.
CREATE UNIQUE INDEX IF NOT EXISTS ux_ptransfer_open
  ON property_transfers (property_id) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- 041 — a subcontractor sends their own paperwork
-- ---------------------------------------------------------------------------

-- "Send my documents to a contractor."
--
-- Every subcontractor on SubSub is asked for the same four things several
-- times a month -- certificate of insurance, surety bond, signed agreement,
-- W-9 -- by general contractors who mostly are not on SubSub. Today they
-- answer by attaching PDFs to an email, one contractor at a time, and every
-- copy starts going stale the moment it is sent.
--
-- This is the same act, done once and kept current. The subcontractor types
-- the address of somebody who just asked them for paperwork; that person gets
-- a page showing what is on file, with the carrier, the policy number, the
-- coverage and -- the part an emailed PDF can never do -- the expiry, live.
--
-- WHY IT IS ALSO THE GROWTH LOOP. Every other way into SubSub needs the
-- hiring side to already be here: they look a contractor up, or they scan a
-- code, both of which need an account first. So supply could never bring
-- demand in, which in a product with no directory is the only flywheel
-- available. This is the one path where a free subcontractor hands something
-- genuinely useful to a general contractor who has never heard of us, doing a
-- chore they were going to do anyway.
--
-- THE SHAPE IS DELIBERATE, and shared/docshare.js holds the rules:
--
--   One recipient, one token. Not a public URL -- a link addressed to the
--   person they typed, which expires, and which they can revoke.
--
--   It is their OWN data, sent to one whole address they already had. No
--   search, no enumeration, nothing about anybody else. The same line the
--   connect lookup draws, from the other side of it.
--
--   The W-9 is NOT in the link. It carries a TIN, and for a sole proprietor
--   that is a social security number. The page says it is on file; reading it
--   needs an account. That is the one deliberate piece of friction here and
--   it sits exactly where the recipient is getting something anyway.
--
-- The view count is a count and a date, like every other roll-up here. The
-- subcontractor seeing that their pack was opened twice is most of the value
-- of having sent it through SubSub rather than as an attachment.
CREATE TABLE IF NOT EXISTS doc_shares (
  id             TEXT PRIMARY KEY,
  -- The secret in the link. Long, random, unique, and never derived from
  -- anything guessable about the company or the recipient.
  token          TEXT NOT NULL UNIQUE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sent_by        TEXT REFERENCES users(id),
  -- Who it was addressed to. Kept so the subcontractor can see what they
  -- sent where, and so a second send to the same address can replace the
  -- first rather than leaving two live links.
  to_email       TEXT NOT NULL,
  to_name        TEXT,
  note           TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  -- Not forever. A link that outlives the conversation it was sent for is a
  -- copy of somebody's insurance certificate loose on the internet.
  expires_at     TEXT NOT NULL,
  revoked_at     TEXT,
  -- A count and a date, never a log of who read what from where.
  view_count     INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT
);

CREATE INDEX IF NOT EXISTS ix_doc_shares_company ON doc_shares (company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS ix_doc_shares_token ON doc_shares (token);

-- ---------------------------------------------------------------------------
-- 043 — asking your own roster to price a job
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS quote_requests (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id        TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  -- One trade. A job with roofing and electrical is two separate questions to
  -- two separate sets of companies, and a quote that covered both would be
  -- impossible to compare against one that covered either.
  trade         TEXT NOT NULL,
  -- What they are pricing, when it is narrower than the job's own scope. This
  -- is the text every invited company reads, so it has to say the same thing
  -- to all of them -- a scope that differs per company is not a comparison.
  scope         TEXT,
  -- When quotes are wanted by. Advisory: a late quote is still a quote, and
  -- refusing one because a clock ran out is how an account ends up awarding
  -- the second-best price it had.
  due_at        TEXT,
  status        TEXT NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','awarded','cancelled')),
  awarded_company_id TEXT REFERENCES companies(id),
  -- The work order the award issued, so the request stays joined to what came
  -- of it rather than being a dead end somebody has to reconcile by hand.
  awarded_wo_id TEXT REFERENCES work_orders(id),
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  closed_at     TEXT
);

-- One open request per job per trade. A partial index rather than a UNIQUE on
-- a nullable column: SQLite treats NULLs as distinct in a unique index, so
-- `UNIQUE (job_id, trade, closed_at)` would happily allow a hundred open ones.
CREATE UNIQUE INDEX IF NOT EXISTS ux_quote_open
  ON quote_requests (job_id, trade) WHERE status = 'open';

CREATE INDEX IF NOT EXISTS ix_quote_req_account ON quote_requests (account_id, status);

CREATE INDEX IF NOT EXISTS ix_quote_req_job ON quote_requests (job_id);

-- Who was asked, and what they said. One table rather than two, because unlike
-- overflow the asking account CHOSE these companies and already knows who they
-- are -- there is no distribution list to keep from them.
--
-- What must still not travel sideways is the other direction: an invited
-- company may never learn who else was asked or what they quoted. These are
-- competing bids, and one of them is the price the account is about to pay.
CREATE TABLE IF NOT EXISTS quote_invites (
  id           TEXT PRIMARY KEY,
  request_id   TEXT NOT NULL REFERENCES quote_requests(id) ON DELETE CASCADE,
  company_id   TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'invited'
                 CHECK (status IN ('invited','quoted','passed','withdrawn')),
  -- Whole cents, like everything else that is money here. NULL until they
  -- answer, and still NULL on a pass -- "no" carries no price.
  price_cents  INTEGER,
  -- When they could be there. Very often the thing that decides it rather
  -- than the number: the cheapest quote that starts in March is not cheaper.
  can_start    TEXT,
  note         TEXT,
  invited_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  answered_at  TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_quote_invite
  ON quote_invites (request_id, company_id);

CREATE INDEX IF NOT EXISTS ix_quote_invite_company
  ON quote_invites (company_id, status);

-- ---------------------------------------------------------------------------
-- 044 — the renewal sweep's ledger
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS doc_retouches (
  id          TEXT PRIMARY KEY,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  -- Stored lowercase, the same way doc_shares stores it, or the suppression
  -- misses and somebody gets two.
  to_email    TEXT NOT NULL,
  -- The company_docs row whose arrival caused this. Keying on the row rather
  -- than the kind is what makes it once-per-renewal instead of once-ever: next
  -- year's certificate is a different row and earns another send.
  doc_id      TEXT NOT NULL REFERENCES company_docs(id) ON DELETE CASCADE,
  -- The fresh share it created, so the link in that email can be revoked with
  -- every other one rather than being untraceable.
  share_id    TEXT REFERENCES doc_shares(id) ON DELETE SET NULL,
  sent_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_retouch_once
  ON doc_retouches (to_email, doc_id);

-- Read to answer "has this address heard from us lately", which caps a
-- recipient at one email however many documents renewed that week.
CREATE INDEX IF NOT EXISTS ix_retouch_recent ON doc_retouches (to_email, sent_at);

CREATE TABLE IF NOT EXISTS doc_share_optouts (
  id          TEXT PRIMARY KEY,
  to_email    TEXT NOT NULL,
  -- NULL means every company. A recipient saying "stop" about one
  -- subcontractor is not saying it about the others, and a recipient saying it
  -- about all of them must be able to.
  company_id  TEXT REFERENCES companies(id) ON DELETE CASCADE,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_optout_once
  ON doc_share_optouts (to_email, COALESCE(company_id, ''));

-- ---------------------------------------------------------------------------
-- 045 — every pack sent to one address
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS doc_inboxes (
  id          TEXT PRIMARY KEY,
  -- The secret in the link. Same shape as a share token and just as random:
  -- 32 bytes, never derived from the address or the clock.
  token       TEXT NOT NULL UNIQUE,
  -- Lowercased, matching doc_shares, or the join misses.
  to_email    TEXT NOT NULL,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  -- Shorter than a share. A share is a document somebody was sent; this is a
  -- key to everything they were ever sent, so it earns a tighter window.
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  last_used_at TEXT,
  -- Set when they turn it into an account, so the same link cannot be used to
  -- populate a second one, and so "where did this roster come from" has an
  -- answer later.
  claimed_at         TEXT,
  claimed_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS ix_inbox_email ON doc_inboxes (to_email, created_at DESC);

CREATE INDEX IF NOT EXISTS ix_inbox_token ON doc_inboxes (token);

-- 047: is this company offering to be hired? NULL means not answered; the
-- effective default comes from the account kind (see openToHire in the Worker).
ALTER TABLE companies ADD COLUMN open_to_hire INTEGER;

-- ---------------------------------------------------------------------------
-- 048. The API an account's CRM posts scheduled jobs to.
-- ---------------------------------------------------------------------------
-- The token is never stored, only a SHA-256 of it, so a copy of this table is
-- not a set of working keys to every customer's integration. It is therefore
-- shown exactly once, when it is minted. `prefix` is kept in the clear because
-- it is the only way to tell three tokens apart without reading any of them.
CREATE TABLE IF NOT EXISTS api_tokens (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  prefix        TEXT NOT NULL,
  token_hash    TEXT NOT NULL,
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  last_used_at  TEXT,
  revoked_at    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_api_tokens_hash ON api_tokens(token_hash);
CREATE INDEX IF NOT EXISTS ix_api_tokens_account ON api_tokens(account_id);

-- Where a job came from. The unique index is what makes a retried webhook
-- return the job it already created rather than a second one -- a constraint,
-- not a convenience: dropping it silently allows the duplicate.
CREATE TABLE IF NOT EXISTS job_sources (
  job_id       TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source       TEXT NOT NULL,
  external_id  TEXT NOT NULL,
  token_id     TEXT REFERENCES api_tokens(id),
  created_at   TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_job_sources_external
  ON job_sources(account_id, source, external_id);

-- ---------------------------------------------------------------------------
-- 049. What a CRM's own words mean in SubSub trades.
-- ---------------------------------------------------------------------------
-- JobNimbus has no concept of a trade, so the account maps its own vocabulary
-- once and every job after that lands with its trades on it.
CREATE TABLE IF NOT EXISTS crm_trade_rules (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Which CRM, or '*' for every one of them, which is the default. See 049.
  source      TEXT NOT NULL,
  match_kind  TEXT NOT NULL,
  match_value TEXT NOT NULL,
  trades      TEXT NOT NULL,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_rules
  ON crm_trade_rules(account_id, source, match_kind, match_value);

-- Words that arrived and meant nothing. An unmapped job still ARRIVES --
-- refusing it would make the CRM retry forever with nobody told -- so what
-- failed to match is kept here, counted, as a one-tap work queue.
CREATE TABLE IF NOT EXISTS crm_unmapped (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,
  match_kind  TEXT NOT NULL,
  match_value TEXT NOT NULL,
  hits        INTEGER NOT NULL DEFAULT 0,
  last_seen   TEXT,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_unmapped
  ON crm_unmapped(account_id, source, match_kind, match_value);

-- 050. Where a subcontractor's money goes. Onboarding only: which Stripe
-- connected account is theirs, and whether Stripe will let money move.
CREATE TABLE IF NOT EXISTS payout_accounts (
  id                   TEXT PRIMARY KEY,
  -- Per COMPANY, not per account. A company is one payee however many
  -- rosters it sits on, and `companies` is the row every hiring account
  -- already shares.
  company_id           TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  processor            TEXT NOT NULL DEFAULT 'stripe',
  -- Stripe's `acct_...`. THE ONLY THING ABOUT THEIR BANK THAT IS STORED
  -- HERE: account and routing numbers are Stripe's to hold, and a table we
  -- keep is a table we have to protect. Nothing in this file is a bank
  -- detail and nothing added to it should be.
  processor_account_id TEXT NOT NULL,
  -- Mirrors Stripe rather than latching. An account that was payable last
  -- month can stop being payable when Stripe asks for more as volume grows,
  -- so every one of these is re-derived from a fresh account object and none
  -- of them is remembered once it was true.
  kyc_status           TEXT NOT NULL DEFAULT 'none'
                         CHECK (kyc_status IN ('none','pending','verified','rejected')),
  -- Two capabilities, because they fail separately. `transfers_active` is
  -- money reaching their Stripe balance; `payouts_enabled` is money leaving
  -- it for their bank. Somebody with the first and not the second looks paid
  -- from our side and looks unpaid from theirs.
  transfers_active     INTEGER NOT NULL DEFAULT 0,
  payouts_enabled      INTEGER NOT NULL DEFAULT 0,
  -- JSON array of Stripe's own requirement keys, so the screen can say what
  -- is being asked for instead of "not verified".
  requirements         TEXT NOT NULL DEFAULT '[]',
  disabled_reason      TEXT,
  created_at           TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at           TEXT
);

-- One connected account per company. Two would be two places the money could
-- go with nothing saying which, and the failure is silent until somebody is
-- paid into an account they have forgotten about. The create path also sends
-- Stripe an idempotency key for the same reason -- this is the half that
-- holds when two requests arrive at once, which a pre-check cannot cover.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payout_account_company
  ON payout_accounts (company_id, processor);

-- And one company per connected account. The webhook arrives naming an
-- `acct_...` and nothing else, so this is the column it looks up by; two
-- rows carrying one id would make that answer ambiguous at exactly the
-- moment money is involved.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payout_account_processor
  ON payout_accounts (processor, processor_account_id);

-- ===========================================================================
-- 051. The funded side: money in against a work order, money out per release.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Money in. What the hiring account has put behind a work order.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wo_funding (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  -- Denormalised for the same reason every other table here does it: every
  -- read is scoped to one account and a three-table join to prove it is how a
  -- scoping bug gets written.
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  amount_cents   INTEGER NOT NULL,
  currency       TEXT NOT NULL DEFAULT 'usd',

  processor      TEXT NOT NULL DEFAULT 'stripe',
  -- The PaymentIntent. Its id is what a refund, a dispute and a reconciliation
  -- are all keyed by, so it is the row's real identity.
  processor_intent_id TEXT,
  -- And the charge underneath it, which is a DIFFERENT id and is the one a
  -- transfer names as its `source_transaction`. Holding only the intent would
  -- mean fetching Stripe again at the moment money goes out.
  processor_charge_id TEXT,

  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','funded','failed','refunded')),
  -- Stripe's own words when it refuses, kept so a screen can say what is wrong
  -- rather than "payment failed".
  error          TEXT,

  refunded_cents INTEGER NOT NULL DEFAULT 0,
  created_by     TEXT REFERENCES users(id),
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  funded_at      TEXT
);
-- One row per PaymentIntent. The pre-check in the route makes an ordinary
-- double-press cheap; this is what is correct when the webhook and the browser
-- confirm the same intent at the same moment, which a pre-check cannot cover.
CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_funding_intent
  ON wo_funding (processor, processor_intent_id) WHERE processor_intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_wo_funding_wo ON wo_funding (work_order_id, status);
CREATE INDEX IF NOT EXISTS ix_wo_funding_acct ON wo_funding (account_id, status);

-- ---------------------------------------------------------------------------
-- Money out. One row per attempt to pay a release.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wo_transfers (
  id             TEXT PRIMARY KEY,
  release_id     TEXT NOT NULL REFERENCES wo_releases(id) ON DELETE CASCADE,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- Who was paid. Copied rather than joined through the release, for the reason
  -- the release copies it off the work order: a company can be replaced on a
  -- job, and who was paid in March has to stay March's answer.
  company_id     TEXT NOT NULL REFERENCES companies(id),
  amount_cents   INTEGER NOT NULL,
  currency       TEXT NOT NULL DEFAULT 'usd',

  processor      TEXT NOT NULL DEFAULT 'stripe',
  processor_transfer_id TEXT,
  -- The connected account the money went to. Stored as well as derivable,
  -- because `payout_accounts` can be re-pointed and this row must keep saying
  -- where this money actually went.
  processor_destination TEXT,

  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','paid','failed','reversed')),
  error          TEXT,

  created_by     TEXT REFERENCES users(id),
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  paid_at        TEXT,
  reversed_at    TEXT
);
-- ONE LIVE TRANSFER PER RELEASE. Paying the same milestone twice is the failure
-- the whole ledger exists to make impossible, and this is the half of it that
-- holds under a race. It is partial on purpose: a FAILED attempt must be
-- retryable, so a bare unique index on release_id would leave somebody unable
-- to be paid because a card was declined once.
CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_transfer_live
  ON wo_transfers (release_id) WHERE status <> 'failed';
CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_transfer_processor
  ON wo_transfers (processor, processor_transfer_id) WHERE processor_transfer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_wo_transfer_wo ON wo_transfers (work_order_id, status);
CREATE INDEX IF NOT EXISTS ix_wo_transfer_company ON wo_transfers (company_id, status);

-- ===== 052: agreements =====

-- 052: a subcontractor agreement is between TWO PARTIES.
--
-- `companies.contract` is one boolean on a row every hiring account shares, so
-- a roofer who signed with Outerhome read as having a signed agreement on
-- Cascade Management's roster too -- for a document Cascade never sent and
-- could not produce. That was quietly wrong already; it becomes unmissable the
-- moment SubSub offers a form with both parties' names printed in it.
--
-- So an agreement hangs off the pair. The old boolean stays, for the uploads
-- that predate this, and stops being what decides anything.
--
-- ONE PASTE AND NO `ALTER TABLE`, for the reason 048 records: ADD COLUMN is
-- the one statement that cannot be run twice, so it needs a paste of its own
-- and an operator who gets the order right. Everything here is
-- CREATE ... IF NOT EXISTS, so running this file again does nothing.

CREATE TABLE IF NOT EXISTS agreements (
  id             TEXT PRIMARY KEY,

  -- The two parties. This pair is the whole reason the table exists.
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,

  -- SubSub's form, signed in the app, or the hiring account's own paper,
  -- uploaded. Both satisfy the same requirement and only one can be signed
  -- here, which is why the screen has to know which it is looking at.
  source         TEXT NOT NULL DEFAULT 'subsub_standard'
                   CHECK (source IN ('subsub_standard','uploaded')),

  -- WHICH TEXT, STAMPED. Never read live. Editing the template must not
  -- change what somebody already signed, so a stored agreement names the
  -- version it was rendered from and is re-rendered from that.
  template_id      TEXT,
  template_version TEXT,
  -- The merged term values, and the parties as they read at the moment of
  -- issue. Both stored, because a company can be renamed and an account can
  -- change its standard terms -- and a re-render that picked either up live
  -- would no longer match the hash.
  terms          TEXT NOT NULL DEFAULT '{}',
  parties        TEXT NOT NULL DEFAULT '{}',

  -- Law follows the work. Stamped at issue, exactly as
  -- lien_waivers.governing_state is, and for the same reason.
  governing_state TEXT,

  status         TEXT NOT NULL DEFAULT 'sent'
                   CHECK (status IN ('sent','signed','countersigned',
                                     'declined','void','superseded')),

  -- WHAT WAS SIGNED. Without the hash the record proves somebody signed
  -- something, which is not the same as proving what.
  doc_key        TEXT,
  doc_sha256     TEXT,
  file_name      TEXT,

  issued_at      TEXT DEFAULT CURRENT_TIMESTAMP,
  issued_by      TEXT REFERENCES users(id),

  -- The subcontractor's signature.
  signed_at        TEXT,
  signed_by        TEXT REFERENCES users(id),
  signed_by_name   TEXT,
  signed_by_email  TEXT,
  signed_ip        TEXT,

  -- And the hiring account's. A form signed by one side is not a contract,
  -- so nothing is in force until both of these are set.
  countersigned_at       TEXT,
  countersigned_by       TEXT REFERENCES users(id),
  countersigned_by_name  TEXT,
  countersigned_by_email TEXT,
  countersigned_ip       TEXT,

  declined_note  TEXT,
  declined_at    TEXT,
  voided_at      TEXT,
  superseded_at  TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

-- ONE LIVE AGREEMENT PER RELATIONSHIP, and PARTIAL for the reason
-- ux_wo_transfer_live is: a plain unique index would mean a relationship that
-- once had a declined or withdrawn agreement could never have another, and no
-- index at all would let two arrive at once and leave two documents each
-- claiming to be the terms.
CREATE UNIQUE INDEX IF NOT EXISTS ux_agreement_live
  ON agreements (account_id, company_id)
  WHERE status IN ('sent','signed','countersigned');

CREATE INDEX IF NOT EXISTS ix_agreement_company ON agreements (company_id, status);
CREATE INDEX IF NOT EXISTS ix_agreement_account ON agreements (account_id, status);

-- A hiring account's standing terms.
--
-- A separate table rather than columns on `accounts`, for the ALTER TABLE
-- reason above -- and it reads correctly besides: these are the terms of a
-- document the account issues, not a property of the account.
CREATE TABLE IF NOT EXISTS agreement_terms (
  account_id     TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  terms          TEXT NOT NULL DEFAULT '{}',
  -- The hiring account's OWN details as they should read in a contract.
  --
  -- There is nowhere else to get them. A general contractor has a company row
  -- since 031, but a property manager has none by design, and `accounts` has
  -- never carried an address -- the city typed at signup is validated and
  -- discarded. A contract naming one party with no address is a contract with
  -- a blank in it, which is the one thing a document being signed must not
  -- have.
  hiring_party   TEXT NOT NULL DEFAULT '{}',
  -- Whether a new subcontractor is sent one without anybody asking. NULL is
  -- not a value here: absent means the account has no row at all, which is
  -- "never answered", and the effective answer to that is no.
  require_by_default INTEGER NOT NULL DEFAULT 0,
  updated_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_by     TEXT REFERENCES users(id)
);

-- ---------------------------------------------------------------------------
-- Move-in and move-out unit inspections (055). Added here in the SAME change
-- as the migration: schema.sql is what a FRESH database is built from and what
-- every freshDb() test gets, so a table that lands in one and not the other is
-- the drift that made CHECK.sql unrunnable for thirty-five migrations.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS inspections (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id   TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- Free text, like every other unit in this schema: a unit is "3B" in one
  -- building and "Apt 12" in the next, and a managing agent types what is on
  -- the door.
  unit          TEXT,
  -- 'move_in', 'move_out' or 'checkup'. Validated in the Worker against
  -- shared/inspection.js rather than by a CHECK, the same trade 003 made for
  -- accounts.kind: a CHECK on a table this young is a full rebuild the first
  -- time a third kind is wanted.
  kind          TEXT NOT NULL,
  -- Who was moving. Not a tenant id: the person moving OUT may already have
  -- had their seat removed, and the person moving IN very often has no seat
  -- yet -- an inspection that could only name people with logins would be
  -- unusable at exactly the two moments it is for.
  tenant_name   TEXT,
  -- The day it was WALKED, which is not the day the row was made. Somebody
  -- types the inspection up that evening.
  inspected_on  TEXT,
  -- 'draft' until it is finished. A finished one is a document somebody may
  -- be quoting back months later, so it stops being editable.
  status        TEXT NOT NULL DEFAULT 'draft',
  finished_at   TEXT,
  -- The job raised from what was flagged, when one was. One per inspection:
  -- raising a second would be two contractors asked for the same work.
  job_id        TEXT REFERENCES jobs(id),
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  unit_layout   TEXT
);
-- 095. inspections.unit_layout is the unit's layout ('studio', '2br-1.5ba'),
-- checked against shared/unitlayout.js. Choosing one adds its rooms; changing
-- it compares the old layout with the new, which is why it is kept. (The
-- comment is out here because a comment before the last column breaks
-- SQLite's DROP COLUMN rewrite, which a test uses to stand in for no 095.)
CREATE INDEX IF NOT EXISTS idx_inspections_account ON inspections(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inspections_property ON inspections(property_id);

CREATE TABLE IF NOT EXISTS inspection_rooms (
  id            TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  -- Free text. shared/inspection.js offers a standard list, and it is a
  -- suggestion: every building has a room that list has not heard of.
  name          TEXT NOT NULL,
  -- 'unchecked' | 'ok' | 'follow_up' | 'fail'. Defaults to unchecked, which
  -- is a real answer and not a missing one -- a room nobody has walked and a
  -- room walked and found fine must not look the same.
  status        TEXT NOT NULL DEFAULT 'unchecked',
  note          TEXT,
  position      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_inspection_rooms ON inspection_rooms(inspection_id, position);

CREATE TABLE IF NOT EXISTS inspection_photos (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL REFERENCES inspection_rooms(id) ON DELETE CASCADE,
  -- The R2 key. Written by the Worker from the account id, never taken from
  -- the browser -- the upload route hands back a key under this account's own
  -- prefix and the attach route refuses anything else.
  file_key      TEXT NOT NULL,
  name          TEXT,
  content_type  TEXT,
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP,
  item_key      TEXT
);
-- 097: item_key names the checklist item the photo belongs to, or NULL for a
-- photo of the room as a whole.
CREATE INDEX IF NOT EXISTS idx_inspection_photos ON inspection_photos(room_id, created_at);

CREATE TABLE IF NOT EXISTS inspection_items (
  id               TEXT PRIMARY KEY,
  room_id          TEXT NOT NULL REFERENCES inspection_rooms(id) ON DELETE CASCADE,
  item_key         TEXT NOT NULL,
  label            TEXT,
  grp              TEXT,
  condition        TEXT,
  note             TEXT,
  cost_cents       INTEGER,
  movein_condition TEXT,
  movein_note      TEXT,
  movein_from      TEXT,
  updated_by       TEXT,
  updated_at       TEXT DEFAULT CURRENT_TIMESTAMP
);
-- 096. The checklist inside each room, one row per item somebody recorded
-- something about (shared/roomchecklist.js). movein_* are the matching
-- move-in item stamped when a move-out is finished.
CREATE UNIQUE INDEX IF NOT EXISTS ux_inspection_items ON inspection_items(room_id, item_key);

-- Who has been sent an inspection report (056). Here as well as in the
-- migration, in the same change: schema.sql is what a fresh database and every
-- freshDb() test is built from.
CREATE TABLE IF NOT EXISTS inspection_sends (
  id            TEXT PRIMARY KEY,
  inspection_id TEXT NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  -- The owner it went to. A seat on this account, scoped to this building --
  -- never a free-typed address, because the report is read through their own
  -- login and an address with no seat behind it has nothing to open.
  user_id       TEXT NOT NULL REFERENCES users(id),
  -- Who pressed it. An inspection is evidence and so is sending one.
  sent_by       TEXT REFERENCES users(id),
  emailed       INTEGER NOT NULL DEFAULT 0,
  sent_at       TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_inspection_sends ON inspection_sends(inspection_id, sent_at DESC);

-- 057. What is written about an inspection photograph. `caption` is the
-- manager's own words and is the record the owner reads; `draft` is what the
-- model wrote when asked and is the team's working note. Stored beside each
-- other rather than one overwriting the other, so a draft nobody kept never
-- reads as a record somebody made.
CREATE TABLE IF NOT EXISTS inspection_photo_notes (
  photo_id      TEXT PRIMARY KEY REFERENCES inspection_photos(id) ON DELETE CASCADE,
  caption       TEXT,
  draft         TEXT,
  draft_unclear INTEGER NOT NULL DEFAULT 0,
  drafted_at    TEXT,
  drafted_by    TEXT REFERENCES users(id),
  updated_at    TEXT DEFAULT CURRENT_TIMESTAMP
);


-- 063. The summary the work order carries, written from the comments on the
-- flagged rooms. A SUMMARY IS NOT THE RECORD -- the same line 057 draws
-- between a caption and a draft -- so it is its own table: the rooms, notes
-- and captions stay the thing a deposit argument is run from, and this is a
-- derived paragraph marked as derived wherever it is drawn. `source` is
-- exactly what was summarised, stored verbatim, because a job can be raised
-- from an unfinished inspection and the notes can move on afterwards; keeping
-- it makes a stale summary a comparison rather than a guess.
CREATE TABLE IF NOT EXISTS inspection_summaries (
  inspection_id TEXT PRIMARY KEY REFERENCES inspections(id) ON DELETE CASCADE,
  summary       TEXT NOT NULL,
  source        TEXT NOT NULL,
  model         TEXT,
  written_at    TEXT,
  written_by    TEXT REFERENCES users(id)
);

-- 066. THE THREE WAYS A JOB ENDS WITHOUT RECORDING THAT WORK WAS DONE:
-- cancelled, deferred (a reversible hold, with the day it comes back) and
-- no_work (a completion with a reason). Append-only -- a `resumed` row is how
-- a hold ends, because "we put this off in January and picked it up in March"
-- is two facts. The current state is the newest row. See
-- migrations/066_job_endings.sql and app/shared/jobstate.js.
CREATE TABLE job_endings (
  id          TEXT PRIMARY KEY,
  job_id      TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,   -- cancelled | deferred | no_work | resumed
  note        TEXT,
  until       TEXT,            -- deferrals only; NULL is indefinite
  at          TEXT NOT NULL,
  by_user_id  TEXT REFERENCES users(id)
);
CREATE INDEX ix_job_endings_job ON job_endings(job_id, at DESC);
CREATE INDEX ix_job_endings_account ON job_endings(account_id, kind);

-- 068. INSPECTIONS ARRIVING FROM SOMEBODY ELSE'S SYSTEM. `inspection_sources`
-- is the retry key -- without it one walk becomes four inspections and four
-- jobs raised against one flat. `inspection_status_rules` is the account's own
-- dictionary for condition words (their "Poor" against our four statuses) and
-- `inspection_unmapped` is the queue of words that meant nothing, because the
-- alternative is refusing the post, which makes the sender retry for ever with
-- nobody told. See migrations/068_inspection_ingest.sql and
-- app/shared/inspectingest.js.
CREATE TABLE inspection_sources (
  inspection_id TEXT PRIMARY KEY REFERENCES inspections(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source        TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  token_id      TEXT REFERENCES api_tokens(id),
  created_at    TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX ux_inspection_sources_external
  ON inspection_sources(account_id, source, external_id);

CREATE TABLE inspection_status_rules (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source      TEXT NOT NULL DEFAULT '*',
  match_value TEXT NOT NULL,
  status      TEXT NOT NULL,   -- one of ROOM_STATUSES in shared/inspection.js
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX ux_inspection_status_rules
  ON inspection_status_rules(account_id, source, match_value);

CREATE TABLE inspection_unmapped (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,
  match_value TEXT NOT NULL,
  hits        INTEGER NOT NULL DEFAULT 0,
  last_seen   TEXT,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX ux_inspection_unmapped
  ON inspection_unmapped(account_id, source, match_value);

-- 070. Text messages past the included 2,500, billed on the following month:
-- one row per account per month, written by the nightly sweep before Stripe
-- is asked. See migrations/070_sms_overage.sql and app/shared/smsquota.js.
CREATE TABLE IF NOT EXISTS sms_overage (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  month         TEXT NOT NULL,
  used          INTEGER NOT NULL,
  allowance     INTEGER NOT NULL,
  blocks        INTEGER NOT NULL,
  amount_cents  INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','billed','failed','not_billable')),
  processor_ref TEXT,
  error         TEXT,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  billed_at     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sms_overage_month ON sms_overage(account_id, month);

-- 070: the account's own switch to turn text messages off.
CREATE TABLE IF NOT EXISTS account_sms_settings (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  sms_off     INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 071. An account's own fee terms, set from the staff console. No row means
-- the defaults in app/shared/fee.js; each figure falls back on its own.
CREATE TABLE IF NOT EXISTS account_fee_terms (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  fee_bps     INTEGER,
  cap_cents   INTEGER,
  free_cents  INTEGER,
  note        TEXT,
  updated_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 072. The tenant's own dashboard. How this account should reach a tenant and
-- who to call if it cannot, keyed by (account, person) because it is something
-- they told THIS landlord; and notices a manager posts to one building.
-- 074. "Sent via SubSub" on every work order: one claim link per work order,
-- stamped with the account that sent it and the company it went to, and which
-- account brought each sub onto SubSub. See migrations/074_wo_claims.sql.
CREATE TABLE IF NOT EXISTS wo_claim_links (
  token             TEXT PRIMARY KEY,
  work_order_id     TEXT NOT NULL UNIQUE REFERENCES work_orders(id) ON DELETE CASCADE,
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  company_id        TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at        TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  first_opened_at   TEXT,
  last_opened_at    TEXT,
  open_count        INTEGER NOT NULL DEFAULT 0,
  claimed_at        TEXT,
  claimed_user_id   TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS ix_wo_claim_links_account ON wo_claim_links(account_id);
CREATE INDEX IF NOT EXISTS ix_wo_claim_links_company ON wo_claim_links(company_id);

CREATE TABLE IF NOT EXISTS sub_attributions (
  company_id     TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  work_order_id  TEXT REFERENCES work_orders(id) ON DELETE SET NULL,
  token          TEXT,
  user_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
  claimed_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_sub_attributions_account ON sub_attributions(account_id);

-- 075. Referrals: a code per sub company and per hiring account, the arrivals,
-- who brought whom in (last touch at signup), the reward ledger and the
-- invitations a sub sent. Rules in shared/referral.js.
CREATE TABLE IF NOT EXISTS referral_codes (
  code        TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('sub', 'gc')),
  account_id  TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  company_id  TEXT REFERENCES companies(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((kind = 'sub' AND company_id IS NOT NULL) OR (kind = 'gc' AND account_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_referral_codes_gc ON referral_codes(account_id) WHERE kind = 'gc';
CREATE UNIQUE INDEX IF NOT EXISTS ux_referral_codes_sub ON referral_codes(company_id) WHERE kind = 'sub';

CREATE TABLE IF NOT EXISTS referral_touches (
  id       TEXT PRIMARY KEY,
  code     TEXT NOT NULL REFERENCES referral_codes(code) ON DELETE CASCADE,
  channel  TEXT NOT NULL CHECK (channel IN ('link', 'code', 'claim', 'passport')),
  at       TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_referral_touches_code ON referral_touches(code, at);

CREATE TABLE IF NOT EXISTS referral_attributions (
  subject_kind  TEXT NOT NULL CHECK (subject_kind IN ('account', 'company')),
  subject_id    TEXT NOT NULL,
  code          TEXT NOT NULL REFERENCES referral_codes(code) ON DELETE CASCADE,
  channel       TEXT NOT NULL CHECK (channel IN ('link', 'code', 'claim', 'passport')),
  touched_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (subject_kind, subject_id)
);
CREATE INDEX IF NOT EXISTS ix_referral_attributions_code ON referral_attributions(code);

CREATE TABLE IF NOT EXISTS referral_rewards (
  id                      TEXT PRIMARY KEY,
  code                    TEXT NOT NULL REFERENCES referral_codes(code) ON DELETE CASCADE,
  referred_account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind                    TEXT NOT NULL CHECK (kind IN ('sub_cash', 'gc_credit')),
  beneficiary             TEXT NOT NULL CHECK (beneficiary IN ('referrer', 'referred')),
  beneficiary_account_id  TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  beneficiary_company_id  TEXT REFERENCES companies(id) ON DELETE SET NULL,
  amount_cents            INTEGER NOT NULL CHECK (amount_cents > 0),
  status                  TEXT NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'approved', 'paid', 'applied', 'void')),
  trigger_invoice_id      TEXT,
  processor_ref           TEXT,
  reference               TEXT,
  note                    TEXT,
  error                   TEXT,
  created_at              TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  approved_at             TEXT,
  approved_by             TEXT REFERENCES users(id) ON DELETE SET NULL,
  paid_at                 TEXT,
  paid_by                 TEXT REFERENCES users(id) ON DELETE SET NULL,
  applied_at              TEXT,
  voided_at               TEXT,
  voided_by               TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_referral_reward ON referral_rewards(referred_account_id, kind, beneficiary);
CREATE INDEX IF NOT EXISTS ix_referral_rewards_code ON referral_rewards(code);
CREATE INDEX IF NOT EXISTS ix_referral_rewards_status ON referral_rewards(status);

CREATE TABLE IF NOT EXISTS referral_invites (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL REFERENCES referral_codes(code) ON DELETE CASCADE,
  sent_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  channel     TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
  to_email    TEXT,
  emailed     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_referral_invites_code ON referral_invites(code, created_at);

-- 076. Leads from the marketing site's free tools (/check, /handyman-limits).
CREATE TABLE IF NOT EXISTS leads (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  tool        TEXT NOT NULL CHECK (tool IN ('check', 'handyman_limits')),
  state       TEXT,
  detail      TEXT NOT NULL DEFAULT '{}',
  ref_code    TEXT,
  notified    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_leads_created ON leads(created_at);
CREATE INDEX IF NOT EXISTS ix_leads_email ON leads(email);

-- 077: the Sub Passport. See migrations/077_passport.sql.
CREATE TABLE IF NOT EXISTS passports (
  company_id     TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  slug           TEXT NOT NULL UNIQUE,
  published_at   TEXT,
  trades         TEXT NOT NULL DEFAULT '[]',
  founded_year   INTEGER,
  about          TEXT,
  contact_title  TEXT,
  view_count     INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS passport_photos (
  id          TEXT PRIMARY KEY,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  file_key    TEXT NOT NULL,
  file_type   TEXT,
  caption     TEXT,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  removed_at  TEXT
);
CREATE INDEX IF NOT EXISTS ix_passport_photos_company ON passport_photos (company_id, position);

CREATE TABLE IF NOT EXISTS passport_access (
  id            TEXT PRIMARY KEY,
  company_id    TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  requested_by  TEXT REFERENCES users(id),
  message       TEXT,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'declined', 'revoked')),
  requested_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  decided_at    TEXT,
  decided_by    TEXT REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_passport_access_live
  ON passport_access (company_id, account_id) WHERE status IN ('pending', 'approved');

CREATE TABLE IF NOT EXISTS license_reminders (
  id          TEXT PRIMARY KEY,
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  expires_on  TEXT NOT NULL,
  days_out    INTEGER NOT NULL,
  emailed     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_license_reminder
  ON license_reminders (company_id, expires_on, days_out);

-- 073. How the crew gets in, in words. See migrations/073_job_access.sql.
CREATE TABLE IF NOT EXISTS job_access (
  job_id      TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  how         TEXT,
  updated_by  TEXT,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tenant_contacts (
  account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prefer              TEXT,
  best_time           TEXT,
  emergency_name      TEXT,
  emergency_relation  TEXT,
  emergency_phone     TEXT,
  updated_at          TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (account_id, user_id)
);

CREATE TABLE IF NOT EXISTS building_notices (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  property_id  TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  body         TEXT,
  important    INTEGER NOT NULL DEFAULT 0,
  ends_on      TEXT,
  created_by   TEXT,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at   TEXT,
  emailed      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_building_notices_property ON building_notices(property_id, removed_at);

-- 078: hours worked on an hourly work order, and asking for more of them.
CREATE TABLE IF NOT EXISTS wo_hour_entries (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  milestone_id   TEXT NOT NULL REFERENCES wo_milestones(id) ON DELETE CASCADE,
  -- The day worked, YYYY-MM-DD. Quarter hours only: a quarter is exact in
  -- binary, so the amount paid can be recomputed from these rows to the cent.
  work_date      TEXT NOT NULL,
  hours          REAL NOT NULL CHECK (hours > 0 AND hours <= 24),
  note           TEXT,
  created_at     TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_wo_hour_entries_milestone ON wo_hour_entries(milestone_id);
CREATE INDEX IF NOT EXISTS ix_wo_hour_entries_wo ON wo_hour_entries(work_order_id);

-- Asking for more hours than were estimated. The ceiling is the work order's
-- own cap_hours plus every APPROVED row here, derived on read and never
-- written back onto the work order, which is not edited once accepted.
CREATE TABLE IF NOT EXISTS wo_hour_requests (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  hours          REAL NOT NULL CHECK (hours > 0),
  reason         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','approved','declined','withdrawn')),
  requested_by   TEXT REFERENCES users(id),
  requested_at   TEXT DEFAULT CURRENT_TIMESTAMP,
  decided_by     TEXT REFERENCES users(id),
  decided_at     TEXT,
  decided_note   TEXT
);
CREATE INDEX IF NOT EXISTS ix_wo_hour_requests_wo ON wo_hour_requests(work_order_id);
-- One open question per work order. The route checks first; this is what is
-- correct when two presses arrive at once.
CREATE UNIQUE INDEX IF NOT EXISTS ux_wo_hour_request_pending
  ON wo_hour_requests(work_order_id) WHERE status = 'pending';

-- 079: how long each trade takes. See migrations/079_job_spans.sql.
CREATE TABLE IF NOT EXISTS job_trade_spans (
  job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  trade           TEXT NOT NULL,
  start_date      TEXT NOT NULL,
  work_days       INTEGER NOT NULL CHECK (work_days BETWEEN 1 AND 365),
  weekends        INTEGER NOT NULL DEFAULT 0,
  set_by          TEXT REFERENCES users(id),
  set_at          TEXT DEFAULT CURRENT_TIMESTAMP,
  proposed_start  TEXT,
  proposed_days   INTEGER CHECK (proposed_days IS NULL OR proposed_days BETWEEN 1 AND 365),
  proposed_note   TEXT,
  proposed_by     TEXT REFERENCES users(id),
  proposed_at     TEXT,
  PRIMARY KEY (job_id, trade)
);
CREATE INDEX IF NOT EXISTS ix_job_trade_spans_start ON job_trade_spans(start_date);

-- 080. The ledger for "waiting on you" reminder emails; see app/shared/remind.js.
CREATE TABLE IF NOT EXISTS action_reminders (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL,
  job_id      TEXT NOT NULL,
  item_key    TEXT NOT NULL,
  party       TEXT NOT NULL CHECK (party IN ('contractor', 'manager', 'tenant')),
  step        INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
  emailed     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_action_reminder ON action_reminders(item_key, party, step);
CREATE INDEX IF NOT EXISTS ix_action_reminders_job ON action_reminders(job_id);

-- 081. Messages between an account and the people it already works with; see app/shared/messaging.js.
CREATE TABLE IF NOT EXISTS message_threads (
  id                TEXT PRIMARY KEY,
  thread_key        TEXT NOT NULL,
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('tenant', 'crew', 'owner')),
  party_user_id     TEXT REFERENCES users(id),
  party_company_id  TEXT REFERENCES companies(id),
  party_account_id  TEXT REFERENCES accounts(id),
  job_id            TEXT REFERENCES jobs(id) ON DELETE CASCADE,
  property_id       TEXT REFERENCES properties(id) ON DELETE SET NULL,
  created_by        TEXT REFERENCES users(id),
  created_at        TEXT NOT NULL,
  last_at           TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_message_thread_key ON message_threads(thread_key);
CREATE INDEX IF NOT EXISTS ix_message_threads_account ON message_threads(account_id, last_at);
CREATE INDEX IF NOT EXISTS ix_message_threads_company ON message_threads(party_company_id);
CREATE INDEX IF NOT EXISTS ix_message_threads_user ON message_threads(party_user_id);
CREATE INDEX IF NOT EXISTS ix_message_threads_party_account ON message_threads(party_account_id);
CREATE INDEX IF NOT EXISTS ix_message_threads_job ON message_threads(job_id);

CREATE TABLE IF NOT EXISTS messages (
  id              TEXT PRIMARY KEY,
  thread_id       TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  author_user_id  TEXT REFERENCES users(id),
  author_side     TEXT NOT NULL CHECK (author_side IN ('home', 'party')),
  body            TEXT NOT NULL DEFAULT '',
  photos          TEXT NOT NULL DEFAULT '[]',
  created_at      TEXT NOT NULL,
  edited_at       TEXT
);
CREATE INDEX IF NOT EXISTS ix_messages_thread ON messages(thread_id, created_at);

-- 103. A message somebody else wrote, deleted for one person only.
CREATE TABLE IF NOT EXISTS message_hides (
  message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  hidden_at   TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS ix_message_hides_user ON message_hides(user_id);

-- 105. Sales appointments booked before anything is a job.
CREATE TABLE IF NOT EXISTS sales_appointments (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'scheduled',
  direction     TEXT NOT NULL,
  source        TEXT,
  services      TEXT NOT NULL,
  details       TEXT NOT NULL DEFAULT '{}',
  home          TEXT NOT NULL DEFAULT '{}',
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  phone         TEXT NOT NULL,
  email         TEXT,
  street        TEXT NOT NULL,
  city          TEXT NOT NULL,
  state         TEXT NOT NULL,
  zip           TEXT NOT NULL,
  second        TEXT,
  date          TEXT NOT NULL,
  time          TEXT NOT NULL,
  minutes       INTEGER NOT NULL DEFAULT 90,
  rep_user_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  notes         TEXT,
  outcome_note  TEXT,
  job_id        TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  created_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status_at     TEXT
);
CREATE INDEX IF NOT EXISTS ix_sales_appointments_day ON sales_appointments(account_id, date);
CREATE INDEX IF NOT EXISTS ix_sales_appointments_rep ON sales_appointments(rep_user_id, date);

-- 106. CRM / Sales: consent and activity (shared/salescrm.js).
CREATE TABLE IF NOT EXISTS sales_consents (
  appointment_id    TEXT PRIMARY KEY REFERENCES sales_appointments(id) ON DELETE CASCADE,
  account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email             INTEGER NOT NULL,
  phone             INTEGER NOT NULL,
  text              INTEGER NOT NULL,
  record_call       INTEGER,
  script_version    TEXT NOT NULL,
  captured_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
  captured_at       TEXT NOT NULL,
  reminder_sent_for TEXT
);
CREATE INDEX IF NOT EXISTS ix_sales_consents_account ON sales_consents(account_id);

CREATE TABLE IF NOT EXISTS sales_activities (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  appointment_id  TEXT NOT NULL REFERENCES sales_appointments(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  body            TEXT,
  direction       TEXT,
  outcome         TEXT,
  channel         TEXT,
  due_date        TEXT,
  assignee_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  done_at         TEXT,
  done_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
  file_key        TEXT,
  file_name       TEXT,
  file_type       TEXT,
  file_size       INTEGER,
  record_consent  INTEGER,
  reminded_at     TEXT,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_sales_activities_appt ON sales_activities(appointment_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_activities_due ON sales_activities(account_id, kind, due_date);

-- 107. CRM leads (see migrations/107_crm_leads.sql).
CREATE TABLE IF NOT EXISTS sales_leads (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stage       TEXT NOT NULL DEFAULT 'lead',
  first_name  TEXT,
  last_name   TEXT,
  phone       TEXT,
  email       TEXT,
  street      TEXT,
  city        TEXT,
  state       TEXT,
  zip         TEXT,
  services    TEXT NOT NULL DEFAULT '[]',
  source      TEXT,
  notes       TEXT,
  owner_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  stage_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_sales_leads_account ON sales_leads(account_id, stage);
CREATE INDEX IF NOT EXISTS ix_sales_leads_phone ON sales_leads(account_id, phone);

-- Which lead an appointment belongs to. A table rather than a column on
-- sales_appointments, so this is one paste with no ALTER TABLE.
CREATE TABLE IF NOT EXISTS sales_lead_links (
  appointment_id TEXT PRIMARY KEY REFERENCES sales_appointments(id) ON DELETE CASCADE,
  lead_id        TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  linked_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_sales_lead_links_lead ON sales_lead_links(lead_id);

-- Every contact with a lead, both ways. channel is email, text, mail, call
-- or note. An outbound email carries the reply token its Reply-To was made
-- from, so a homeowner's answer lands back here as an inbound row. read_at is
-- for inbound rows: an answer nobody on the team has opened is the Inbox's
-- unread count. mailed_at is a printed letter somebody says went in the mail.
CREATE TABLE IF NOT EXISTS lead_messages (
  id           TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id      TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  channel      TEXT NOT NULL,
  direction    TEXT NOT NULL DEFAULT 'outbound',
  subject      TEXT,
  body         TEXT,
  to_addr      TEXT,
  status       TEXT NOT NULL,
  error        TEXT,
  outcome      TEXT,
  reply_token  TEXT,
  sent_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  read_at      TEXT,
  mailed_at    TEXT,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lead_messages_lead ON lead_messages(lead_id, created_at);
CREATE INDEX IF NOT EXISTS ix_lead_messages_account ON lead_messages(account_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS ux_lead_messages_token ON lead_messages(reply_token) WHERE reply_token IS NOT NULL;

-- Consent to follow up, asked of a lead directly. Until now it was asked only
-- when an appointment was booked, so a lead added by hand could never be
-- emailed. The newest answer on file wins, whether it came from here or from
-- an appointment.
CREATE TABLE IF NOT EXISTS sales_lead_consents (
  lead_id        TEXT PRIMARY KEY REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  email          INTEGER,
  phone          INTEGER,
  text           INTEGER,
  script_version TEXT,
  captured_by    TEXT,
  captured_at    TEXT NOT NULL
);

-- 110. The CRM's selling half (see migrations/110_crm_selling.sql).
-- One per estimate. amount_cents is what it is quoted (or sold) at;
-- expected_close is when it should close; lost_reason is one of
-- LOST_REASONS and is kept only while the estimate is marked not sold.
CREATE TABLE IF NOT EXISTS sales_deals (
  appointment_id TEXT PRIMARY KEY REFERENCES sales_appointments(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  amount_cents   INTEGER,
  expected_close TEXT,
  lost_reason    TEXT,
  lost_note      TEXT,
  updated_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sales_deals_account ON sales_deals(account_id);

-- A lead's opt-out. unsubscribed_at is the homeowner pressing the link in an
-- email; dnc_at is the office marking them Do not contact.
CREATE TABLE IF NOT EXISTS lead_opt_outs (
  lead_id         TEXT PRIMARY KEY REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  unsubscribed_at TEXT,
  dnc_at          TEXT,
  dnc_by          TEXT REFERENCES users(id) ON DELETE SET NULL,
  dnc_reason      TEXT,
  updated_at      TEXT NOT NULL
);

-- The token in every email's unsubscribe link: one per lead, random, never
-- derived from anything about them.
CREATE TABLE IF NOT EXISTS lead_unsub_tokens (
  token      TEXT PRIMARY KEY,
  lead_id    TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_lead_unsub_tokens_lead ON lead_unsub_tokens(lead_id);

-- The account's own email templates. The starters are in code.
CREATE TABLE IF NOT EXISTS crm_templates (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  channel    TEXT NOT NULL DEFAULT 'email'
);
-- 111. channel: email, text or mail.
CREATE INDEX IF NOT EXISTS ix_crm_templates_account ON crm_templates(account_id);

-- A sequence: steps is a JSON list of {day, templateId}.
CREATE TABLE IF NOT EXISTS crm_sequences (
  id              TEXT PRIMARY KEY,
  account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  steps           TEXT NOT NULL,
  stop_on_booking INTEGER NOT NULL DEFAULT 1,
  active          INTEGER NOT NULL DEFAULT 1,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_crm_sequences_account ON crm_sequences(account_id);

-- A lead on a sequence. next_step is the index of the next email; next_at is
-- when it is due. One running per lead, held by the partial index.
CREATE TABLE IF NOT EXISTS crm_enrollments (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id        TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  sequence_id    TEXT NOT NULL REFERENCES crm_sequences(id) ON DELETE CASCADE,
  start_stage    TEXT,
  enrolled_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  started_at     TEXT NOT NULL,
  next_step      INTEGER NOT NULL DEFAULT 0,
  next_at        TEXT,
  sent_count     INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active',
  stopped_reason TEXT,
  stopped_at     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_crm_enrollments_live ON crm_enrollments(lead_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS ix_crm_enrollments_due ON crm_enrollments(status, next_at);

-- 104. Staff's settings for each email SubSub sends.
CREATE TABLE IF NOT EXISTS notice_settings (
  kind        TEXT PRIMARY KEY,
  enabled     INTEGER NOT NULL DEFAULT 1,
  subject     TEXT,
  body        TEXT,
  updated_at  TEXT NOT NULL,
  updated_by  TEXT
);

CREATE TABLE IF NOT EXISTS message_reads (
  thread_id    TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id),
  read_at      TEXT,
  notified_at  TEXT,
  PRIMARY KEY (thread_id, user_id)
);

-- 082. Which job a conversation turned into; see app/shared/messaging.js.
CREATE TABLE IF NOT EXISTS thread_job_links (
  thread_id   TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  job_id      TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (thread_id, job_id)
);
CREATE INDEX IF NOT EXISTS ix_thread_job_links_job ON thread_job_links(job_id);

-- 083. A reply address per person per conversation; see app/shared/messaging.js.
CREATE TABLE IF NOT EXISTS message_reply_tokens (
  token       TEXT PRIMARY KEY,
  thread_id   TEXT NOT NULL REFERENCES message_threads(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  account_id  TEXT NOT NULL,
  side        TEXT NOT NULL CHECK (side IN ('home', 'party')),
  created_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_message_reply_tokens_seat
  ON message_reply_tokens(thread_id, user_id, account_id);

-- 084. The per-unit setup fee, once per account. See app/shared/unitpricing.js.
CREATE TABLE account_setup_fees (
  account_id   TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  tier         TEXT NOT NULL,
  units        INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'invoiced', 'paid_at_checkout')),
  stripe_ref   TEXT,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  charged_at   TEXT
);

-- 085. Where an address is, for the maps. A shared cache keyed by the address
-- line, with no account column on purpose. See app/shared/mapgeo.js.
CREATE TABLE geocodes (
  address_key TEXT PRIMARY KEY,
  lat         REAL,
  lng         REAL,
  precision   TEXT NOT NULL CHECK (precision IN ('address', 'zip', 'city', 'none')),
  source      TEXT,
  checked_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 086. The units an account told us at signup, used to price Scale per unit
-- until a building carries a unit count. See app/shared/unitpricing.js.
CREATE TABLE portfolio_estimates (
  account_id     TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  total_units    INTEGER NOT NULL CHECK (total_units >= 0),
  occupied_units INTEGER CHECK (occupied_units IS NULL
                   OR (occupied_units >= 0 AND occupied_units <= total_units)),
  source         TEXT NOT NULL DEFAULT 'signup',
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 089: a sub's own BBB profile, linked from their Passport.
CREATE TABLE IF NOT EXISTS bbb_profiles (
  company_id      TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  profile_url     TEXT NOT NULL,
  bbb_id          TEXT NOT NULL,
  business_id     TEXT NOT NULL,
  rating          TEXT,
  accredited      INTEGER NOT NULL DEFAULT 0,
  checked_at      TEXT,
  last_failed_at  TEXT,
  last_error      TEXT,
  linked_at       TEXT DEFAULT CURRENT_TIMESTAMP,
  linked_by       TEXT REFERENCES users(id)
);

-- 090: which of its own integrations an account has switched off. No row is on.
CREATE TABLE IF NOT EXISTS account_integrations (
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider    TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_by  TEXT REFERENCES users(id),
  PRIMARY KEY (account_id, provider)
);

-- 091: an account's connection to an outside system. The token is sealed.
CREATE TABLE IF NOT EXISTS account_connections (
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,
  secret_enc    TEXT NOT NULL,
  label         TEXT,
  connected_at  TEXT DEFAULT CURRENT_TIMESTAMP,
  connected_by  TEXT REFERENCES users(id),
  last_ok_at    TEXT,
  last_error    TEXT,
  PRIMARY KEY (account_id, provider)
);

-- 093: a job held for a contractor who is not on SubSub yet, issued when they
-- accept the invite.
CREATE TABLE IF NOT EXISTS held_assignments (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL,
  job_id        TEXT NOT NULL,
  trade         TEXT NOT NULL,
  company_id    TEXT NOT NULL,
  payload       TEXT NOT NULL DEFAULT '{}',
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at   TEXT,
  work_order_id TEXT,
  release_error TEXT,
  cancelled_at  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_held_open
  ON held_assignments(job_id, trade) WHERE released_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_held_company ON held_assignments(account_id, company_id);

-- 094: Google Calendar connections, the events written for each visit, and
-- the one-use state for the consent screen.
CREATE TABLE IF NOT EXISTS gcal_connections (
  user_id        TEXT PRIMARY KEY,
  google_email   TEXT,
  refresh_enc    TEXT NOT NULL,
  calendar_id    TEXT,
  time_zone      TEXT NOT NULL DEFAULT 'UTC',
  sync_on        INTEGER NOT NULL DEFAULT 1,
  block_on       INTEGER NOT NULL DEFAULT 1,
  connected_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_synced_at TEXT,
  last_error     TEXT
);
CREATE TABLE IF NOT EXISTS gcal_events (
  user_id     TEXT NOT NULL,
  visit_id    TEXT NOT NULL,
  event_id    TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  synced_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, visit_id)
);
CREATE TABLE IF NOT EXISTS gcal_states (
  state      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  return_to  TEXT,
  time_zone  TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  used_at    TEXT
);

-- 108 — CRM sales appointments on a "SubSub Sales" Google calendar.
CREATE TABLE IF NOT EXISTS gcal_sales (
  user_id        TEXT PRIMARY KEY,
  sales_on       INTEGER NOT NULL DEFAULT 1,
  calendar_id    TEXT,
  last_synced_at TEXT,
  last_error     TEXT
);
CREATE TABLE IF NOT EXISTS gcal_sales_events (
  user_id        TEXT NOT NULL,
  appointment_id TEXT NOT NULL,
  event_id       TEXT NOT NULL,
  fingerprint    TEXT NOT NULL,
  synced_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, appointment_id)
);

-- ---------------------------------------------------------------------------
-- 099 — a second business on one login
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS business_links (
  id           TEXT PRIMARY KEY,
  account_a    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  account_b    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by   TEXT,
  created_at   TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  discount_on  TEXT,
  discount_at  TEXT
);
-- 099. One pair per account, either side; discount_on is the account Stripe
-- is discounting now. (After the table, for SQLite's DROP COLUMN rewrite.)
CREATE UNIQUE INDEX IF NOT EXISTS ux_business_links_a ON business_links(account_a);
CREATE UNIQUE INDEX IF NOT EXISTS ux_business_links_b ON business_links(account_b);

-- ---------------------------------------------------------------------------
-- 100 — one owner per account
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS account_owners (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id),
  set_at      TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  set_by      TEXT,
  note        TEXT
);
-- 100. The owner is always an admin of the account; the admin nobody else
-- can remove or demote. (After the table, for SQLite's DROP COLUMN rewrite.)

CREATE TABLE IF NOT EXISTS roster_applications (
  engagement_id TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL,
  company_id    TEXT NOT NULL,
  state         TEXT NOT NULL DEFAULT 'pending',
  applied_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at    TEXT,
  decided_by    TEXT
);
CREATE INDEX IF NOT EXISTS ix_roster_applications_account
  ON roster_applications (account_id, state);
-- 102: a form application waits here (pending) with its engagement paused
-- until the account accepts or declines it.

-- 111. A follow-up on a lead, with or without an estimate booked; a text or
-- letter step in a sequence lands here too.
CREATE TABLE IF NOT EXISTS lead_followups (
  id            TEXT PRIMARY KEY,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id       TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  body          TEXT NOT NULL,
  channel       TEXT NOT NULL,
  due_date      TEXT NOT NULL,
  assignee_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  enrollment_id TEXT,
  template_id   TEXT,
  done_at       TEXT,
  done_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
  reminded_at   TEXT,
  created_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lead_followups_due ON lead_followups(account_id, done_at, due_date);
CREATE INDEX IF NOT EXISTS ix_lead_followups_lead ON lead_followups(lead_id);

-- 112. Markets.
CREATE TABLE IF NOT EXISTS sales_markets (
  id          TEXT PRIMARY KEY,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  zips        TEXT NOT NULL DEFAULT '[]',
  cities      TEXT NOT NULL DEFAULT '[]',
  services    TEXT NOT NULL DEFAULT '[]',
  active      INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_sales_markets_account ON sales_markets(account_id);

-- 113. The rest of the CRM (see migrations/113_crm_plus.sql).
CREATE TABLE IF NOT EXISTS sales_proposals (
  id             TEXT PRIMARY KEY,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id        TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  appointment_id TEXT REFERENCES sales_appointments(id) ON DELETE SET NULL,
  token          TEXT NOT NULL,
  title          TEXT NOT NULL,
  items          TEXT NOT NULL,
  total_cents    INTEGER NOT NULL,
  notes          TEXT,
  status         TEXT NOT NULL DEFAULT 'draft',
  sent_at        TEXT,
  viewed_at      TEXT,
  signed_at      TEXT,
  signer_name    TEXT,
  signed_hash    TEXT,
  declined_at    TEXT,
  decline_note   TEXT,
  expires_at     TEXT,
  created_by     TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sales_proposals_token ON sales_proposals(token);
CREATE INDEX IF NOT EXISTS ix_sales_proposals_lead ON sales_proposals(lead_id);
CREATE TABLE IF NOT EXISTS lead_claims (
  lead_id          TEXT PRIMARY KEY REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status           TEXT NOT NULL DEFAULT 'not_filed',
  carrier          TEXT,
  claim_number     TEXT,
  adjuster_name    TEXT,
  adjuster_phone   TEXT,
  adjuster_meeting TEXT,
  approved_cents   INTEGER,
  deductible_cents INTEGER,
  notes            TEXT,
  updated_by       TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS crm_settings (
  account_id         TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  routing_mode       TEXT NOT NULL DEFAULT 'none',
  routing_reps       TEXT NOT NULL DEFAULT '[]',
  market_reps        TEXT NOT NULL DEFAULT '{}',
  routing_cursor     INTEGER NOT NULL DEFAULT 0,
  alert_new_leads    INTEGER NOT NULL DEFAULT 1,
  review_url         TEXT,
  review_delay_days  INTEGER NOT NULL DEFAULT 3,
  repeat_months      INTEGER DEFAULT 11,
  commission_bps     INTEGER,
  rep_commission     TEXT NOT NULL DEFAULT '{}',
  commission_basis   TEXT NOT NULL DEFAULT 'sale',
  custom_fields      TEXT NOT NULL DEFAULT '[]',
  updated_at         TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lead_meta (
  lead_id    TEXT PRIMARY KEY REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  tags       TEXT NOT NULL DEFAULT '[]',
  custom     TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS crm_views (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  filters    TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_crm_views_user ON crm_views(account_id, user_id);
CREATE TABLE IF NOT EXISTS lead_files (
  id          TEXT PRIMARY KEY,
  lead_id     TEXT NOT NULL REFERENCES sales_leads(id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  file_key    TEXT NOT NULL,
  name        TEXT NOT NULL,
  type        TEXT,
  size        INTEGER,
  kind        TEXT NOT NULL DEFAULT 'other',
  source      TEXT NOT NULL DEFAULT 'upload',
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_lead_files_lead ON lead_files(lead_id);
CREATE TABLE IF NOT EXISTS crm_aftercare (
  appointment_id TEXT NOT NULL REFERENCES sales_appointments(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lead_id        TEXT,
  done_at        TEXT NOT NULL,
  result         TEXT,
  PRIMARY KEY (appointment_id, kind)
);
CREATE TABLE IF NOT EXISTS crm_commissions (
  appointment_id TEXT PRIMARY KEY REFERENCES sales_appointments(id) ON DELETE CASCADE,
  account_id     TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  rep_user_id    TEXT REFERENCES users(id) ON DELETE SET NULL,
  value_cents    INTEGER,
  value_source   TEXT,
  bps            INTEGER NOT NULL,
  amount_cents   INTEGER NOT NULL,
  paid_at        TEXT NOT NULL,
  paid_ref       TEXT,
  paid_by        TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS sales_estimate_extras (
  proposal_id   TEXT PRIMARY KEY REFERENCES sales_proposals(id) ON DELETE CASCADE,
  account_id    TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_type  TEXT,
  target_start  TEXT,
  details       TEXT NOT NULL DEFAULT '[]',
  schedule      TEXT NOT NULL DEFAULT '[]',
  tasks         TEXT NOT NULL DEFAULT '[]',
  cost_cents    INTEGER,
  show_logo     INTEGER NOT NULL DEFAULT 1,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_estimate_extras_account ON sales_estimate_extras(account_id);

CREATE TABLE IF NOT EXISTS estimate_branding (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  logo_key    TEXT,
  updated_at  TEXT NOT NULL
);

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

CREATE TABLE IF NOT EXISTS mail_states (
  state       TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    TEXT NOT NULL,
  return_to   TEXT,
  time_zone   TEXT,
  created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  used_at     TEXT
);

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

CREATE TABLE IF NOT EXISTS ms_events (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,
  item_key     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  fingerprint  TEXT NOT NULL,
  synced_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, item_key)
);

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

CREATE TABLE IF NOT EXISTS market_prefs (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  no_overlap  INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS market_mirror (
  account_id  TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  market_id   TEXT REFERENCES sales_markets(id) ON DELETE SET NULL,
  on_at       TEXT,
  updated_at  TEXT NOT NULL
);

-- The job a signed estimate became, when the estimate was written with no
-- appointment to carry the link. One row per estimate: the key is what stops
-- one sale becoming two jobs.
CREATE TABLE IF NOT EXISTS estimate_jobs (
  proposal_id TEXT PRIMARY KEY REFERENCES sales_proposals(id) ON DELETE CASCADE,
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  job_id      TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL
);


-- 118. Reviews.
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

-- 119. Internal events for the companies on a roster.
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

-- 121. Contact channels (see migrations/121_contact_channels.sql).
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

-- 122. Agreement signers (title, time zone) and an account's own time zone.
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
