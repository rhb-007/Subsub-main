// 119. INTERNAL EVENTS, DRAWN. The hosting side: the Events tab on the
// roster page, a new event with a time, a place and the companies picked, and
// the answers back on its row. The invited side: the event on their dashboard
// with Going and Can't make it, and a mark on their calendar month.
//
//   node --no-warnings scripts/crew-events-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-crewevents-test");
const WEB = 5964, API = 8968;
const t = tally();
const day = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const GC = { id: "acc_gc", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor", plan: "scale",
  billing: "monthly", useDefaultMark: true, theme: null, trades: ["roofing"], logoKey: null, subscriptionStatus: "active",
  hostnameStatus: "active", user: { id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin" } };
const SUB = { id: "acc_sub", name: "Pacific Roofing", subdomain: "pacific", kind: "subcontractor", plan: "basic",
  billing: "monthly", useDefaultMark: true, theme: null, trades: ["roofing"], logoKey: null, subscriptionStatus: null,
  user: { id: "u_p", name: "Pat Lane", email: "pat@pacific.test", role: "admin" } };
const sub = (id, company) => ({ id, engagementId: `en_${id}`, accountId: "acc_gc", company, contact: "Ann", phone: "2065550100",
  email: `${id}@x.test`, city: "Seattle", state: "WA", zip: "98122", license: "", licenseCheck: null, crews: [],
  coverage: { mode: "cities", cities: ["Seattle"] }, available: true, unavailableDays: [], insurance: 1, bond: 1, contract: 1, w9: 1,
  docFiles: {}, notify: { email: true }, docReview: {}, categories: ["roofing"], caps: [], rating: 0, ratedJobs: 0,
  accepted: 0, declined: 0, notes: "", status: "active", propertyIds: [], hasPortal: true, answersForItself: true,
  autoSchedule: false, engagedAs: "subcontractor", docs: {} });
const SUBS = [sub("cmp_a", "Alder Roofing"), sub("cmp_b", "Birch Siding"), sub("cmp_c", "Cedar Gutters")];
const D = day(9);
let EVENTS = [];
const posts = { create: [], respond: [] };
let MY = [{ id: "ev1", accountId: "acc_gc", kind: "holiday_party", kindLabel: "Holiday party", title: "Holiday party", location: "Outerhome shop",
  date: D, start: "18:00", end: "21:00", notes: "Bring your crew.", canceledAt: null, invites: [], host: "Outerhome", response: "pending", companyId: "cmp_sub" }];
let ACC = GC;

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/") || path === "/api/account") return [200, ACC];
  if (path === "/api/subs") return [200, ACC === GC ? SUBS : []];
  if (path === "/api/crew-events" && method === "GET") return [200, { events: EVENTS }];
  if (path === "/api/crew-events" && method === "POST") {
    posts.create.push(body);
    const ev = { id: "evN", accountId: "acc_gc", kind: body.kind, kindLabel: "Training", title: body.title || "Training", location: body.location,
      date: body.date, start: body.start || null, end: body.end || null, notes: body.notes || null, canceledAt: null,
      invites: body.companyIds.map((c) => ({ companyId: c, company: SUBS.find((s) => s.id === c)?.company, response: c === "cmp_a" ? "going" : "pending" })) };
    EVENTS = [ev]; return [201, { event: ev, emailed: 2 }];
  }
  if (path === "/api/my-events") return [200, { events: ACC === SUB ? MY : [] }];
  if (path === "/api/my-events/ev1/respond") { posts.respond.push(body); MY = MY.map((e) => ({ ...e, response: body.response })); return [200, { ok: true, response: body.response }]; }
  if (path === "/api/my-company") return [200, { companyId: "cmp_sub", company: "Pacific Roofing", crews: [{ id: "c1", name: "Crew 1", available: true, unavailableDays: [], members: [] }],
    coverage: { mode: "cities", cities: ["Tacoma"], radii: [] }, docs: {}, findable: true, openToHire: true }];
  if (path === "/api/account-users") return [200, [{ id: ACC.user.id, name: ACC.user.name, email: ACC.user.email, phone: null, role: "admin",
    subId: null, propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false }]];
  if (path === "/api/my-work") return [200, { work: [] }];
  if (path === "/api/google-calendar") return [200, { configured: false }];
  if (path.startsWith("/api/")) return [200, []];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();
const click = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (el) el.click(); return !!el; }, sel);
const setVal = (page, sel, v) => page.evaluate((s, val) => {
  const el = document.querySelector(s); if (!el) return false;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, val);
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); return true;
}, sel, v);
const navTo = (page, re) => page.evaluate((src) => { const r = new RegExp(src);
  const b = [...document.querySelectorAll("nav button, .ss-nav button, header button")].find((x) => r.test((x.innerText || "").trim()));
  if (b) b.click(); return !!b; }, re.source);

try {
  console.log("\n-- the hosting side --");
  ACC = GC;
  const host = await visitApp(browser, { host: "outerhome", webPort: WEB, seat: { userId: "u_admin", accountId: "acc_gc", role: "admin" } });
  let page = host.page;
  await wait(1500);
  t.ck("the roster page opens", await navTo(page, /^Subcontractors/));
  await wait(500);
  t.ck("it has an Events tab", await click(page, "[data-net-events]"));
  await wait(400);
  t.ck("the Events tab offers New event", !!(await page.$("[data-new-event]")));
  await click(page, "[data-new-event]"); await wait(400);
  t.ck("New event opens the form", !!(await page.$("[data-event-form]")));
  t.ck("Invite waits until a date and a company are given", await page.evaluate(() => document.querySelector("[data-event-save]")?.disabled === true));
  await setVal(page, "[data-event-kind]", "training");
  await setVal(page, "[data-event-title]", "Fall protection training");
  await setVal(page, "[data-event-date]", D);
  await setVal(page, "[data-event-start]", "08:00");
  const end = await page.evaluate(() => document.querySelector("[data-event-end]")?.value);
  t.ck("setting the start fills an end two hours on", end === "10:00", end);
  await setVal(page, "[data-event-location]", "Outerhome yard, 1204 N Pine St");
  await click(page, "[data-event-all]"); await wait(200);
  await click(page, "[data-event-pick=cmp_c]"); await wait(200);
  const btn = await page.evaluate(() => document.querySelector("[data-event-save]")?.innerText || "");
  t.ck("Pick everybody, then taking one off, invites two", /Invite 2 companies/i.test(btn), btn);
  await click(page, "[data-event-save]"); await wait(700);
  const p = posts.create.at(-1);
  t.ck("what is sent is the event as typed", p?.kind === "training" && p.date === D && p.start === "08:00" && p.end === "10:00"
    && p.location === "Outerhome yard, 1204 N Pine St" && p.companyIds.sort().join() === "cmp_a,cmp_b", JSON.stringify(p));
  const row = await page.evaluate(() => document.querySelector("[data-crew-event]")?.innerText.replace(/\s+/g, " ") || "");
  t.ck("the event is listed with who is going", /Fall protection training/.test(row) && /1 going/.test(row) && /Alder Roofing/.test(row), row);
  t.ck("and it says who was invited", /Invited 2 companies/.test(await page.evaluate(() => document.body.innerText)));
  t.ck("nothing crashed on the hosting side", host.crashes.length === 0, host.crashes.join(" | "));
  await host.ctx.close();

  console.log("\n-- the invited side --");
  ACC = SUB;
  const inv = await visitApp(browser, { host: "pacific", webPort: WEB, seat: { userId: "u_p", accountId: "acc_sub", role: "admin" } });
  page = inv.page;
  await wait(1800);
  const card = await page.evaluate(() => document.querySelector("[data-my-events]")?.innerText.replace(/\s+/g, " ") || "");
  t.ck("the dashboard lists the invitation", /Holiday party/.test(card) && /From Outerhome/.test(card) && /Outerhome shop/.test(card), card);
  await click(page, "[data-my-event=ev1] [data-event-going]"); await wait(500);
  t.ck("Going answers it", posts.respond.at(-1)?.response === "going", JSON.stringify(posts.respond));
  t.ck("and the row then says Going", /Going/.test(await page.evaluate(() => document.querySelector("[data-my-event=ev1] [data-event-answer]")?.innerText || "")));
  // The roster page's crews half carries the month with the event on it.
  await navTo(page, /^Subcontractors/); await wait(500);
  await page.evaluate(() => [...document.querySelectorAll(".net-view button")].find((b) => /My crews/.test(b.innerText))?.click());
  await wait(600);
  for (let n = 0; n < 3 && !(await page.$(`.crew-cal [data-day="${D}"]`)); n++) {
    await page.evaluate(() => document.querySelector('.crew-cal .jcal-nav[aria-label="Next month"]')?.click()); await wait(300);
  }
  t.ck("the event is marked on that day of their month", !!(await page.$(`.crew-cal [data-day="${D}"] .jc-evt`)));
  await click(page, `.crew-cal [data-day="${D}"]`); await wait(300);
  const dayTxt = await page.evaluate((d) => document.querySelector(`.crew-cal [data-cal-event=ev1]`)?.innerText.replace(/\s+/g, " ") || "", D);
  t.ck("and the day says what and when", /Holiday party/.test(dayTxt) && /6 PM/.test(dayTxt) && /Going/.test(dayTxt), dayTxt);
  t.ck("nothing crashed on the invited side", inv.crashes.length === 0, inv.crashes.join(" | "));
  await inv.ctx.close();
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
