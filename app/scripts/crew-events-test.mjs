// 119. Internal events: a hiring account invites companies on its own roster,
// each is emailed, sees it and answers it, and it is on their calendar feed
// beside their jobs until they turn it down or it is canceled.
//
//   node --no-warnings scripts/crew-events-test.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";
import { validEvent, eventWhenText } from "../shared/crewevents.js";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };
const { default: worker } = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");

// The rules.
ck("an end before the start is refused", validEvent({ kind: "training", date: "2026-12-20", start: "10:00", end: "09:00", companyIds: ["c"] }).error === "end_before_start");
ck("a made-up day is refused", validEvent({ kind: "training", date: "2026-02-31", companyIds: ["c"] }).error === "bad_date");
ck("a kind nobody offered is refused", validEvent({ kind: "rave", date: "2026-12-20", companyIds: ["c"] }).error === "bad_kind");
ck("nobody invited is refused", validEvent({ kind: "training", date: "2026-12-20" }).error === "nobody_invited");
ck("a blank name takes the kind's", validEvent({ kind: "holiday_party", date: "2026-12-20", companyIds: ["c"] }).event?.title === "Holiday party");
ck("the when line", eventWhenText({ date: "Fri", start: "18:00", end: "21:30" }) === "Fri, 6 PM–9:30 PM" && eventWhenText({ date: "Fri" }) === "Fri, all day");

const sent = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  if (url.includes("mail.test")) { sent.push(JSON.parse(String(init.body || "{}"))); return new Response(JSON.stringify({ id: "em" }), { headers: { "Content-Type": "application/json" } }); }
  return new Response("{}", { headers: { "Content-Type": "application/json" } });
};
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const db = freshDb({ base: SCHEMA, migrations: [] });
db.exec(`
  INSERT INTO companies(id,company,contact,email) VALUES ('cmp_a','Alder Roofing','Ann','ann@alder.test'),
    ('cmp_b','Birch Siding','Bo',NULL), ('cmp_typed','Typed Gutters','Ty','ty@typed.test'), ('cmp_off','Gone Paint','Gil','g@gone.test'),
    ('cmp_x','Elsewhere Co','Xi','xi@else.test'), ('cmp_own_acc_b','Birch Siding LLC','Bo','bo@birch.test');
  INSERT INTO accounts(id,name,kind,subdomain,plan,company_id) VALUES ('acc_gc','Outerhome','general_contractor','outerhome','scale',NULL),
    ('acc_b','Birch Siding','subcontractor','birch','basic','cmp_b'), ('acc_x','Other GC','general_contractor','otherg','scale',NULL);
  INSERT INTO users(id,name,email) VALUES ('u_admin','Richard Braun','rb@outerhome.test'),('u_ann','Ann Lee','ann@alder.test'),
    ('u_bo','Bo Park','bo@birch.test'),('u_x','Xan','x@x.test');
  INSERT INTO memberships(id,user_id,account_id,role,company_id) VALUES ('m1','u_admin','acc_gc','admin',NULL),
    ('m2','u_ann','acc_gc','contractor','cmp_a'),('m3','u_bo','acc_b','admin',NULL),('m4','u_x','acc_x','admin',NULL);
  INSERT INTO engagements(id,account_id,company_id,status) VALUES ('e1','acc_gc','cmp_a','active'),('e2','acc_gc','cmp_b','active'),
    ('e3','acc_gc','cmp_typed','invited'),('e4','acc_gc','cmp_off','ended'),('e5','acc_x','cmp_x','active');
  INSERT INTO ical_feeds(token,user_id,kind,time_zone,created_at) VALUES ('annjobsfeed000000000000000000000','u_ann','jobs','America/Los_Angeles','2026-01-01'),
    ('bojobsfeed0000000000000000000000','u_bo','jobs','America/Los_Angeles','2026-01-01'),
    ('rbjobsfeed0000000000000000000000','u_admin','jobs','America/Los_Angeles','2026-01-01');
`);
const env = { DB: makeD1(db), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <hello@subsub.work>", RESEND_API_BASE: "https://mail.test" };
const call = (path, { method = "GET", body, who = "u_admin", acct = "acc_gc" } = {}) => worker.fetch(new Request(`https://api.subsub.work${path}`, {
  method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  headers: { "Content-Type": "application/json", ...(who ? { "X-User-Id": who, "X-Account-Id": acct } : {}), "CF-Connecting-IP": "9.9.9.9" },
}), env);
const j = async (r) => [r.status, await r.json().catch(() => ({}))];
const feed = async (tok) => (await (await call(`/api/public/ical/${tok}.ics`, { who: null })).text());

const D = day(10);
let [s, b] = await j(await call("/api/crew-events", { method: "POST", body: { kind: "holiday_party", title: "Holiday party", date: D,
  start: "18:00", end: "21:00", location: "Outerhome shop", companyIds: ["cmp_a", "cmp_x"] } }));
ck("a company not on this roster is refused, by id", s === 400 && b.error === "not_on_roster" && b.companyIds.join() === "cmp_x", JSON.stringify(b));
[s, b] = await j(await call("/api/crew-events", { method: "POST", body: { kind: "holiday_party", date: D, companyIds: ["cmp_off"] } }));
ck("and one taken off the roster", s === 400 && b.error === "not_on_roster", JSON.stringify(b));
[s] = await j(await call("/api/crew-events", { method: "POST", who: "u_ann", body: { kind: "training", date: D, companyIds: ["cmp_a"] } }));
ck("a contractor seat cannot create one", s === 403, `${s}`);

sent.length = 0;
[s, b] = await j(await call("/api/crew-events", { method: "POST", body: { kind: "holiday_party", title: "Holiday party", date: D,
  start: "18:00", end: "21:00", location: "Outerhome shop", notes: "Bring your crew.", companyIds: ["cmp_a", "cmp_b", "cmp_typed"] } }));
const ev = b.event;
ck("the event is made with three invites, none answered", s === 201 && ev.invites.length === 3 && ev.invites.every((i) => i.response === "pending"), JSON.stringify(b).slice(0, 300));
const to = sent.map((m) => [].concat(m.to)[0]).sort();
ck("each invited company is emailed: a seat here, their own account's admin, and the address on a typed-in record",
  to.join() === "ann@alder.test,bo@birch.test,ty@typed.test", JSON.stringify(to));
ck("the email says who, what, when and where", /Outerhome invited you: Holiday party/.test(sent[0]?.subject || "")
  && /Outerhome shop/.test(sent[0]?.text || "") && /Bring your crew/.test(sent[0]?.text || ""), sent[0]?.subject);

[s, b] = await j(await call("/api/my-events", { who: "u_ann" }));
ck("a contractor seat sees it", s === 200 && b.events.length === 1 && b.events[0].host === "Outerhome" && b.events[0].response === "pending", JSON.stringify(b).slice(0, 200));
[s, b] = await j(await call("/api/my-events", { who: "u_bo", acct: "acc_b" }));
ck("a subcontractor account sees it from home", s === 200 && b.events.length === 1 && b.events[0].title === "Holiday party", JSON.stringify(b).slice(0, 200));
[s, b] = await j(await call("/api/my-events", { who: "u_x", acct: "acc_x" }));
ck("an account it was not sent to sees nothing", s === 200 && b.events.length === 0, JSON.stringify(b));

let ics = await feed("annjobsfeed000000000000000000000");
ck("it is on the invitee's calendar feed, marked invited", /SubSub Event: Holiday party \(invited\)/.test(ics) && /LOCATION:Outerhome shop/.test(ics), ics.slice(0, 400));
ck("and on the host's, marked hosting", /SubSub Event: Holiday party \(hosting\)/.test(await feed("rbjobsfeed0000000000000000000000")));

[s] = await j(await call(`/api/my-events/${ev.id}/respond`, { method: "POST", who: "u_ann", body: { response: "maybe" } }));
ck("an answer that is not going or can't make it is refused", s === 400, `${s}`);
[s, b] = await j(await call(`/api/my-events/${ev.id}/respond`, { method: "POST", who: "u_ann", body: { response: "going" } }));
ck("Ann says going", s === 200 && b.response === "going", JSON.stringify(b));
ics = await feed("annjobsfeed000000000000000000000");
ck("and it is on her calendar as a plain event", /SubSub Event: Holiday party\r?\n/.test(ics) && !/\(invited\)/.test(ics), ics.match(/SUMMARY:.*/)?.[0]);
[s, b] = await j(await call(`/api/my-events/${ev.id}/respond`, { method: "POST", who: "u_bo", acct: "acc_b", body: { response: "declined" } }));
ck("Birch can't make it, answered from their own account", s === 200, JSON.stringify(b));
ck("and it comes off their calendar", !/Holiday party/.test(await feed("bojobsfeed0000000000000000000000")));
[s, b] = await j(await call(`/api/my-events/${ev.id}/respond`, { method: "POST", who: "u_x", acct: "acc_x", body: { response: "going" } }));
ck("somebody not invited cannot answer it", s === 404, `${s}`);
[s, b] = await j(await call("/api/crew-events"));
const got = b.events?.find((e) => e.id === ev.id);
ck("the host sees each answer", got?.invites.find((i) => i.companyId === "cmp_a")?.response === "going"
  && got?.invites.find((i) => i.companyId === "cmp_b")?.response === "declined", JSON.stringify(got?.invites));

sent.length = 0;
[s, b] = await j(await call(`/api/crew-events/${ev.id}`, { method: "PATCH", body: { start: "17:00", companyIds: ["cmp_a", "cmp_b"] } }));
ck("moving it and dropping a company saves", s === 200 && b.event.start === "17:00" && b.event.invites.length === 2, JSON.stringify(b).slice(0, 200));
const subj = sent.map((m) => `${[].concat(m.to)[0]}|${m.subject}`).sort();
ck("those still invited who did not say no are told it changed, the dropped one that they need not go",
  subj.some((x) => /^ann@alder.test\|Updated: Holiday party/.test(x)) && !subj.some((x) => /^bo@birch/.test(x)) && subj.some((x) => /^ty@typed.test\|No longer needed/.test(x)), JSON.stringify(subj));
ck("Ann's answer survives the edit", b.event.invites.find((i) => i.companyId === "cmp_a")?.response === "going");

sent.length = 0;
[s, b] = await j(await call(`/api/crew-events/${ev.id}/cancel`, { method: "POST", body: {} }));
ck("canceling keeps the event, marked canceled", s === 200 && !!b.event.canceledAt, JSON.stringify(b).slice(0, 200));
ck("and tells those who had not said no", sent.length === 1 && /^Canceled: Holiday party/.test(sent[0].subject) && [].concat(sent[0].to)[0] === "ann@alder.test", JSON.stringify(sent.map((m) => m.subject)));
ck("it comes off the calendar", !/Holiday party/.test(await feed("annjobsfeed000000000000000000000")));
[s] = await j(await call(`/api/my-events/${ev.id}/respond`, { method: "POST", who: "u_ann", body: { response: "declined" } }));
ck("a canceled event cannot be answered", s === 409, `${s}`);
sent.length = 0;
await call(`/api/crew-events/${ev.id}/cancel`, { method: "POST", body: {} });
ck("canceling twice emails nobody twice", sent.length === 0);
[s] = await j(await call(`/api/crew-events/${ev.id}`, { method: "PATCH", who: "u_x", acct: "acc_x", body: { title: "x" } }));
ck("another account cannot touch it", s === 404, `${s}`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
