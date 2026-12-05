// 118. Reviews: the platform-neutral half of reputation management.
//
// What this builds, and what it deliberately does not. Google, Thumbtack, Yelp
// and Birdeye each gate their review APIs behind partner approval SubSub does
// not have yet, so reading reviews from them and posting replies through them
// is not built: a connection written without their real answers looks
// supported and fails on first contact. What IS built works without any of
// them:
//   - an invitation after the work is done, linking to the platforms the
//     account lists, with every click counted;
//   - a dashboard of the reviews the account records, by platform;
//   - a reply drafted for each one, which a person edits, copies and posts.
//
// THREE PLATFORM RULES ARE IN THIS FILE BECAUSE THEY ARE NOT OURS TO BEND.
//   - One homeowner's review is never copied to another platform. Each
//     platform needs the homeowner's own review; syndicating one breaks every
//     platform's policy.
//   - YELP IS NEVER IN AN INVITATION. Yelp asks businesses not to solicit
//     reviews, so its link is kept for the dashboard only.
//   - NO REVIEW GATING. The invitation is neutral and offers every eligible
//     platform to everybody: asking "were you happy?" first and sending only
//     the happy ones to Google is what Google's policy forbids by name.

export const REVIEW_PLATFORMS = [
  { id: "google", label: "Google", invite: true,
    hosts: ["google.com", "g.page", "goo.gl", "maps.app.goo.gl", "g.co"],
    hint: "Your Google review link (Business Profile → Ask for reviews).",
    api: "Google Business Profile API" },
  { id: "thumbtack", label: "Thumbtack", invite: true, hosts: ["thumbtack.com"],
    hint: "Your Thumbtack profile.", api: "Thumbtack Partner Platform" },
  { id: "birdeye", label: "Birdeye", invite: true, hosts: ["birdeye.com"],
    hint: "Your Birdeye review page.", api: "Birdeye partner API" },
  { id: "yelp", label: "Yelp", invite: false, hosts: ["yelp.com"],
    hint: "Your Yelp page. Shown on your dashboard only: Yelp asks businesses not to request reviews, so it is never in an invitation.",
    api: "Yelp Partner API" },
];
export const PLATFORM_IDS = REVIEW_PLATFORMS.map((p) => p.id);
// A review recorded from somewhere not listed (Facebook, Angi, the BBB).
export const ENTRY_PLATFORMS = [...PLATFORM_IDS, "other"];
export const platformLabel = (id) => REVIEW_PLATFORMS.find((p) => p.id === id)?.label || (id === "other" ? "Other" : String(id || ""));

const MAX_URL = 500;

// A platform's link: https, a host that is that platform's, nothing else.
// Null for blank (not set), undefined for refused.
export function validPlatformUrl(id, raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const p = REVIEW_PLATFORMS.find((x) => x.id === id);
  if (!p || s.length > MAX_URL) return undefined;
  let u;
  try { u = new globalThis.URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return undefined; }
  if (u.protocol !== "https:" || u.username || u.password) return undefined;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!p.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return undefined;
  return u.toString();
}

// The whole set of links, checked one by one. Only the keys sent are changed.
export function validReviewLinks(o) {
  if (!o || typeof o !== "object") return { ok: false, error: "bad_links" };
  const links = {};
  for (const [k, v] of Object.entries(o)) {
    if (!PLATFORM_IDS.includes(k)) return { ok: false, error: "bad_platform", platform: k };
    const u = validPlatformUrl(k, v);
    if (u === undefined) return { ok: false, error: "bad_review_url", platform: k };
    links[k] = u;
  }
  return { ok: true, links };
}

// What an invitation offers: every platform that invites and has a link, in
// the list's order, then the account's older single review link if it is not
// already one of them. Never Yelp.
export function invitePlatforms(links = {}, legacyUrl = null) {
  const out = REVIEW_PLATFORMS.filter((p) => p.invite && links[p.id]).map((p) => ({ id: p.id, label: p.label, url: links[p.id] }));
  if (legacyUrl && !out.some((p) => p.url === legacyUrl)) out.push({ id: "other", label: "Leave a review", url: legacyUrl });
  return out;
}

// A path token for the public invitation page: /review/<token>.
export function reviewPathToken(path) {
  const m = /^\/review\/([a-z0-9]{32})\/?$/.exec(String(path || ""));
  return m ? m[1] : null;
}

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`))
  && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;

export const MAX_REVIEW_BODY = 4000;
export const MAX_RESPONSE = 1500;

// A review the account records by hand (until a platform's API can be read).
export function validReviewEntry(b, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const o = b || {};
  const platform = String(o.platform || "");
  if (!ENTRY_PLATFORMS.includes(platform)) return { ok: false, error: "bad_platform" };
  const rating = Number(o.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, error: "bad_rating" };
  const author = String(o.author || "").trim().slice(0, 80);
  const body = String(o.body || "").trim();
  if (body.length > MAX_REVIEW_BODY) return { ok: false, error: "review_too_long" };
  const reviewedOn = String(o.reviewedOn || today);
  if (!isDay(reviewedOn) || reviewedOn > today) return { ok: false, error: "bad_date" };
  let url = null;
  if (o.url) {
    try { const u = new globalThis.URL(String(o.url)); if (u.protocol !== "https:") throw 0; url = u.toString().slice(0, MAX_URL); }
    catch { return { ok: false, error: "bad_review_url" }; }
  }
  return { ok: true, review: { platform, rating, author, body, reviewedOn, url } };
}

const addDaysKey = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// The dashboard's numbers, read off the lists the screen already holds.
// Velocity is reviews in the last 30 days against the 30 before them.
export function reviewMetrics(reviews = [], invites = [], today = new Date().toISOString().slice(0, 10)) {
  const live = reviews.filter((r) => !r.deletedAt);
  const avg = (rs) => (rs.length ? Math.round((rs.reduce((s, r) => s + r.rating, 0) / rs.length) * 10) / 10 : null);
  const from30 = addDaysKey(today, -29), from60 = addDaysKey(today, -59);
  const last30 = live.filter((r) => r.reviewedOn >= from30 && r.reviewedOn <= today).length;
  const prior30 = live.filter((r) => r.reviewedOn >= from60 && r.reviewedOn < from30).length;
  const byPlatform = ENTRY_PLATFORMS.map((id) => {
    const rs = live.filter((r) => r.platform === id);
    return { id, label: platformLabel(id), count: rs.length, avg: avg(rs) };
  }).filter((p) => p.count > 0);
  const stars = [5, 4, 3, 2, 1].map((n) => ({ stars: n, count: live.filter((r) => r.rating === n).length }));
  const sent = invites.filter((i) => i.sentAt).length;
  const opened = invites.filter((i) => i.openedAt).length;
  const clicked = invites.filter((i) => i.clickedAt).length;
  return {
    count: live.length, avg: avg(live), last30, prior30, byPlatform, stars,
    unanswered: live.filter((r) => r.responseStatus !== "posted").length,
    invites: { sent, opened, clicked, clickRate: sent ? Math.round((clicked / sent) * 100) : null },
  };
}

// ---- A reply, drafted -----------------------------------------------------
// The same model as the photo notes, text only. The reply is a DRAFT: a person
// reads it, edits it and posts it on the platform themselves.
export const REPLY_SCHEMA = {
  type: "object", additionalProperties: false, required: ["reply"],
  properties: { reply: { type: "string" } },
};
export const RESPONSE_DRAFTS_PER_HOUR = 60;

export function replySystem({ business = "the business" } = {}) {
  return `You write the public reply ${business} posts under a customer's online review of their home-improvement work.
Rules:
- 40 to 110 words, American English, warm and plain. No emojis, no hashtags.
- Thank them by first name only if one is given. Never use a last name, an address, a job price or any other private detail.
- Mention something specific they said, so the reply is clearly about their review.
- If the review is negative or mixed: apologize for their experience without arguing, without blaming them, and without admitting legal fault; invite them to contact the office directly to make it right. Do not mention refunds or compensation.
- Never offer anything in exchange for a review or for changing one.
- Never say the reply was written automatically.
- Sign off with the business name.`;
}

export function replyContext({ platform = "", rating = 5, author = "", body = "" } = {}) {
  const first = String(author || "").trim().split(/\s+/)[0] || "";
  return `Platform: ${platformLabel(platform)}
Rating: ${rating} out of 5
Reviewer first name: ${first || "(none given)"}
Review text: ${body ? `"""${String(body).slice(0, MAX_REVIEW_BODY)}"""` : "(no text, just a star rating)"}`;
}

export function readReply(parsed) {
  const s = String(parsed?.reply || "").trim();
  return s ? s.slice(0, MAX_RESPONSE) : null;
}

export const REVIEW_TEXT = {
  bad_platform: "Pick where the review was posted.",
  bad_rating: "Pick a rating from 1 to 5 stars.",
  bad_date: "Use a real date, not in the future.",
  review_too_long: "That review is too long to save.",
  bad_review_url: "That link isn't one for that platform. Paste the https link from the platform itself.",
  bad_links: "Those links couldn't be saved.",
  no_platforms: "Add at least one review link (Google, Thumbtack or Birdeye) first.",
  no_email: "They have no email address on file.",
  no_email_consent: "They haven't agreed to be emailed.",
  do_not_contact: "They're marked Do not contact.",
  unsubscribed: "They unsubscribed from your emails.",
  ai_not_configured: "Drafted replies aren't switched on yet.",
  ai_unavailable: "Couldn't draft a reply just now. Try again.",
  rate_limited: "Too many drafts in the last hour. Try again later.",
  migration_needed: "Reviews aren't set up on this database yet.",
};
export const reviewErrText = (e) => {
  const code = e?.body?.error || e?.error || e?.message;
  if (code === "migration_needed") return `Reviews aren't set up on this database yet. Run migration ${e?.body?.migration || "118_reviews"}.`;
  return REVIEW_TEXT[code] || "That didn't go through. Try again.";
};
