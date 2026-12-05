// 118. Reviews: the platform links, a neutral invitation that never offers
// Yelp, click counting through our own redirect only, the reviews an account
// records, and a drafted reply that never overwrites one already posted.
//
//   node --no-warnings scripts/reviews-test.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";
import { validPlatformUrl, invitePlatforms, reviewMetrics, validReviewEntry, reviewPathToken } from "../shared/reviews.js";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };
const { default: worker, crmAftercareSweep } = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");

// The rules.
ck("a Google link is taken", validPlatformUrl("google", "https://g.page/r/abc/review") === "https://g.page/r/abc/review");
ck("a look-alike host is refused", validPlatformUrl("google", "https://google.com.evil.test/x") === undefined);
ck("plain http is refused", validPlatformUrl("yelp", "http://www.yelp.com/biz/x") === undefined);
ck("blank means not set", validPlatformUrl("thumbtack", "  ") === null);
const offered = invitePlatforms({ google: "https://g.page/x", yelp: "https://www.yelp.com/biz/x", birdeye: "https://reviews.birdeye.com/x" });
ck("Yelp is never in an invitation", offered.map((p) => p.id).join() === "google,birdeye", JSON.stringify(offered));
ck("an older single link is offered when it is not already one", invitePlatforms({}, "https://example.test/r").map((p) => p.id).join() === "other");
ck("a review in the future is refused", validReviewEntry({ platform: "google", rating: 5, reviewedOn: "2999-01-01" }, { today: "2026-12-05" }).error === "bad_date");
ck("a 6-star rating is refused", validReviewEntry({ platform: "google", rating: 6 }).error === "bad_rating");
ck("the page path is read", reviewPathToken("/review/abcdefghijklmnopqrstuvwxyz012345") === "abcdefghijklmnopqrstuvwxyz012345" && reviewPathToken("/review/x") === null);
const m = reviewMetrics([
  { rating: 5, platform: "google", reviewedOn: "2026-12-01", responseStatus: "posted" },
  { rating: 3, platform: "google", reviewedOn: "2026-11-20", responseStatus: "none" },
  { rating: 4, platform: "thumbtack", reviewedOn: "2026-10-20", responseStatus: "draft" },
], [{ sentAt: "x", clickedAt: "y" }, { sentAt: "x" }], "2026-12-05");
ck("the average, the velocity and what is unanswered", m.avg === 4 && m.last30 === 2 && m.prior30 === 1 && m.unanswered === 2 && m.invites.clickRate === 50, JSON.stringify(m));

const sent = [], asked = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url.includes("mail.test")) { sent.push(JSON.parse(String(init.body || "{}"))); return new Response(JSON.stringify({ id: "em" }), { headers: { "Content-Type": "application/json" } }); }
  if (url.includes("claude.test")) { asked.push(JSON.parse(String(init.body || "{}")));
    return new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ reply: "Thank you, Dana, for the kind words about the new roof. Outerhome" }) }] }), { headers: { "Content-Type": "application/json" } }); }
  return new Response("{}", { headers: { "Content-Type": "application/json" } });
};
const db = freshDb({ base: SCHEMA, migrations: [] });
const now = new Date().toISOString();
db.exec(`
  INSERT INTO accounts(id,name,kind,subdomain,plan) VALUES ('acc_gc','Outerhome','general_contractor','outerhome','scale'),
    ('acc_b','Basic Roofing','general_contractor','basicr','basic'), ('acc_x','Other Co','general_contractor','otherco','scale');
  INSERT INTO users(id,name,email) VALUES ('u_admin','Richard','rb@outerhome.test'),('u_cc','Cara','cara@outerhome.test'),('u_b','Bea','b@b.test'),('u_x','Xan','x@x.test');
  INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m1','u_admin','acc_gc','admin'),('m2','u_cc','acc_gc','callcenter'),('m3','u_b','acc_b','admin'),('m4','u_x','acc_x','admin');
  INSERT INTO sales_leads(id,account_id,first_name,last_name,phone,email,stage,source,created_at,updated_at)
    VALUES ('ld1','acc_gc','Dana','Ruiz','2535550142','dana@home.test','customer','Google','${now}','${now}'),
           ('ld2','acc_gc','Lee','Noyes','2535550143','lee@home.test','customer','Google','${now}','${now}');
  INSERT INTO sales_lead_consents(lead_id,account_id,email,phone,text,captured_at) VALUES ('ld1','acc_gc',1,1,0,'${now}'),('ld2','acc_gc',0,1,0,'${now}');
`);
const env = { DB: makeD1(db), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <hello@subsub.work>", RESEND_API_BASE: "https://mail.test",
  ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_API_BASE: "https://claude.test/v1" };
const call = (path, { method = "GET", body, who = "u_admin", acct = "acc_gc", redirect } = {}) => worker.fetch(new Request(`https://api.subsub.work${path}`, {
  method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}), redirect,
  headers: { "Content-Type": "application/json", ...(who ? { "X-User-Id": who, "X-Account-Id": acct } : {}), "CF-Connecting-IP": "9.9.9.9" },
}), env);
const j = async (r) => [r.status, await r.json().catch(() => ({}))];

let [s, b] = await j(await call("/api/reviews", { who: "u_b", acct: "acc_b" }));
ck("Basic is refused reviews (it is the CRM)", s === 403 && b.error === "scale_required", `${s}`);
[s] = await j(await call("/api/reviews", { who: "u_cc" }));
ck("a contact center seat is refused", s === 403, `${s}`);
[s, b] = await j(await call("/api/sales-leads/ld1/review-invite", { method: "POST", body: {} }));
ck("asking with no review site is refused by name", s === 409 && b.error === "no_platforms", JSON.stringify(b));
[s, b] = await j(await call("/api/review-links", { method: "PUT", body: { links: { google: "https://evil.test/x" } } }));
ck("a link that is not Google's is refused", s === 400 && b.platform === "google", JSON.stringify(b));
[s, b] = await j(await call("/api/review-links", { method: "PUT", body: { links: { google: "https://g.page/r/outer/review", yelp: "https://www.yelp.com/biz/outerhome" } } }));
ck("the links are saved", s === 200 && b.links.google && b.links.yelp, JSON.stringify(b));
[s, b] = await j(await call("/api/review-links", { method: "PUT", body: { links: { thumbtack: "https://www.thumbtack.com/wa/tacoma/roofing/outerhome" } } }));
ck("only the links sent change", s === 200 && b.links.google && b.links.thumbtack, JSON.stringify(b));

[s, b] = await j(await call("/api/sales-leads/ld2/review-invite", { method: "POST", body: {} }));
ck("no yes to email, no emailed invitation", s === 409 && b.error === "no_email_consent", JSON.stringify(b));
[s, b] = await j(await call("/api/sales-leads/ld2/review-invite", { method: "POST", body: { channel: "link" } }));
ck("but a link the office sends itself is made", s === 201 && /\/review\/[a-z0-9]{32}$/.test(b.link) && b.emailed === false, JSON.stringify(b));
const before = sent.length;
[s, b] = await j(await call("/api/sales-leads/ld1/review-invite", { method: "POST", body: {} }));
ck("an emailed invitation goes", s === 201 && b.emailed === true && sent.length === before + 1, JSON.stringify(b));
const mail = sent.at(-1);
const token = b.link.split("/").pop();
ck("the email carries the invitation link, not a site's", (mail?.text || "").includes(`/review/${token}`) && !/g\.page/.test(mail?.text || ""), mail?.text);
[s] = await j(await call("/api/sales-leads/ld1/review-invite", { method: "POST", body: {}, acct: "acc_x", who: "u_x" }));
ck("another account cannot ask about this lead", s === 404, `${s}`);

[s, b] = await j(await call(`/api/public/review/${token}`, { who: null }));
ck("the page offers Google and Thumbtack and not Yelp", s === 200 && b.platforms.map((p) => p.id).join() === "google,thumbtack" && b.firstName === "Dana", JSON.stringify(b));
ck("opening it is counted", !!db.prepare(`SELECT opened_at FROM review_invites WHERE token = ?`).get(token)?.opened_at);
let r = await call(`/api/public/review/${token}/go/google`, { who: null, redirect: "manual" });
ck("a press goes to the account's own Google link", r.status === 302 && r.headers.get("location") === "https://g.page/r/outer/review", `${r.status} ${r.headers.get("location")}`);
ck("and is counted", JSON.parse(db.prepare(`SELECT clicks FROM review_invites WHERE token = ?`).get(token).clicks).google, "");
r = await call(`/api/public/review/${token}/go/yelp`, { who: null, redirect: "manual" });
ck("Yelp cannot be pressed through an invitation", r.status === 404, `${r.status}`);
r = await call(`/api/public/review/${"a".repeat(32)}`, { who: null });
ck("an unknown token is not found", r.status === 404);

[s, b] = await j(await call("/api/reviews", { method: "POST", body: { platform: "google", rating: 2, author: "Dana Ruiz", body: "Crew left nails in the driveway.", reviewedOn: "2026-11-30" } }));
ck("a review is recorded", s === 201 && b.review.rating === 2 && b.review.responseStatus === "none", JSON.stringify(b));
const rid = b.review.id;
[s, b] = await j(await call(`/api/reviews/${rid}/draft-reply`, { method: "POST" }));
ck("a reply is drafted and stored as a draft", s === 200 && /Thank you/.test(b.reply) && b.stored, JSON.stringify(b));
const q = asked.at(-1);
ck("the draft is asked with the first name only", /Reviewer first name: Dana/.test(JSON.stringify(q)) && !/Ruiz/.test(JSON.stringify(q)), "");
[s, b] = await j(await call(`/api/reviews/${rid}`, { method: "PATCH", body: { response: "Thank you, Dana. Call us and we will make it right.", responseStatus: "posted" } }));
ck("marked posted", s === 200 && b.review.responseStatus === "posted" && b.review.respondedAt, JSON.stringify(b));
[s, b] = await j(await call(`/api/reviews/${rid}/draft-reply`, { method: "POST" }));
ck("drafting again never overwrites a posted reply", s === 200 && b.stored === false
  && db.prepare(`SELECT response FROM review_entries WHERE id = ?`).get(rid).response.startsWith("Thank you, Dana. Call us"), JSON.stringify(b));
[s, b] = await j(await call("/api/reviews"));
ck("the dashboard reads it all", s === 200 && b.reviews.length === 1 && b.invites.length === 2 && b.aiDrafts === true && b.platforms.length === 4, `${s}`);
[s] = await j(await call(`/api/reviews/${rid}`, { method: "DELETE", acct: "acc_x", who: "u_x" }));
ck("another account cannot remove it", s === 404);
[s] = await j(await call(`/api/reviews/${rid}`, { method: "DELETE" }));
ck("removed from the dashboard", s === 200 && db.prepare(`SELECT deleted_at FROM review_entries WHERE id = ?`).get(rid).deleted_at);

// The aftercare sweep sends an invitation, not the raw link.
db.exec(`
  INSERT INTO jobs(id,account_id,title,status,trades,created_at,updated_at,completed_at) VALUES ('j1','acc_gc','Roof','completed','["roofing"]','${now}','${now}','2026-11-01T00:00:00Z');
  INSERT INTO sales_appointments(id,account_id,status,direction,services,first_name,last_name,phone,email,street,city,state,zip,date,time,job_id)
    VALUES ('ap1','acc_gc','sold','inbound','["roofing"]','Dana','Ruiz','2535550142','dana@home.test','1 Main St','Tacoma','WA','98402','2026-10-01','09:00','j1');
  INSERT INTO sales_consents(appointment_id,account_id,email,phone,text,script_version,captured_at) VALUES ('ap1','acc_gc',1,1,0,'v1','${now}');
  INSERT INTO sales_lead_links(lead_id,appointment_id,account_id) VALUES ('ld1','ap1','acc_gc');
`);
const n0 = sent.length;
try {
  const out = await crmAftercareSweep(env, Date.parse("2026-12-05T12:00:00Z"));
  const inv = db.prepare(`SELECT * FROM review_invites WHERE source = 'aftercare'`).get();
  ck("the sweep sends an invitation", out.reviews === 1 && inv && inv.sent_at && sent.length === n0 + 1 && (sent.at(-1).text || "").includes(`/review/${inv.token}`), JSON.stringify(out));
} catch (e) { ck("the sweep sends an invitation", false, e.message); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
