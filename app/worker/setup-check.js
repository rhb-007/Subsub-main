// What this Worker can actually see, and what it cannot.
//
// Written after an afternoon spent comparing a screenshot of the Cloudflare
// dashboard against a list of names by eye. Password resets were failing with
// nothing to go on, the console kept working because staff sign in through
// Access rather than Supabase, and the only way to check whether
// SUPABASE_URL was really set was to read it off a photograph. A name that
// is one letter wrong looks exactly like a name that is right.
//
// So the Worker says. Names only, never values: this answers "is it set",
// which is the question, and a console that prints secrets is a console that
// leaks them into a screenshot the next time somebody asks for help.
//
// The near-miss check is the point of the whole file. A missing SUPABASE_URL
// beside a present SUPBASE_URL is a typo, not an absence, and saying so
// turns an afternoon into a glance.

const GROUPS = [
  {
    id: "auth", label: "Customer sign-in (Supabase)",
    vars: ["SUPABASE_URL", "SUPABASE_ANON_KEY"],
    matters: "Without these, customers cannot sign in and password resets cannot be sent. "
      + "Staff sign in through Cloudflare Access instead, so this console keeps working either way — "
      + "which is exactly why a missing one goes unnoticed.",
  },
  {
    // The same two settings as the group above, because Google sign-in goes
    // through Supabase: Google's client id and secret live in Supabase's
    // dashboard, never in this Worker. Its own row so a provider switched off
    // in Supabase is a light of its own rather than hiding under a green one.
    id: "google", label: "Google sign-in (through Supabase)",
    vars: ["SUPABASE_URL", "SUPABASE_ANON_KEY"],
    matters: "The Continue with Google button on every sign-in page. Google's own keys are set in Supabase "
      + "(Authentication, Sign In / Providers, Google), so this asks Supabase whether that provider is on.",
  },
  {
    id: "mail", label: "Email (Resend)",
    vars: ["RESEND_API_KEY", "MAIL_FROM"],
    matters: "Document requests, work orders and application receipts. "
      + "Password reset mail comes from Supabase, not from here.",
  },
  {
    id: "billing", label: "Billing (Stripe)",
    vars: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
      "STRIPE_PRICE_SCALE_MONTHLY", "STRIPE_PRICE_SCALE_ANNUAL"],
    matters: "Checkout, the billing portal, and the webhook that tells SubSub somebody paid. "
      + "Without the webhook secret, payments succeed at Stripe and never reach the account.",
  },
  // Its own group rather than one more name in Billing, because it is its own
  // endpoint with its own signing secret, and Billing reading "Configured"
  // said nothing about whether a subcontractor's payout status could ever
  // move. Both names were read by the Worker and listed by nothing here, so
  // the panel called them "set but unread" -- the opposite of the truth.
  {
    id: "payouts", label: "Paying subcontractors (Stripe Connect)",
    vars: ["STRIPE_SECRET_KEY", "STRIPE_CONNECT_WEBHOOK_SECRET"],
    matters: "The webhook that tells SubSub a subcontractor's payout account was verified or changed. "
      + "Without its signing secret every Connect event is refused, so a payout status only moves "
      + "when somebody opens the panel.",
  },
  // Optional. Set MESSAGE_REPLY_DOMAIN only once that domain's mail reaches
  // the Worker -- through Resend's inbound webhook (the signing secret below)
  // or Cloudflare Email Routing. A Reply-To nobody receives is a reply that
  // vanishes, so until then every message email says to answer in the app.
  // RESEND_INBOUND_API_KEY is only needed when the sending key is
  // sending-only and cannot read received mail back.
  {
    id: "replies", label: "Email replies to messages",
    vars: ["MESSAGE_REPLY_DOMAIN", "RESEND_WEBHOOK_SECRET", "RESEND_INBOUND_API_KEY"],
    matters: "Answering a SubSub message by replying to its email. Resend receives mail for the "
      + "reply domain (reply.subsub.work) and calls /api/inbound/resend, signed with the webhook "
      + "secret. Unset, message emails still go, and say to reply in the app.",
  },
  {
    id: "ai", label: "AI photo notes (Claude)",
    vars: ["ANTHROPIC_API_KEY"],
    matters: "Drafting the note on an inspection photograph and the summary on a work order. "
      + "Unset, the Draft notes button is not shown and notes are typed by hand -- nothing else needs it.",
  },
  {
    id: "connections", label: "Connected accounts (CompanyCam)",
    vars: ["INTEGRATION_SECRET_KEY"],
    matters: "Sealing the CompanyCam token an account pastes in Account -> Integrations, so the "
      + "database never holds it in the clear. Any long random string. Unset, connecting is "
      + "refused by name and nothing else changes. Changing it disconnects every account.",
  },
  {
    id: "gcal", label: "Google Calendar sync",
    vars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "INTEGRATION_SECRET_KEY"],
    matters: "Putting SubSub jobs on a person's own Google Calendar and not booking them over something "
      + "already on it. The OAuth client is made in Google Cloud; its refresh tokens are sealed with "
      + "INTEGRATION_SECRET_KEY. Unset, the Google Calendar panel says it is not set up and nothing else changes.",
  },
  {
    id: "outlook", label: "Outlook mail and calendar (Microsoft)",
    vars: ["MS_CLIENT_ID", "MS_CLIENT_SECRET", "INTEGRATION_SECRET_KEY"],
    matters: "Sending lead emails from a person's own Outlook, and putting their jobs and sales appointments on "
      + "Outlook Calendar. The app is registered in Azure (Microsoft Entra), with "
      + "https://api.subsub.work/api/microsoft/callback as its redirect URI; refresh tokens are sealed with "
      + "INTEGRATION_SECRET_KEY. Unset, the Outlook options say they are not set up and nothing else changes.",
  },
  {
    id: "gcal-redirect", label: "Google Calendar return address (only if not the default)",
    vars: ["GOOGLE_CALENDAR_REDIRECT_URI"],
    matters: "Only needed when the API is not served from api.subsub.work. It must match the Authorized "
      + "redirect URI on the Google OAuth client exactly. Off is normal.",
  },
  {
    id: "wallet", label: "Apple Wallet Passport card",
    vars: ["APPLE_PASS_TYPE_ID", "APPLE_TEAM_ID", "APPLE_PASS_CERT", "APPLE_PASS_KEY", "APPLE_WWDR_CERT"],
    matters: "The Add to Apple Wallet button on a subcontractor's Passport tab. The Pass Type ID and Team ID "
      + "name the pass, the certificate and its private key (PEM) sign it, and Apple's WWDR G4 "
      + "certificate (PEM) lets an iPhone trust it. Unset, the button is not drawn.",
  },
  {
    id: "wallet-pass", label: "Apple Wallet key passphrase (only if the key has one)",
    vars: ["APPLE_PASS_KEY_PASSPHRASE"],
    matters: "Only needed when APPLE_PASS_KEY is an encrypted key. Off is normal.",
  },
  {
    id: "sms", label: "Text messages (Twilio)",
    vars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"],
    matters: "Texting a tenant their invite. Unset, invites still go by email and "
      + "nothing is silently dropped -- the send is reported as not configured.",
  },
  {
    id: "messenger", label: "Facebook Messenger into the CRM (Meta app)",
    vars: ["META_APP_SECRET", "META_VERIFY_TOKEN"],
    matters: "Messages to an account's Facebook Page arriving in its CRM Inbox. The app secret checks "
      + "Meta's signature on each delivery, and the verify token is what Meta is given when the webhook "
      + "is subscribed. Unset, the Messenger channel cannot be switched on. Texts and WhatsApp use the "
      + "Twilio settings above.",
  },
  {
    id: "messenger-version", label: "Facebook Graph API version (only to override)",
    vars: ["META_GRAPH_VERSION"],
    matters: "Which Graph API version replies are sent through. Unset is v24.0.",
  },
  {
    id: "hostnames", label: "Branded addresses (Cloudflare)",
    vars: ["CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_ZONE_ID", "CF_PAGES_PROJECT"],
    matters: "Provisioning a Scale account's own address. Unset, nothing is provisioned and "
      + "no address fails — it simply never starts.",
  },
  {
    id: "staff", label: "Staff sign-in (Cloudflare Access)",
    vars: ["ACCESS_TEAM_DOMAIN", "ACCESS_AUD"],
    matters: "How this console verifies that a request really came through Access.",
  },
  {
    id: "licenses", label: "License verifiers",
    vars: ["STATELICENSE_API_KEY", "TRADESAPI_API_KEY"],
    matters: "Checking a contractor's license outside the six states wired to their own open data. "
      + "Unset, those states answer as before and everywhere else is reported as unsupported -- "
      + "which is the honest answer, not a silent pass.",
  },
  {
    // Its own group rather than a third key beside the verifiers: it names WHICH
    // one, and is meaningless without that one's key, so pairing them would
    // read a verifier set up for the app as a half-configured public checker.
    id: "lookup-partner", label: "Public license checker partner",
    vars: ["LICENSE_LOOKUP_PARTNER"],
    matters: "Which license verifier (statelicense or tradesapi) the public checker at "
      + "subsub.work/check may use. Unset, the checker answers from the state's own records "
      + "where SubSub reads them (Washington) and links every other state's board.",
  },
  {
    id: "zapier", label: "Zapier app invite link",
    vars: ["ZAPIER_INVITE_URL"],
    matters: "The link (from Zapier's Manage -> Sharing) that the Zapier card in Account -> "
      + "Integrations opens, while the app is private. Unset, the card shows how to use a "
      + "Webhooks by Zapier step instead, which works today.",
  },
  {
    id: "leads", label: "Leads from the free tools",
    vars: ["LEADS_EMAIL"],
    matters: "Where a lead from subsub.work/check or /handyman-limits is emailed. Unset, leads "
      + "are still kept in the leads table (migration 076) and nobody is told about them.",
  },
  {
    id: "bbb", label: "BBB rating on the Passport",
    vars: ["BBB_API_TOKEN"],
    matters: "The BBB rating a sub links from their Passport, read through the official BBB API "
      + "(needs an approved registration at developer.bbb.org). Unset, a sub can still link their "
      + "profile and no rating is drawn anywhere.",
  },
  {
    id: "demo", label: "Book a demo (Cal)",
    vars: ["CAL_API_KEY", "CAL_EVENT_TYPE_ID"],
    matters: "Real availability and real bookings on the marketing site's demo form. "
      + "Unset, the form says booking is not switched on and offers an email address -- "
      + "it never shows times nobody can keep, which is what it did before it had an upstream. "
      + "CAL_EVENT_TYPE_ID is the event's number or its public name, username/slug.",
  },
  {
    id: "cron", label: "Scheduled jobs",
    vars: ["CRON_SECRET"],
    matters: "Only needed to run a nightly sweep by hand; the schedule itself does not use it.",
  },
];

// Every name the Worker was given a string for. Bindings -- the database, the
// bucket, a service -- are objects, and listing them here would suggest they
// were settings somebody could mistype.
const settingNames = (env) =>
  Object.keys(env || {}).filter((k) => typeof env[k] === "string");

// Ordinary edit distance, capped: two names this far apart are not a typo of
// each other and running the full matrix on every pair is wasted work.
function distance(a, b, cap = 3) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      best = Math.min(best, row[j]);
    }
    if (best > cap) return cap + 1;
    prev = row;
  }
  return prev[b.length];
}

// The name somebody probably meant to type. Only offered when it is not
// itself a setting the Worker wants -- otherwise a present STRIPE_SECRET_KEY
// would be suggested as a misspelling of STRIPE_WEBHOOK_SECRET.
function nearMiss(wanted, present, allWanted) {
  let best = null, bestD = Infinity;
  for (const name of present) {
    if (allWanted.has(name)) continue;
    const d = distance(wanted, name);
    if (d < bestD) { bestD = d; best = name; }
  }
  return bestD <= 3 ? { name: best, distance: bestD } : null;
}

export function setupCheck(env) {
  const present = settingNames(env);
  const has = new Set(present.filter((k) => String(env[k]).trim() !== ""));
  const allWanted = new Set(GROUPS.flatMap((g) => g.vars));

  const groups = GROUPS.map((g) => {
    const vars = g.vars.map((name) => {
      const set = has.has(name);
      return {
        name, set,
        // A name one letter out is the single likeliest reason for a
        // setting to be "missing" on a dashboard that visibly lists it.
        suggestion: set ? null : nearMiss(name, present, allWanted),
      };
    });
    const missing = vars.filter((v) => !v.set);
    return {
      id: g.id, label: g.label, matters: g.matters, vars,
      // Partly configured is its own state and the worst one: half a Stripe
      // setup takes payments it cannot record.
      state: missing.length === 0 ? "ok" : missing.length === g.vars.length ? "off" : "partial",
    };
  });

  // Anything set that nothing reads. Usually a rename left behind, sometimes
  // the other half of a typo.
  const unused = present
    .filter((k) => !allWanted.has(k) && !k.startsWith("VITE_")
      && !["STAFF_EMAIL_DOMAIN", "STAFF_ALLOW_PASSWORD", "APP_DOMAIN", "RESEND_API_BASE"].includes(k));

  return { groups, unused };
}
