// 116. A PRIVATE CALENDAR FEED, FOR APPLE CALENDAR.
//
// What is pinned:
//   - the feed is the same events the Google Calendar sync writes, in UTC,
//     with no phone number in it;
//   - the token is the access, so a new address turns the old one off, and an
//     unknown, malformed and turned-off token all answer the same 404;
//   - only the person's own feed is managed by them; a contact center seat
//     (which books for others) and a sales manager can reach their own;
//   - .ics text is escaped and folded the way RFC 5545 says.
//
//   node --no-warnings scripts/ical-test.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";
import { runCheck } from "./lib/check-sql.mjs";
import { icsText, foldLine, icsCalendar, icalPathToken, webcalUrl } from "../shared/ical.js";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };

// --- the format ----------------------------------------------------------
ck("text is escaped", icsText("a;b,c\\d\ne") === "a\\;b\\,c\\\\d\\ne", icsText("a;b,c\\d\ne"));
const long = "DESCRIPTION:" + "x".repeat(200);
const folded = foldLine(long);
ck("a long line is folded at 75 octets", folded.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75) && folded.replace(/\r\n /g, "") === long);
const multi = "SUMMARY:" + "é".repeat(60);
ck("folding never splits a character", foldLine(multi).replace(/\r\n /g, "") === multi);
const cal = icsCalendar({ name: "SubSub Jobs", now: Date.UTC(2026, 11, 2, 12),
  events: [{ uid: "v1", ev: { summary: "SubSub Job: Roof (proposed)", description: "a\nb", start: { dateTime: "2026-12-10T09:00:00", timeZone: "America/Los_Angeles" },
    end: { dateTime: "2026-12-10T10:30:00", timeZone: "America/Los_Angeles" }, transparency: "transparent", location: "1204 N Pine St, Tacoma" } },
  { uid: "v2", ev: { summary: "All day", start: { date: "2026-12-11" }, end: { date: "2026-12-12" } } }] });
ck("a timed event is written in UTC", /DTSTART:20261210T170000Z/.test(cal) && /DTEND:20261210T183000Z/.test(cal), cal);
ck("an all-day event is a date", /DTSTART;VALUE=DATE:20261211/.test(cal) && /DTEND;VALUE=DATE:20261212/.test(cal));
ck("a proposed time is tentative and free", /STATUS:TENTATIVE/.test(cal) && /TRANSP:TRANSPARENT/.test(cal));
ck("lines end CRLF and the calendar is named", /\r\n/.test(cal) && /X-WR-CALNAME:SubSub Jobs/.test(cal) && cal.startsWith("BEGIN:VCALENDAR"));
ck("a token is 32 lowercase letters and digits, .ics optional", icalPathToken("a".repeat(32) + ".ics") === "a".repeat(32) && icalPathToken("abc") === null && icalPathToken("A".repeat(32)) === null);
ck("webcal opens straight in Calendar", webcalUrl("https://api.subsub.work/x.ics") === "webcal://api.subsub.work/x.ics");

// --- the routes ------------------------------------------------------------
const { default: worker } = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");
const pad = (n) => String(n).padStart(2, "0");
const ahead = (d) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
const seed = () => {
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO accounts(id,name,kind,subdomain,plan) VALUES ('acc_gc','Outerhome','general_contractor','outerhome','scale');
    INSERT INTO users(id,name,email,phone) VALUES ('u_rep','Marcus Hill','marcus@o.test','+12535550100'),('u_cc','Cara Call','cara@o.test',NULL),
      ('u_other','Other','other@o.test',NULL);
    INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m_rep','u_rep','acc_gc','sales'),('m_cc','u_cc','acc_gc','callcenter'),('m_o','u_other','acc_gc','admin');
    INSERT INTO sales_appointments (id, account_id, status, direction, services, details, home, first_name, last_name, phone, email,
      street, city, state, zip, second, date, time, minutes, rep_user_id, created_by)
      VALUES ('ap1','acc_gc','scheduled','inbound','["roofing"]','{}','{}','Dana','Ruiz','2535550142','dana@home.test',
      '1204 N Pine St','Tacoma','WA','98406','{}','${ahead(5)}','10:00',90,'u_rep','u_cc');
  `);
  return { db, env: { DB: makeD1(db) } };
};
const call = (env, path, { method = "GET", body, who = "u_rep" } = {}) => worker.fetch(
  new Request(`https://api.subsub.work${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json", "X-User-Id": who, "X-Account-Id": "acc_gc" } }), env);
const pub = (env, path) => worker.fetch(new Request(`https://api.subsub.work${path}`), env);
const json = async (r) => [r.status, await r.json().catch(() => ({}))];
{
  const { db, env } = seed();
  let [s, b] = await json(await call(env, "/api/ical"));
  ck("no feed until one is asked for", s === 200 && b.feeds.sales === null && b.feeds.jobs === null, JSON.stringify(b));
  [s, b] = await json(await call(env, "/api/ical", { method: "POST", body: { kind: "sales", timeZone: "America/Los_Angeles" } }));
  ck("a sales manager turns on their sales feed", s === 201 && /^https:\/\/api\.subsub\.work\/api\/public\/ical\/[a-z0-9]{32}\.ics$/.test(b.feed?.url || "") && b.feed.webcal.startsWith("webcal://"), `${s} ${JSON.stringify(b)}`);
  const url1 = b.feed.url;
  [s, b] = await json(await call(env, "/api/ical", { method: "POST", body: { kind: "sales" } }));
  ck("asking again gives the same address", s === 200 && b.feed.url === url1);
  let r = await pub(env, url1.replace("https://api.subsub.work", ""));
  const ics = await r.text();
  ck("the feed is a calendar", r.status === 200 && /text\/calendar/.test(r.headers.get("content-type") || "") && /BEGIN:VCALENDAR/.test(ics), `${r.status} ${ics.slice(0, 80)}`);
  ck("carrying their estimate, in UTC", /UID:sales-ap1@subsub.work/.test(ics) && new RegExp(`DTSTART:${ahead(5).replace(/-/g, "")}T1[78]0000Z`).test(ics), ics);
  ck("named SubSub Sales", /X-WR-CALNAME:SubSub Sales/.test(ics));
  ck("and no phone number or email", !/2535550142|dana@home\.test/.test(ics));
  ck("reading it is recorded", !!db.prepare("SELECT last_read_at FROM ical_feeds WHERE revoked_at IS NULL").get()?.last_read_at);
  [s, b] = await json(await call(env, "/api/ical", { method: "POST", body: { kind: "sales", reset: true } }));
  ck("a new address replaces the old one", s === 200 && b.replaced === true && b.feed.url !== url1);
  r = await pub(env, url1.replace("https://api.subsub.work", ""));
  ck("and the old one stops working", r.status === 404);
  r = await pub(env, b.feed.url.replace("https://api.subsub.work", ""));
  ck("the new one works", r.status === 200);
  const url2 = b.feed.url;
  ck("an unknown token and a malformed one answer the same", (await pub(env, `/api/public/ical/${"z".repeat(32)}.ics`)).status === 404
    && (await pub(env, "/api/public/ical/nope")).status === 404);
  [s, b] = await json(await call(env, "/api/ical", { method: "POST", body: { kind: "jobs", timeZone: "Not/AZone" } }));
  ck("a jobs feed with nothing on it is still a calendar", s === 201);
  r = await pub(env, b.feed.url.replace("https://api.subsub.work", ""));
  const jics = await r.text();
  ck("named SubSub Jobs, with no events", r.status === 200 && /X-WR-CALNAME:SubSub Jobs/.test(jics) && !/BEGIN:VEVENT/.test(jics), jics);
  [s, b] = await json(await call(env, "/api/ical", { who: "u_other" }));
  ck("somebody else sees none of them", s === 200 && b.feeds.sales === null && b.feeds.jobs === null);
  [s, b] = await json(await call(env, "/api/ical", { method: "POST", body: { kind: "bogus" } }));
  ck("an unknown kind is refused", s === 400 && b.error === "bad_kind");
  [s] = await json(await call(env, "/api/ical", { who: "u_cc" }));
  ck("a contact center seat has no feed, as it has no Google Calendar: it books for others and attends none", s === 403, String(s));
  [s] = await json(await call(env, "/api/ical/sales", { method: "DELETE" }));
  ck("turning it off", s === 200 && (await pub(env, url2.replace("https://api.subsub.work", ""))).status === 404);
  ck("CHECK.sql reads 116 as run", String(runCheck(db).m116_ical_feeds) === "7", String(runCheck(db).m116_ical_feeds));
  db.exec("DROP TABLE ical_feeds");
  [s, b] = await json(await call(env, "/api/ical"));
  ck("without 116 the routes name the file", s === 503 && b.migration === "116_ical_feeds", `${s} ${JSON.stringify(b)}`);
  ck("and the feed reads as not found, never a 500", (await pub(env, url2.replace("https://api.subsub.work", ""))).status === 404);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
