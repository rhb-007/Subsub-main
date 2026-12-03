// The staff console's dashboard and its two lists, in a real browser.
//
// Asked for as: move Right now to the top and give it a free-to-paid box and
// an account-types box; bring trades and locations up and make them smaller;
// make every sub page thin rows that open into a window; and put filters on
// Accounts and Companies. Everything below is MEASURED rather than read off
// the source, because source order is not screen order and a static check
// that a block moved passes whether or not it lands anywhere near the top.
//
//   node scripts/console-lists-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, tally, wait, touchingSections } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-console-lists-test");
const WEB = 5371, API = 9071;
const t = tally();

console.log("\n-- building the console --");
buildApp({ outDir: OUT, apiPort: API, platform: true });

let FINANCE = true;
const STAFF = () => ({ userId: "u_staff", name: "Staff Person", email: "staff@subsub.test",
  role: "superadmin", finance: FINANCE, impersonate: true });
const TODAY = new Date().toISOString().slice(0, 10);

const acct = (id, name, kind, plan, extra = {}) => ({ id, name, subdomain: id, kind, plan,
  billing: "monthly", comped: false, compNote: null, trades: [], hostnameStatus: "active",
  subscriptionStatus: plan === "scale" ? "active" : null, createdAt: "2026-01-04", status: "active",
  lastActive: "2026-10-05", ...extra });

const BOOT = {
  accounts: [
    acct("acc_sub", "Pacific Apartment Maintenance", "subcontractor", "basic",
      { trades: ["roofing", "gutters", "painting", "plumbing"] }),
    // Outerhome's own company row is cmp_own_acc_gc (031). The company
    // window lists the account's own team from this link.
    acct("acc_gc", "Outerhome", "general_contractor", "scale",
      { trades: ["roofing", "gutters", "painting", "siding", "electrical"], companyId: "cmp_own_acc_gc" }),
    // A comped Scale account: on the plan, paying nothing. Only this row can
    // tell "paying" from "on Scale".
    acct("acc_gc2", "Northline Builders", "general_contractor", "scale", { comped: true, compNote: "Design partner",
      trades: ["roofing", "siding"] }),
    acct("acc_pm", "Sound Property Management", "property_manager", "scale", { trades: ["roofing"], ownerUserId: "u_a3" }),
    acct("acc_port", "Harbor Portfolio", "portfolio_manager", "basic"),
    acct("acc_own", "Ruston Owner LLC", "building_owner", "basic"),
    // Canceled: off every live count, still in the list.
    acct("acc_gone", "Gone Exteriors", "general_contractor", "basic", { status: "canceled" }),
  ],
  // Dated, so the Users line has a shape: six people before this month and
  // one today, seven in all.
  users: [
    { id: "u_a1", createdAt: "2026-01-04", name: "Rae Admin", email: "rae@outerhome.test", phone: null },
    { id: "u_a2", createdAt: "2026-02-10", name: "Juan Soto", email: "juan@pacific.test", phone: null },
    { id: "u_pm", createdAt: "2026-03-01", name: "Priya Manager", email: "priya@harbor.test", phone: null },
    { id: "u_a3", createdAt: "2026-04-02", name: "Sam Sound", email: "sam@sound.test", phone: null },
    { id: "u_a4", createdAt: "2026-05-05", name: "Nell North", email: "nell@northline.test", phone: null },
    { id: "u_a5", createdAt: "2026-06-06", name: "Ruth Owner", email: "ruth@ruston.test", phone: null },
    { id: "u_a6", createdAt: TODAY, name: "Gina Gone", email: "gina@gone.test", phone: null },
  ],
  memberships: [
    { userId: "u_a1", accountId: "acc_gc", role: "admin", companyId: null },
    { userId: "u_a2", accountId: "acc_sub", role: "admin", companyId: null },
    // Harbor's only person is a project manager: an account with no admin.
    { userId: "u_pm", accountId: "acc_port", role: "pm", companyId: null },
    { userId: "u_a3", accountId: "acc_pm", role: "admin", companyId: null },
    { userId: "u_a4", accountId: "acc_gc2", role: "admin", companyId: null },
    { userId: "u_a5", accountId: "acc_own", role: "admin", companyId: null },
    { userId: "u_a6", accountId: "acc_gone", role: "admin", companyId: null },
    // The reported shape: Outerhome accepted Sound's connect request, so its
    // admin also holds a CONTRACTOR seat on Sound for Outerhome's own row.
    // Before, that was the only way in the company window offered.
    { userId: "u_a1", accountId: "acc_pm", role: "contractor", companyId: "cmp_own_acc_gc" },
    // A TENANT ON SOUND, reported as "John Smith is a tenant not a teammate":
    // the Team panel listed every seat that was not a contractor.
    { userId: "u_a5", accountId: "acc_pm", role: "tenant", companyId: null, unit: "53" },
  ],
  companies: [
    { id: "cmp_own_acc_gc", company: "Outerhome", contact: "Rae Admin", accountName: "Outerhome",
      email: "rae@outerhome.test", license: "OUTERH001", city: "Seattle", state: "WA" },
    { id: "cmp_sj", company: "San Juan Exteriors", contact: "Richard Braun", email: "rb@sanjuan.test",
      license: "SJ123", city: "Tacoma", state: "WA",
      licenseCheck: { status: "Suspended" } },
    { id: "cmp_dup1", company: "Ace Gutters", contact: "Danny Ace", email: "danny@ace.test",
      license: "ACE777", city: "Everett", state: "WA" },
    { id: "cmp_dup2", company: "Ace Gutters LLC", contact: "Dan Ace", email: "dan@ace.test",
      license: "ACE777", city: "Olympia", state: "WA" },
    { id: "cmp_far", company: "Skagit Framing", contact: "Jo Skagit", email: "jo@skagit.test",
      license: null, city: "Burlington", state: "WA" },
  ],
  engagements: [
    { id: "en1", accountId: "acc_gc", companyId: "cmp_sj", status: "active", categories: ["roofing"], docReview: {} },
    { id: "en2", accountId: "acc_pm", companyId: "cmp_sj", status: "active", categories: ["roofing"], docReview: {} },
    { id: "en3", accountId: "acc_gc", companyId: "cmp_dup1", status: "active", categories: ["gutters"], docReview: {} },
  ],
  // One cancellation inside this month, so the box can be told from a
  // lifetime count: one account is canceled, and the month counts it too.
  // Two accounts begin paying before this month, so Subscribers and MRR are
  // levels that carry INTO the month; and a second cancellation sits in
  // April, so the MTD count (1) and the Total count (2) can be told apart.
  jobs: [], subEvents: [
    { id: "ev0", accountId: "acc_gc", kind: "created", at: "2026-01-04T09:00:00Z", mrrDelta: 0 },
    { id: "ev2", accountId: "acc_gc", kind: "upgraded", fromPlan: "basic", at: "2026-02-01T09:00:00Z", mrrDelta: 9900 },
    { id: "ev3", accountId: "acc_pm", kind: "upgraded", fromPlan: "basic", at: "2026-03-01T09:00:00Z", mrrDelta: 9900 },
    { id: "ev4", accountId: "acc_old", kind: "canceled", at: "2026-04-10T09:00:00Z", mrrDelta: 0 },
    { id: "ev1", accountId: "acc_gone", kind: "canceled", at: TODAY + "T09:00:00Z", mrrDelta: 0 },
  ], activity: [], smsDaily: [],
};

// Who was asked and has not finished joining. Two invites with no company
// row behind them yet (one of them ours to fix, a send that failed), and one
// company on the roster that nobody can sign in as. They used to be a screen
// of their own; they are rows and a filter on Companies now.
const LATER = new Date(Date.now() + 19 * 86400000).toISOString();
const STUCK = {
  mailConfigured: true,
  rows: [
    { accountId: "acc_gc", account: "Outerhome", company: "Enterprise Roofing", contact: "Rodolfo Mendoza",
      email: "er@roofing.test", phone: null, stage: "invite_open", inviteId: "inv1", companyId: null,
      since: "2026-09-25T10:00:00Z", sentAt: "2026-09-30T10:00:00Z", expiresAt: LATER,
      lastEmail: { status: "sent", at: "2026-09-30T10:00:00Z" } },
    { accountId: "acc_pm", account: "Sound Property Management", company: "Modern Exteriors", contact: "Vlad M",
      email: "vm@modern.test", phone: null, stage: "send_failed", inviteId: "inv2", companyId: null,
      since: "2026-09-25T10:00:00Z", sentAt: "2026-09-30T10:00:00Z", expiresAt: LATER,
      lastEmail: { status: "failed", error: "bounced", at: "2026-09-30T10:00:00Z" } },
    { accountId: "acc_gc", account: "Outerhome", company: "Skagit Framing", contact: "Jo Skagit",
      email: "jo@skagit.test", phone: null, stage: "no_login", inviteId: null, companyId: "cmp_far",
      since: "2026-09-22T10:00:00Z", lastEmail: null },
  ],
  summary: { total: 3, ours: 1, accounts: 2, byStage: { invite_open: 1, send_failed: 1, no_login: 1 } },
};

const web = serveApp({ dir: OUT, port: WEB });
const impersonated = [];
let HOLD = null;
// Every resend and cancel the console posts, so a button is proved by what it sends.
const INVITE_CALLS = [];
const CREATED = [];
const ROSTER = [];
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/platform/impersonate/") && method === "POST") {
    impersonated.push({ path, body });
    if (HOLD) return [200, { token: "imp_t", accountId: "acc_gc", actAsUserId: "u_a1", actAsRole: "admin" }];
    return [403, { error: "stub" }];
  }
  // Held open, so the test can read what the screen draws while the account
  // being signed in to is still loading.
  if (path === "/api/account" && HOLD) return HOLD.promise;
  if (path === "/api/platform/accounts" && method === "POST") {
    CREATED.push(body);
    return [201, { id: "acc_new", ownerInvite: { invited: true, to: body.ownerEmail, emailed: true, texted: false },
      userInvites: (body.users || []).filter((u) => u.email).map((u) => ({ name: u.name, email: u.email,
        role: u.role, invite: { invited: true, to: u.email, emailed: true } })) }];
  }
  const ro = path.match(/^\/api\/platform\/accounts\/([^/]+)\/roster$/);
  if (ro && method === "POST") { ROSTER.push({ acct: ro[1], body }); return [200, { ok: true, seated: 1, reactivated: false }]; }
  if (path === "/api/platform/me") return [200, STAFF()];
  if (path === "/api/platform/bootstrap") return [200, BOOT];
  if (path === "/api/platform/companies") return [200, []];
  if (path === "/api/platform/stuck-subs") return [200, STUCK];
  const im = path.match(/^\/api\/platform\/invites\/([^/]+)\/(resend|cancel)$/);
  if (im && method === "POST") {
    INVITE_CALLS.push(`${im[2]}:${im[1]}`);
    return im[2] === "resend" ? [200, { ok: true, went: "vm@modern.test", extended: false }] : [200, { ok: true }];
  }
  if (path.startsWith("/api/platform/activity/")) return [200, []];
  if (path.startsWith("/api/platform/accounts/") && path.endsWith("/fee-terms"))
    return [200, { terms: { bps: 50, capCents: 50000, freeCents: 5_000_000 },
      defaults: { bps: 50, capCents: 50000, freeCents: 5_000_000 }, custom: false, note: null, processedCents: 0 }];
  if (path === "/api/notify/log") return [200, []];
  return undefined;
} });

const browser = await launch();
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 1280, height: 1600 });
const crashes = [];
page.on("pageerror", (e) => crashes.push(e.message));

const nav = (label) => page.evaluate((l) => [...document.querySelectorAll(".pf-nav button")]
  .find((b) => b.innerText.trim() === l)?.click(), label);
const setFilter = (id, value) => page.evaluate((id, value) => {
  const sel = document.querySelector(`.fbar [data-filter="${id}"] select`);
  if (!sel) return false;
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
  set.call(sel, value);
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}, id, value);
const search = (q) => page.evaluate((q) => {
  const inp = document.querySelector(".fbar .fbar-q input");
  if (!inp) return false;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  set.call(inp, q);
  inp.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}, q);
const rowNames = () => page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row .pf-row-name b")]
  .map((b) => b.innerText.trim()));

try {
  await page.goto(`http://127.0.0.1:${WEB}/`, { waitUntil: "domcontentloaded" });
  await wait(2600);
  const gotIn = await page.evaluate(() => !!document.querySelector(".pf-main") && /Dashboard/.test(document.body.innerText));
  t.ck("the console loaded past its sign-in", gotIn,
    await page.evaluate(() => document.body.innerText.slice(0, 160).replace(/\s+/g, " ")));
  if (!gotIn) throw new Error("console never opened");
  // SHOTS=<dir> photographs the console for a design review; it changes nothing the suite checks.
  if (process.env.SHOTS) {
    await page.setViewport({ width: 1280, height: 1000 });
    await wait(400);
    await page.screenshot({ path: `${process.env.SHOTS}/7-console-dashboard.png`, fullPage: true });
    await page.evaluate(() => [...document.querySelectorAll(".pf-nav button")].find((b) => /Accounts/.test(b.innerText))?.click());
    await wait(800);
    await page.screenshot({ path: `${process.env.SHOTS}/8-console-accounts.png` });
    await page.evaluate(() => [...document.querySelectorAll(".pf-nav button")].find((b) => /Dashboard/.test(b.innerText))?.click());
    await page.setViewport({ width: 1280, height: 1600 });
    await wait(800);
  }
  t.ck("the browser tab names the console screen", (await page.title()) === "Dashboard · Admin console · SubSub", await page.title());

  console.log("\n-- the dashboard is MTD, Total and Range, opening on MTD --");
  const tabState = () => page.evaluate(() => ({
    tabs: [...document.querySelectorAll(".pf-dash-tabs [role=tab]")].map((b) => ({
      id: b.dataset.tab, label: b.innerText.trim(), on: b.getAttribute("aria-selected") === "true" })),
    periods: [...document.querySelectorAll(".pf-section[data-period]")].map((sec) => sec.dataset.period),
    range: !!document.querySelector('.pf-section[data-period="range"] .pf-section-hd .pf-range-btn'),
    sections: [...document.querySelectorAll(".pf-section")].map((sec) =>
      sec.querySelector(".pf-section-hd h3")?.innerText.trim().toLowerCase()),
    // What sits inside the open window, read from the window itself: a block
    // drawn beside the tab rather than in it is the old Right now again.
    standing: (() => {
      const sec = document.querySelector(".pf-section[data-period]");
      if (!sec) return null;
      return [".pf-dash-kinds", ".pf-dash-conv", ".pf-dash-churn", ".pf-dash-companies", ".pf-dash-revenue",
        ".pf-dash-health", ".pf-split-compact", ".pf-attention"].filter((q) => sec.querySelector(q));
    })(),
    cards: [...document.querySelectorAll(".pf-dash-card h3")].map((h) => h.innerText.trim()),
    churn: document.querySelector(".pf-dash-churn")?.innerText.replace(/\s+/g, " "),
    conv: document.querySelector(".pf-dash-conv")?.innerText.replace(/\s+/g, " "),
    chart: (() => {
      const sec = document.querySelector(".pf-section[data-period]");
      const ch = sec?.querySelector(".pf-chart");
      if (!ch) return null;
      return {
        metrics: [...ch.querySelectorAll(".pf-chart-metrics [role=tab]")].map((b) => ({
          id: b.dataset.metric, label: b.querySelector("span")?.innerText.trim(),
          v: b.querySelector("b")?.innerText.trim(), proj: b.querySelector("small")?.innerText.trim() || null,
          on: b.getAttribute("aria-selected") === "true" })),
        line: !!ch.querySelector("svg path"),
        kpis: [...sec.querySelectorAll(".pf-kpis-period .kpi .kpi-l")].map((k) => k.innerText.trim()),
        kv: Object.fromEntries([...sec.querySelectorAll(".pf-kpis-period .kpi")].map((k) =>
          [k.querySelector(".kpi-l")?.innerText.trim(), k.querySelector(".kpi-v")?.innerText.trim()])),
      };
    })(),
  }));
  const EVERY = [".pf-dash-kinds", ".pf-dash-conv", ".pf-dash-churn", ".pf-dash-companies", ".pf-dash-revenue",
    ".pf-dash-health", ".pf-split-compact", ".pf-attention"];
  const CARDS = ["Account types", "Free → paid", "Cancellations", "Companies", "Revenue", "Health"];
  const metricMap = (c) => Object.fromEntries((c?.metrics || []).map((x) => [x.id, x]));
  const num = (v) => Number(String(v || "").replace(/[^0-9.]/g, ""));
  let ts = await tabState();
  t.ck("there are three tabs, in order: MTD, Total, Range",
    JSON.stringify(ts.tabs.map((x) => x.label)) === JSON.stringify(["MTD", "Total", "Range"]), JSON.stringify(ts.tabs));
  t.ck("MTD is the one open", ts.tabs.find((x) => x.on)?.id === "mtd", JSON.stringify(ts.tabs));
  // Stacked, every window was on the page at once; the property is that only
  // the chosen one is -- and there is no Right now section under it any more.
  t.ck("only the MTD window is on the page", JSON.stringify(ts.periods) === JSON.stringify(["mtd"]), JSON.stringify(ts.periods));
  t.ck("and no Right now section anywhere",
    JSON.stringify(ts.sections) === JSON.stringify(["month to date"]), JSON.stringify(ts.sections));
  t.ck("the standing blocks are INSIDE the MTD window", JSON.stringify(ts.standing) === JSON.stringify(EVERY),
    JSON.stringify(ts.standing));
  t.ck("with Free → paid, Cancellations and Revenue among them, and no separate Accounts card",
    JSON.stringify(ts.cards) === JSON.stringify(CARDS), JSON.stringify(ts.cards));

  console.log("\n-- every tab has the same chart: Users, Subscribers, MRR, ARR, Cancellations --");
  const FIVE = JSON.stringify(["Users", "Subscribers", "MRR", "ARR", "Cancellations"]);
  t.ck("MTD's chart offers the five metrics, in the order asked for",
    JSON.stringify((ts.chart?.metrics || []).map((x) => x.label)) === FIVE, JSON.stringify(ts.chart?.metrics));
  t.ck("and draws a line", ts.chart?.line === true, JSON.stringify(ts.chart));
  let mm = metricMap(ts.chart);
  // Levels carry into the month; a count starts in it.
  t.ck("Users is everybody to date -- 7", mm.users?.v === "7", mm.users?.v);
  t.ck("Subscribers carry in from before the month -- 2", mm.paid?.v === "2", mm.paid?.v);
  t.ck("ARR is MRR × 12", num(mm.arr?.v) === num(mm.mrr?.v) * 12 && num(mm.mrr?.v) > 0,
    `${mm.mrr?.v} / ${mm.arr?.v}`);
  const lastOfMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  if (TODAY === lastOfMonth) console.log("  (today is the month's last day: there is nothing left to project)");
  else t.ck("and ARR carries its projection to the month's end", /projected/.test(mm.arr?.proj || ""), JSON.stringify(mm.arr));
  t.ck("Cancellations count only this month's -- 1", mm.canceled?.v === "1", mm.canceled?.v);
  const mtdKpis = ts.chart?.kpis || [];
  t.ck("and the period tiles are under it", mtdKpis.length >= 5, JSON.stringify(mtdKpis));
  t.ck("MTD's Churned tile counts this month's loss -- 1", ts.chart?.kv?.Churned === "1", JSON.stringify(ts.chart?.kv));

  // The chart keeps the metric across tabs: comparing one line over two
  // windows is the reason to switch.
  await page.evaluate(() => document.querySelector('.pf-chart-metrics [data-metric="canceled"]')?.click());
  await wait(200);
  await page.evaluate(() => document.querySelector('.pf-dash-tabs [data-tab="total"]')?.click());
  await wait(300);
  ts = await tabState();
  t.ck("Total shows the all-time window and nothing else", JSON.stringify(ts.periods) === JSON.stringify(["total"]),
    JSON.stringify(ts.periods));
  t.ck("with the same chart", JSON.stringify((ts.chart?.metrics || []).map((x) => x.label)) === FIVE,
    JSON.stringify(ts.chart?.metrics));
  t.ck("and the same tiles as MTD", JSON.stringify(ts.chart?.kpis) === JSON.stringify(mtdKpis),
    `${JSON.stringify(ts.chart?.kpis)} vs ${JSON.stringify(mtdKpis)}`);
  mm = metricMap(ts.chart);
  // The tiles are measured over all time, not a copy of the month's: April's
  // cancellation is on Total and nowhere on MTD.
  t.ck("Total's Churned tile counts both -- 2", ts.chart?.kv?.Churned === "2", JSON.stringify(ts.chart?.kv));
  t.ck("and its Free → paid counts both conversions -- 2", ts.chart?.kv?.["Free → paid"] === "2", JSON.stringify(ts.chart?.kv));
  t.ck("Cancellations over all time -- 2", mm.canceled?.v === "2", mm.canceled?.v);
  t.ck("Users and Subscribers end where MTD's do", mm.users?.v === "7" && mm.paid?.v === "2",
    `${mm.users?.v} / ${mm.paid?.v}`);
  t.ck("the metric pressed on MTD is still the one drawn", mm.canceled?.on === true, JSON.stringify(ts.chart?.metrics));
  t.ck("Total carries the same standing blocks inside it", JSON.stringify(ts.standing) === JSON.stringify(EVERY),
    JSON.stringify(ts.standing));
  t.ck("and no Right now section", JSON.stringify(ts.sections) === JSON.stringify(["total"]), JSON.stringify(ts.sections));
  // The cards' second line follows the tab: April's cancellation and both
  // conversions are on Total and not on MTD.
  t.ck("Total's Cancellations card counts both, all time", /\b2 canceled · \d+ downgraded all time\b/.test(ts.churn || ""), ts.churn);
  t.ck("and its Free → paid card both conversions, all time", /\b2 all time\b/.test(ts.conv || ""), ts.conv);

  await page.evaluate(() => document.querySelector('.pf-dash-tabs [data-tab="range"]')?.click());
  await wait(300);
  ts = await tabState();
  t.ck("Range shows the range and nothing else", JSON.stringify(ts.periods) === JSON.stringify(["range"]),
    JSON.stringify(ts.periods));
  t.ck("with its picker", ts.range === true);
  t.ck("Range carries the same standing blocks inside it", JSON.stringify(ts.standing) === JSON.stringify(EVERY),
    JSON.stringify(ts.standing));
  t.ck("and the same chart", JSON.stringify((ts.chart?.metrics || []).map((x) => x.label)) === FIVE,
    JSON.stringify(ts.chart?.metrics));
  await page.evaluate(() => document.querySelector('.pf-chart-metrics [data-metric="users"]')?.click());
  await page.evaluate(() => document.querySelector('.pf-dash-tabs [data-tab="mtd"]')?.click());
  await wait(300);

  const cards = await page.evaluate(() => [...document.querySelectorAll(".pf-dash-card")]
    .map((c) => ({ h: c.querySelector("h3")?.innerText.trim(), text: c.innerText.replace(/\s+/g, " ") })));
  const conv = cards.find((c) => /free\s*→\s*paid/i.test(c.h || ""));
  t.ck("there is a Free → paid box on MTD", !!conv, cards.map((c) => c.h).join(" | "));
  // Six live accounts; Outerhome and Sound bill, Northline is comped. A box
  // counting the plan would say 3.
  t.ck("it counts accounts that PAY, not accounts on Scale -- 2 of 6",
    /\b2\s*of 6 live paying/.test(conv?.text || ""), conv?.text);
  const rev = cards.find((c) => /^revenue/i.test(c.h || ""));
  t.ck("the Revenue card names the same number of paying accounts",
    /\b2 paying accounts\b/.test(rev?.text || ""), rev?.text);
  const churn = cards.find((c) => /cancellations/i.test(c.h || ""));
  t.ck("the Cancellations box counts the canceled account", /\b1 canceled account\b/.test(churn?.text || ""), churn?.text);
  t.ck("and what left this month", /\b1 canceled · 0 downgraded this month\b/.test(churn?.text || ""), churn?.text);
  await page.evaluate(() => document.querySelector(".pf-dash-churn")?.click());
  await wait(500);
  t.ck("pressing it lists the canceled accounts",
    JSON.stringify(await rowNames()) === JSON.stringify(["Gone Exteriors"]), JSON.stringify(await rowNames()));
  await nav("Dashboard"); await wait(400);
  for (const tab of await page.evaluate(() => [...document.querySelectorAll(".pf-tabs button, .pf-dash-tabs button")].map((b) => b.innerText.trim()))) {
    await page.evaluate((x) => [...document.querySelectorAll(".pf-tabs button, .pf-dash-tabs button")].find((b) => b.innerText.trim() === x)?.click(), tab);
    await wait(300);
    const dTouch = await touchingSections(page, ".pf-main");
    t.ck(`no two sections touch on the dashboard's ${tab} tab`, dTouch.length === 0, JSON.stringify(dTouch));
  }

  // The live total and the plan split were the whole of the Accounts card,
  // so they ride on Account types now rather than disappearing with it.
  const kindTotal = await page.evaluate(() => document.querySelector(".pf-kind-total")?.innerText.replace(/\s+/g, " ").trim());
  t.ck("Account types says how many are live and on which plan -- 6 · 3 · 3",
    kindTotal === "6 live · 3 on Scale · 3 on Basic", kindTotal);

  const kinds = await page.evaluate(() => {
    const c = document.querySelector(".pf-dash-kinds");
    return c ? [...c.querySelectorAll(".pf-kind-list button")].map((b) => ({
      kind: b.dataset.kind, label: b.querySelector("span")?.innerText.trim(), n: b.querySelector("b")?.innerText.trim() })) : null;
  });
  t.ck("there is an Account types box", !!kinds, JSON.stringify(kinds));
  t.ck("naming the five kinds in the order asked for",
    JSON.stringify((kinds || []).map((k) => k.label)) === JSON.stringify(
      ["Subcontractor", "General contractor", "Property manager", "Portfolio manager", "Building owner"]),
    JSON.stringify((kinds || []).map((k) => k.label)));
  // Two general contractors are live and one is canceled: 3 would be counting
  // the canceled one.
  t.ck("with live counts per kind -- 1, 2, 1, 1, 1",
    JSON.stringify((kinds || []).map((k) => k.n)) === JSON.stringify(["1", "2", "1", "1", "1"]),
    JSON.stringify((kinds || []).map((k) => k.n)));

  if (process.env.SHOT) { await page.setViewport({ width: 820, height: 1180 }); await wait(300); await page.screenshot({ path: process.env.SHOT + "/console-dash.png" }); await page.setViewport({ width: 1280, height: 1600 }); await wait(300); }
  console.log("\n-- trades and locations are up top, and small --");
  const ranks = await page.evaluate(() => {
    const split = document.querySelector(".pf-split-compact");
    const tm = [...document.querySelectorAll(".pf-section")].find((s) => /this month/i.test(s.innerText.split("\n")[0]));
    return split ? {
      top: Math.round(split.getBoundingClientRect().top),
      thisMonthTop: tm ? Math.round(tm.getBoundingClientRect().top) : null,
      lists: [...split.querySelectorAll(".pf-rank")].map((ol) => ol.querySelectorAll("li").length),
      height: Math.round(split.getBoundingClientRect().height),
      more: !!document.querySelector(".pf-rank-more"),
    } : null;
  });
  t.ck("they are under the tab, inside it", !!ranks, JSON.stringify(ranks));
  t.ck("each starts at three rows", JSON.stringify(ranks?.lists) === "[3,3]", JSON.stringify(ranks?.lists));
  t.ck("and the pair is short", (ranks?.height || 999) < 190, `${ranks?.height}px`);
  t.ck("with a way to see more", ranks?.more === true);
  await page.evaluate(() => document.querySelector(".pf-rank-more")?.click());
  await wait(300);
  const opened = await page.evaluate(() => [...document.querySelectorAll(".pf-split-compact .pf-rank")]
    .map((ol) => ol.querySelectorAll("li").length));
  t.ck("which opens them to more", opened.every((n) => n > 3), JSON.stringify(opened));

  console.log("\n-- a kind on the dashboard is the way into that list --");
  await page.evaluate(() => document.querySelector('.pf-kind-list button[data-kind="portfolio_manager"]')?.click());
  await wait(500);
  t.ck("pressing Portfolio manager lists only Harbor Portfolio",
    JSON.stringify(await rowNames()) === JSON.stringify(["Harbor Portfolio"]), JSON.stringify(await rowNames()));
  t.ck("and the filter says so", await page.evaluate(() =>
    document.querySelector('.fbar [data-filter="kind"] select')?.value === "portfolio_manager"
    && /1 of 7/.test(document.querySelector(".fbar-n")?.innerText || "")));

  console.log("\n-- Accounts: one line each --");
  await page.evaluate(() => document.querySelector(".fbar-clear")?.click());
  await wait(300);
  const acRows = await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .map((r) => ({ h: Math.round(r.getBoundingClientRect().height), w: Math.round(r.getBoundingClientRect().width) })));
  t.ck("every account is a row", acRows.length === 7, `${acRows.length}`);
  t.ck("a thin one", acRows.length > 0 && acRows.every((r) => r.h <= 72), JSON.stringify(acRows.map((r) => r.h)));
  t.ck("running the width of the page", acRows.length > 0 && acRows.every((r) => r.w > 900), JSON.stringify(acRows.map((r) => r.w)));
  t.ck("and the old card grid is gone", await page.evaluate(() => !document.querySelector(".pf-account-grid")));

  await setFilter("plan", "basic"); await wait(300);
  t.ck("the plan filter narrows to Basic",
    JSON.stringify((await rowNames()).sort()) === JSON.stringify(["Gone Exteriors", "Harbor Portfolio", "Pacific Apartment Maintenance", "Ruston Owner LLC"]),
    JSON.stringify(await rowNames()));
  await setFilter("plan", ""); await setFilter("flag", "noadmin"); await wait(300);
  t.ck("the No admin flag finds the account with only a project manager",
    JSON.stringify(await rowNames()) === JSON.stringify(["Harbor Portfolio"]), JSON.stringify(await rowNames()));
  await setFilter("flag", ""); await search("juan@pacific"); await wait(300);
  t.ck("search finds an account by a person's email",
    JSON.stringify(await rowNames()) === JSON.stringify(["Pacific Apartment Maintenance"]), JSON.stringify(await rowNames()));
  await search("zzz-nothing"); await wait(300);
  t.ck("a search that matches nothing says so, with the way out",
    await page.evaluate(() => /Nothing matches/.test(document.querySelector(".pf-rows")?.innerText || "")
      && !!document.querySelector(".pf-rows .pf-linkbtn")));
  await page.evaluate(() => document.querySelector(".fbar-clear")?.click());
  await wait(300);

  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + "/console-accounts.png", clip: { x: 0, y: 0, width: 1280, height: 800 } });
  console.log("\n-- New account: the owner is welcomed and the team can be added --");
  {
    const typeIn = (sel, v) => page.evaluate((sel, v) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
      el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      return true;
    }, sel, v);
    await page.evaluate(() => [...document.querySelectorAll(".pf-head button")].find((b) => /New account/.test(b.innerText))?.click());
    await wait(300);
    t.ck("the form opens", await page.evaluate(() => !!document.querySelector(".pf-newform")));
    t.ck("it says the owner is emailed a welcome, not to send a reset link",
      await page.evaluate(() => /emails them a welcome to SubSub/.test(document.querySelector(".pf-newform")?.innerText || "")
        && !/send a reset link/.test(document.querySelector(".pf-newform")?.innerText || "")));
    await typeIn('.pf-newform input[placeholder="Cascade Exteriors"]', "Rudd Development");
    await typeIn('.pf-newform input[placeholder="cascadeexteriors"]', "rudddev");
    await typeIn('.pf-newform input[placeholder="Dana Reyes"]', "Marc Rudd");
    await typeIn('.pf-newform input[placeholder="dana@example.com"]', "marc@rudd.test");
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => document.querySelector(".pf-adduser")?.click());
      await wait(150);
    }
    t.ck("Add a person adds a row each press", await page.evaluate(() => document.querySelectorAll(".pf-newuser").length) === 2);
    await typeIn('.pf-newuser[data-row="0"] input[placeholder="Sam Ortiz"]', "Sam Ortiz");
    await typeIn('.pf-newuser[data-row="0"] input[placeholder="sam@example.com"]', "sam@rudd.test");
    await typeIn('.pf-newuser[data-row="1"] input[placeholder="Sam Ortiz"]', "Jo Lee");
    await typeIn('.pf-newuser[data-row="1"] input[placeholder="sam@example.com"]', "jo@rudd.test");
    await typeIn('.pf-newuser[data-row="1"] select', "admin");
    await wait(150);
    await page.evaluate(() => [...document.querySelectorAll(".pf-newform .form-actions button")].find((b) => /Create account/.test(b.innerText))?.click());
    await wait(1200);
    const sent = CREATED[0] || {};
    t.ck("the create posts the team with their roles",
      JSON.stringify((sent.users || []).map((u) => `${u.name}:${u.email}:${u.role}`)) ===
        JSON.stringify(["Sam Ortiz:sam@rudd.test:pm", "Jo Lee:jo@rudd.test:admin"]), JSON.stringify(sent.users));
    const done = await page.evaluate(() => document.querySelector(".pf-created")?.innerText || "");
    t.ck("and says who was emailed", /welcome email sent to marc@rudd.test/.test(done)
      && /invite sent to sam@rudd.test/.test(done) && /invite sent to jo@rudd.test/.test(done), done.replace(/\s+/g, " "));
    await page.evaluate(() => [...document.querySelectorAll(".pf-created button")].find((b) => /Done/.test(b.innerText))?.click());
    await wait(200);
  }

  console.log("\n-- a row opens the account in a window, over the list --");
  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .find((r) => /Outerhome/.test(r.innerText))?.click());
  await wait(900);
  t.ck("an open account names itself in the tab too", /^Accounts · Outerhome[^·]* · Admin console · SubSub$/.test(await page.title()), await page.title());
  const win = await page.evaluate(() => {
    const m = document.querySelector(".modal.modal-acct");
    return m ? { h2: m.querySelector("h2")?.innerText.trim(), list: !!document.querySelector(".pf-rows .pf-row"),
      fee: !!m.querySelector(".pf-fee") } : null;
  });
  t.ck("the account opens in a window", !!win, JSON.stringify(win));
  t.ck("for the row that was pressed", win?.h2 === "Outerhome", win?.h2);
  t.ck("with the list still behind it", win?.list === true);
  t.ck("and the whole account inside it", win?.fee === true);

  // EVERY FIELD IN THE CONSOLE IS THE NORMAL SIZE. Reported with the Plan
  // panel's selects and the Team panel's role select circled: "make all forms
  // on the entire admin console and user admin normal size". Read off every
  // select and text input in the window, at two widths.
  for (const [w, minFont] of [[1180, 15], [390, 16]]) {
    await page.setViewport({ width: w, height: 900 });
    await wait(250);
    const fields = await page.evaluate(() => [...document.querySelectorAll(
      ".modal-acct select, .modal-acct input:not([type=checkbox]):not([type=radio]):not([type=file])")]
      .filter((el) => el.offsetParent)
      .map((el) => { const cs = getComputedStyle(el); return { tag: el.tagName, h: Math.round(el.getBoundingClientRect().height),
        f: parseFloat(cs.fontSize), up: cs.textTransform, role: el.classList.contains("role-sel") }; }));
    t.ck(`the account window has fields to measure at ${w}px`, fields.length >= 4 && fields.some((x) => x.role), JSON.stringify(fields.length));
    t.ck(`every one is at least 44px tall at ${w}px`, fields.length > 0 && fields.every((x) => x.h >= 44),
      JSON.stringify(fields.filter((x) => x.h < 44)));
    t.ck(`with ${minFont}px text at ${w}px`, fields.length > 0 && fields.every((x) => x.f >= minFont),
      JSON.stringify(fields.filter((x) => x.f < minFont)));
    t.ck(`and the role select is not tiny uppercase at ${w}px`, fields.filter((x) => x.role).every((x) => x.up === "none"));
  }
  await page.setViewport({ width: 1280, height: 1600 });
  await wait(250);

  await page.evaluate(() => [...document.querySelectorAll(".modal-acct button")]
    .find((b) => /Delete account/.test(b.innerText))?.click());
  await wait(500);
  const del = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll(".modal")];
    const conf = boxes.find((m) => /to confirm/i.test(m.innerText));
    if (!conf) return null;
    const r = conf.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 20);
    return { onTop: conf.contains(hit) };
  });
  t.ck("deleting from inside it asks for the typed name", !!del, JSON.stringify(del));
  t.ck("in a box drawn OVER the account window, not under it", del?.onTop === true, JSON.stringify(del));
  await page.evaluate(() => [...document.querySelectorAll(".modal button")].find((b) => /^Cancel$/.test(b.innerText.trim()))?.click());
  await wait(300);
  await page.evaluate(() => document.querySelector(".modal-acct .modal-close")?.click());
  await wait(400);
  t.ck("closing it leaves the list where it was", await page.evaluate(() =>
    !document.querySelector(".modal-acct") && document.querySelectorAll(".pf-rows .pf-row").length === 7));

  console.log("\n-- a tenant is not on the Team --");
  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .find((r) => /Sound Property/.test(r.innerText))?.click());
  await wait(900);
  const panels = await page.evaluate(() => {
    const m = document.querySelector(".modal.modal-acct");
    if (!m) return null;
    const ps = [...m.querySelectorAll(".pf-panel")];
    const names = (p) => p ? [...p.querySelectorAll(".pf-line b")].map((b) => b.innerText.trim()) : null;
    const team = ps.find((p) => p.querySelector("h3")?.innerText.trim() === "Team");
    const guests = ps.find((p) => p.querySelector("h3")?.innerText.trim() === "Tenants and owners");
    return { team: names(team), guests: names(guests),
      guestRole: guests?.querySelector(".role-badge")?.innerText.trim() || null,
      guestUnit: /unit 53/.test(guests?.innerText || ""),
      badge: (() => { const b = team?.querySelector(".owner-badge"), l = b?.closest(".pf-line-main");
        return b ? { w: Math.round(b.getBoundingClientRect().width), line: Math.round(l.getBoundingClientRect().width) } : null; })() };
  });
  t.ck("Sound opened, with a Team panel", !!panels?.team, JSON.stringify(panels));
  t.ck("the Team is the admin alone", JSON.stringify(panels?.team) === '["Sam Sound"]', JSON.stringify(panels?.team));
  t.ck("the Owner badge hugs the word, not the whole line",
    !!panels?.badge && panels.badge.w < 70 && panels.badge.w < panels.badge.line / 2, JSON.stringify(panels?.badge));
  t.ck("the tenant is in Tenants and owners", JSON.stringify(panels?.guests) === '["Ruth Owner"]', JSON.stringify(panels?.guests));
  t.ck("labelled as a tenant, with their unit", /tenant/i.test(panels?.guestRole || "") && panels?.guestUnit,
    JSON.stringify(panels));
  const acTouch = await touchingSections(page, ".modal-acct");
  t.ck("no two sections touch in the account window", acTouch.length === 0, JSON.stringify(acTouch));
  await page.evaluate(() => [...document.querySelectorAll(".modal-acct .pf-guests button")]
    .find((b) => /Reset password/.test(b.innerText))?.click());
  await wait(300);
  t.ck("resetting a tenant's password asks inside their own panel", await page.evaluate(() =>
    !!document.querySelector(".modal-acct .pf-guests .pf-reset")
    && !document.querySelector(".modal-acct .pf-panel:not(.pf-guests) .pf-reset")));
  await page.evaluate(() => document.querySelector(".modal-acct .modal-close")?.click());
  await wait(400);
  const outer = await page.evaluate(() => {
    [...document.querySelectorAll(".pf-rows .pf-row")].find((r) => /Outerhome/.test(r.innerText))?.click();
    return true;
  });
  await wait(800);
  t.ck("an account with no guests draws no guests panel", outer && await page.evaluate(() =>
    !!document.querySelector(".modal-acct") && !document.querySelector(".modal-acct .pf-guests")));
  await page.evaluate(() => document.querySelector(".modal-acct .modal-close")?.click());
  await wait(400);

  console.log("\n-- Companies: rows, a window, and filters --");
  t.ck("there is no Not arrived page any more", await page.evaluate(() =>
    ![...document.querySelectorAll(".pf-nav button")].some((b) => /Not arrived/i.test(b.innerText))));
  await nav("Companies"); await wait(800);
  const coRows = await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row:not(.pf-row-invite)")]
    .map((r) => Math.round(r.getBoundingClientRect().height)));
  t.ck("every company is a row", coRows.length === 5, `${coRows.length}`);
  t.ck("a thin one", coRows.length > 0 && coRows.every((h) => h <= 72), JSON.stringify(coRows));
  t.ck("and the old card grid is gone", await page.evaluate(() => !document.querySelector(".pf-company-grid")));

  await setFilter("type", "account"); await wait(300);
  t.ck("Type: Accounts lists only the account's own company row",
    JSON.stringify(await rowNames()) === JSON.stringify(["Outerhome"]), JSON.stringify(await rowNames()));
  await setFilter("type", "contractor"); await wait(300);
  // Four contractor companies and the two invites, which are contractors too.
  t.ck("and Contractors leaves it out", !(await rowNames()).includes("Outerhome") && (await rowNames()).length === 6,
    JSON.stringify(await rowNames()));
  await setFilter("type", ""); await setFilter("lic", "issue"); await wait(300);
  t.ck("Licences: Failing check finds the suspended one",
    JSON.stringify(await rowNames()) === JSON.stringify(["San Juan Exteriors"]), JSON.stringify(await rowNames()));
  await setFilter("lic", ""); await setFilter("reach", "dup"); await wait(300);
  t.ck("Flags: Possible duplicate finds both records on one licence",
    JSON.stringify((await rowNames()).sort()) === JSON.stringify(["Ace Gutters", "Ace Gutters LLC"]), JSON.stringify(await rowNames()));
  await setFilter("reach", "multi"); await wait(300);
  t.ck("Flags: Serving 2+ accounts finds the one two accounts hire",
    JSON.stringify(await rowNames()) === JSON.stringify(["San Juan Exteriors"]), JSON.stringify(await rowNames()));
  await setFilter("reach", ""); await setFilter("city", "Burlington, WA"); await wait(300);
  t.ck("Cities narrows by where they are",
    JSON.stringify(await rowNames()) === JSON.stringify(["Skagit Framing"]), JSON.stringify(await rowNames()));
  await setFilter("city", ""); await search("ace777"); await wait(300);
  t.ck("search finds a company by its licence number", (await rowNames()).length === 2, JSON.stringify(await rowNames()));
  await page.evaluate(() => document.querySelector(".fbar-clear")?.click());
  await wait(300);

  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .find((r) => /Skagit/.test(r.innerText))?.click());
  await wait(600);
  const cw = await page.evaluate(() => {
    const m = document.querySelector(".modal.modal-co");
    return m ? { h2: m.querySelector("h2")?.innerText.trim(),
      detail: /License/i.test(m.querySelector(".pfc-rows")?.innerText || ""),
      edit: !!m.querySelector(".pfe-open input") } : null;
  });
  t.ck("a company opens in a window", !!cw, JSON.stringify(cw));
  t.ck("for the row that was pressed", cw?.h2 === "Skagit Framing", cw?.h2);
  t.ck("with its detail", cw?.detail === true);
  t.ck("and its edit form, in the same window", cw?.edit === true);
  // EVERY BOX CARRIES ITS LABEL AND IS WIDE ENOUGH TO READ. Reported with the
  // Edit details boxes squeezed to "I", "F" and a cut-off email, with
  // placeholders as the only labels.
  for (const w of [820, 390]) {
    await page.setViewport({ width: w, height: 1400 });
    await wait(300);
    const flds = await page.evaluate(() => [...document.querySelectorAll(".modal-co .pfe-open .pfe-fld")].map((l) => ({
      label: (l.querySelector("span")?.innerText || "").trim(),
      w: Math.round(l.querySelector("input")?.getBoundingClientRect().width || 0),
      fits: (() => { const i = l.querySelector("input"); return !!i && i.scrollWidth <= i.clientWidth + 1; })(),
    })));
    t.ck(`${w}px: eight labeled boxes`, flds.length === 8 && flds.every((f) => f.label), JSON.stringify(flds.map((f) => f.label)));
    t.ck(`${w}px: each at least 150px wide`, flds.length === 8 && flds.every((f) => f.w >= 150), JSON.stringify(flds.map((f) => f.w)));
    t.ck(`${w}px: and the values show whole`, flds.length === 8 && flds.every((f) => f.fits), JSON.stringify(flds));
  }
  await page.setViewport({ width: 1180, height: 1400 });
  await wait(300);
  // Every boxed section in the company window has space under it.
  const coTouch = await touchingSections(page, ".modal-co");
  t.ck("no two sections touch in the company window", coTouch.length === 0, JSON.stringify(coTouch));
  await page.evaluate(() => document.querySelector(".modal-co .modal-close")?.click());
  await wait(300);

  console.log("\n-- an account's own company can be opened as the account's own admin --");
  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .find((r) => /^Outerhome/.test((r.innerText || "").trim()))?.click());
  await wait(600);
  const own = await page.evaluate(() => {
    const m = document.querySelector(".modal.modal-co");
    if (!m) return null;
    return { h2: m.querySelector("h2")?.innerText.trim(),
      seats: [...m.querySelectorAll(".pfc-seats .pfc-seat")].map((x) => ({
        text: x.innerText.replace(/\s+/g, " ").trim(), own: x.classList.contains("pfc-seat-own"),
        btn: !!x.querySelector("button") })) };
  });
  t.ck("the account's own company opens in a window", own?.h2 === "Outerhome", JSON.stringify(own));
  t.ck("its admin is listed first, as the admin of their own account",
    own?.seats?.[0]?.own === true && /Rae Admin/.test(own.seats[0].text)
      && /admin of Outerhome \(their own account\)/.test(own.seats[0].text), JSON.stringify(own?.seats));
  t.ck("with an Open as them of their own", own?.seats?.[0]?.btn === true, JSON.stringify(own?.seats));
  t.ck("and the contractor seat on the client is still listed after it",
    own?.seats?.length === 2 && /contractor on Sound Property Management/.test(own.seats[1].text),
    JSON.stringify(own?.seats));
  impersonated.length = 0;
  await page.evaluate(() => document.querySelector(".modal-co .pfc-seat-own button")?.click());
  await wait(600);
  t.ck("pressing it signs in to THEIR account, as them",
    impersonated.length === 1 && /\/acc_gc$/.test(impersonated[0].path) && impersonated[0].body?.userId === "u_a1",
    JSON.stringify(impersonated));

  // ADD TO A ROSTER. The company that signed up on its own goes onto another
  // account's roster from here: never its own account, never one it is live on.
  const ar = await page.evaluate(() => {
    const f = document.querySelector(".modal-co .pfc-roster-form");
    if (!f) return null;
    return { opts: [...f.querySelectorAll("select option")].map((o) => o.value).filter(Boolean),
      disabled: f.querySelector(".pfc-roster-go")?.disabled };
  });
  t.ck("the company window offers Add to a roster", !!ar, JSON.stringify(ar));
  // acc_pm holds a contractor SEAT for them and no engagement, so it is offered:
  // a seat is not a roster entry. Which roster they are live on is pinned in
  // test:rosteradd.
  t.ck("it does not offer their own account",
    !!ar && !ar.opts.includes("acc_gc") && ar.opts.includes("acc_gc2"), JSON.stringify(ar?.opts));
  t.ck("and it waits for an account and a reason", ar?.disabled === true, JSON.stringify(ar));
  await page.evaluate(() => {
    const f = document.querySelector(".modal-co .pfc-roster-form");
    const sel = f.querySelector("select");
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, "acc_gc2");
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await wait(150);
  await page.evaluate(() => {
    const i = document.querySelector(".modal-co .pfc-roster-form input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "Both asked");
    i.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(150);
  await page.evaluate(() => document.querySelector(".modal-co .pfc-roster-go")?.click());
  await wait(600);
  const done = await page.evaluate(() => document.querySelector(".modal-co .pfc-roster-ok")?.innerText || null);
  t.ck("pressing it posts the company and the reason",
    ROSTER.length === 1 && ROSTER[0].acct === "acc_gc2" && ROSTER[0].body?.companyId === "cmp_own_acc_gc"
      && ROSTER[0].body?.reason === "Both asked", JSON.stringify(ROSTER));
  t.ck("and says it worked", /Added to .*roster/.test(done || ""), String(done));
  await page.evaluate(() => document.querySelector(".modal-co .modal-close")?.click());
  await wait(300);

  console.log("\n-- who has not finished joining is on this list, not a page of its own --");
  const nj = await page.evaluate(() => ({
    invites: [...document.querySelectorAll(".pf-rows .pf-row-invite")].map((r) => ({
      name: r.querySelector(".pf-row-name b")?.innerText.trim(),
      tag: r.querySelector(".pf-join")?.innerText.trim(), ours: r.classList.contains("ours"),
      h: Math.round(r.getBoundingClientRect().height), border: getComputedStyle(r).borderTopStyle,
      bg: getComputedStyle(r).backgroundColor, invite: r.querySelector(".pf-flag.is-invite")?.innerText.trim() })),
    rowBg: (() => { const r = document.querySelector(".pf-rows .pf-row:not(.pf-row-invite)");
      return r ? { bg: getComputedStyle(r).backgroundColor, border: getComputedStyle(r).borderTopStyle } : null; })(),
    skagit: [...document.querySelectorAll(".pf-rows .pf-row")].find((r) => /Skagit/.test(r.innerText))
      ?.querySelector(".pf-join")?.innerText.trim() || null,
    others: [...document.querySelectorAll(".pf-rows .pf-row:not(.pf-row-invite)")]
      .filter((r) => !/Skagit/.test(r.innerText) && r.querySelector(".pf-join")).length,
    kpi: [...document.querySelectorAll(".kpi")].find((k) => /Not joined yet/.test(k.innerText))?.querySelector(".kpi-v")?.innerText.trim(),
    ours: [...document.querySelectorAll(".pf-act")].some((p) => /1 invitation is ours/.test(p.innerText)),
  }));
  t.ck("an invite with no company yet is a row on Companies",
    JSON.stringify(nj.invites.map((x) => x.name).sort()) === JSON.stringify(["Enterprise Roofing", "Modern Exteriors"]),
    JSON.stringify(nj.invites));
  // DRAWN LIKE EVERY OTHER ROW. Dashed on gray read as disabled ("greyed
  // out"), which they are not: they open, and each is a person to chase.
  t.ck("drawn like a company row, not grayed out",
    nj.invites.length === 2 && !!nj.rowBg
      && nj.invites.every((x) => x.border === nj.rowBg.border && x.bg === nj.rowBg.bg),
    JSON.stringify({ invites: nj.invites.map((x) => [x.border, x.bg]), row: nj.rowBg }));
  t.ck("and the invite tag is what tells them apart", nj.invites.every((x) => x.invite === "invite"),
    JSON.stringify(nj.invites.map((x) => x.invite)));
  t.ck("and as thin as one", nj.invites.length === 2 && nj.invites.every((x) => x.h <= 72), JSON.stringify(nj.invites.map((x) => x.h)));
  t.ck("each says it has not joined, and why",
    nj.invites.some((x) => /not joined/i.test(x.tag || "") && /waiting on them/i.test(x.tag || "")), JSON.stringify(nj.invites));
  t.ck("the failed send is tinted as ours", nj.invites.find((x) => x.name === "Modern Exteriors")?.ours === true
    && nj.invites.find((x) => x.name === "Enterprise Roofing")?.ours === false, JSON.stringify(nj.invites));
  t.ck("a company on the roster with no login carries the tag on its own row",
    /not joined/i.test(nj.skagit || "") && /no login/i.test(nj.skagit || ""), nj.skagit);
  t.ck("and a company that has joined carries none", nj.others === 0, `${nj.others}`);
  t.ck("the count is a tile -- 3", nj.kpi === "3", nj.kpi);
  t.ck("and what is ours to fix is said once", nj.ours === true);

  await setFilter("join", "notjoined"); await wait(300);
  t.ck("Sign-up: Invited, not joined yet lists exactly those three",
    JSON.stringify((await rowNames()).sort()) === JSON.stringify(["Enterprise Roofing", "Modern Exteriors", "Skagit Framing"]),
    JSON.stringify(await rowNames()));
  await setFilter("join", "joined"); await wait(300);
  t.ck("and Joined is everybody else",
    JSON.stringify((await rowNames()).sort()) === JSON.stringify(["Ace Gutters", "Ace Gutters LLC", "Outerhome", "San Juan Exteriors"]),
    JSON.stringify(await rowNames()));
  await setFilter("join", "invite_open"); await wait(300);
  t.ck("a single reason narrows to it",
    JSON.stringify(await rowNames()) === JSON.stringify(["Enterprise Roofing"]), JSON.stringify(await rowNames()));
  await setFilter("join", ""); await wait(300);
  await page.evaluate(() => document.querySelector(".pf-join-link")?.click());
  await wait(300);
  t.ck("the line under the tiles opens the filter",
    await page.evaluate(() => document.querySelector('.fbar [data-filter="join"] select')?.value === "notjoined")
      && (await rowNames()).length === 3, JSON.stringify(await rowNames()));
  await page.evaluate(() => document.querySelector(".fbar-clear")?.click());
  await wait(300);

  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row-invite")]
    .find((r) => /Modern/.test(r.innerText))?.click());
  await wait(500);
  const iw = await page.evaluate(() => {
    const m = document.querySelector(".modal.modal-invite");
    return m ? { h2: m.querySelector("h2")?.innerText.trim(), text: m.innerText.replace(/\s+/g, " "),
      edit: !!m.querySelector(".pfe-open input") } : null;
  });
  t.ck("an invite opens in a window", iw?.h2 === "Modern Exteriors", JSON.stringify(iw));
  t.ck("saying what is outstanding and who asked", /email failed/i.test(iw?.text || "")
    && /asked by Sound Property Management/.test(iw?.text || "") && /bounced/.test(iw?.text || ""), iw?.text);
  t.ck("and no company form, because there is no company yet", iw && !iw.edit);
  // RESEND AND CANCEL ARE ON THE INVITE ITSELF, not on another screen.
  const btns = () => page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-acts button")]
    .map((b) => (b.innerText || "").trim()));
  t.ck("the invite window offers Resend invite and Cancel invitation",
    JSON.stringify(await btns()) === JSON.stringify(["Resend invite", "Cancel invitation"]), JSON.stringify(await btns()));
  await page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-acts button")]
    .find((b) => /Resend/.test(b.innerText))?.click());
  await wait(500);
  const sentMsg = await page.evaluate(() => document.querySelector(".modal-invite .stk-done")?.innerText || "");
  t.ck("Resend posts for that invite", INVITE_CALLS.includes("resend:inv2"), JSON.stringify(INVITE_CALLS));
  t.ck("and says where it went", /Sent again to vm@modern\.test/.test(sentMsg), sentMsg);
  await page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-acts button")]
    .find((b) => /Cancel invitation/.test(b.innerText))?.click());
  await wait(300);
  const asking = await page.evaluate(() => document.querySelector(".modal-invite .stk-ask")?.innerText || "");
  t.ck("Cancel asks first, and sends nothing yet",
    /link stops working/.test(asking) && !INVITE_CALLS.some((x) => x.startsWith("cancel")), JSON.stringify({ asking, c: INVITE_CALLS }));
  await page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-ask button")]
    .find((b) => /Keep it/.test(b.innerText))?.click());
  await wait(300);
  t.ck("Keep it backs out without canceling",
    !INVITE_CALLS.some((x) => x.startsWith("cancel")) && (await btns()).includes("Cancel invitation"), JSON.stringify(await btns()));
  await page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-acts button")]
    .find((b) => /Cancel invitation/.test(b.innerText))?.click());
  await wait(300);
  await page.evaluate(() => [...document.querySelectorAll(".modal-invite .stk-ask button")]
    .find((b) => /Yes, cancel/.test(b.innerText))?.click());
  await wait(500);
  const doneMsg = await page.evaluate(() => document.querySelector(".modal-invite .stk-done")?.innerText || "");
  t.ck("agreeing cancels that invite", INVITE_CALLS.includes("cancel:inv2"), JSON.stringify(INVITE_CALLS));
  t.ck("and the window says so, with no buttons left", /Invitation canceled/.test(doneMsg) && (await btns()).length === 0,
    JSON.stringify({ doneMsg, b: await btns() }));
  await page.evaluate(() => document.querySelector(".modal-invite .modal-close")?.click());
  await wait(300);
  await page.evaluate(() => [...document.querySelectorAll(".pf-rows .pf-row")]
    .find((r) => /Skagit/.test(r.innerText))?.click());
  await wait(500);
  const sw = await page.evaluate(() => document.querySelector(".modal-co .pfc-notjoined")?.innerText.replace(/\s+/g, " ") || null);
  t.ck("a company's own window says it has not joined, and where",
    /on the roster, no login/i.test(sw || "") && /asked by Outerhome/.test(sw || ""), sw);
  t.ck("a roster row with no invite behind it offers no resend or cancel",
    await page.evaluate(() => !!document.querySelector(".modal-co .pfc-notjoined") && !document.querySelector(".modal-co .stk-acts")));
  await page.evaluate(() => document.querySelector(".modal-co .modal-close")?.click());
  await wait(300);

  console.log("\n-- the attention list leads into a narrowed list --");
  await nav("Dashboard"); await wait(500);
  await page.evaluate(() => [...document.querySelectorAll(".pf-act")]
    .find((p) => /license check/i.test(p.innerText))?.querySelector("a")?.click());
  await wait(500);
  t.ck("the failing-licence line opens Companies already narrowed to it",
    await page.evaluate(() => document.querySelector('.fbar [data-filter="lic"] select')?.value === "issue")
      && JSON.stringify(await rowNames()) === JSON.stringify(["San Juan Exteriors"]),
    JSON.stringify(await rowNames()));

  console.log("\n-- and on a phone --");
  await page.setViewport({ width: 390, height: 900 });
  await nav("Accounts"); await wait(600);
  const phone = await page.evaluate(() => ({
    over: document.documentElement.scrollWidth - window.innerWidth,
    rows: [...document.querySelectorAll(".pf-rows .pf-row")].map((r) => Math.round(r.getBoundingClientRect().right)),
  }));
  t.ck("nothing scrolls sideways", phone.over <= 0, `${phone.over}px`);
  t.ck("and every row ends inside the screen", phone.rows.length === 7 && phone.rows.every((r) => r <= 390),
    JSON.stringify(phone.rows));

  await nav("Dashboard"); await wait(600);
  const phoneDash = await page.evaluate(() => ({
    over: document.documentElement.scrollWidth - window.innerWidth,
    btns: [...document.querySelectorAll(".pf-chart-metrics button")].map((b) => Math.round(b.getBoundingClientRect().right)),
  }));
  t.ck("the dashboard chart fits a phone too", phoneDash.over <= 0 && phoneDash.btns.length === 5
    && phoneDash.btns.every((r) => r <= 390), JSON.stringify(phoneDash));

  console.log("\n-- without finance access the money lines are not offered --");
  FINANCE = false;
  await page.setViewport({ width: 1280, height: 1600 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await wait(2600);
  const noFin = await page.evaluate(() => [...document.querySelectorAll(".pf-chart-metrics [role=tab] span")]
    .map((x) => x.innerText.trim()));
  t.ck("the chart offers Users, Subscribers and Cancellations only",
    JSON.stringify(noFin) === JSON.stringify(["Users", "Subscribers", "Cancellations"]), JSON.stringify(noFin));

  console.log("\n-- signing in as an account draws where you are going, not the account being left --");
  await page.setViewport({ width: 1280, height: 900 });
  let release; HOLD = { promise: new Promise((r) => { release = r; }) };
  await nav("Companies"); await wait(500);
  await page.evaluate(() => [...document.querySelectorAll(".pf-row")]
    .find((r) => /Outerhome/.test(r.innerText))?.click());
  await wait(500);
  await page.evaluate(() => document.querySelector(".modal-co .pfc-seat-own button")?.click());
  await wait(700);
  const mid = await page.evaluate(() => ({
    screen: document.querySelector(".switching-screen")?.innerText.replace(/\s+/g, " ").trim() || null,
    header: !!document.querySelector(".header-top"),
    stale: /isn't linked to a contractor record/.test(document.body.innerText),
  }));
  t.ck("while it loads, a neutral screen names the account", /Signing in to Outerhome/.test(mid.screen || ""),
    JSON.stringify(mid));
  t.ck("and no app header or stale empty state is drawn meanwhile", !mid.header && !mid.stale, JSON.stringify(mid));
  // The loading mark fills from the bottom: the ink copy's clip moves over
  // time. Sampled twice, because a mark that is drawn and never moves passes
  // every check on its presence.
  const clipAt = () => page.evaluate(() => {
    const f = document.querySelector(".switching-screen .load-mark .lm-fill");
    return f ? getComputedStyle(f).clipPath : null;
  });
  const c1 = await clipAt(); await wait(450); const c2 = await clipAt();
  t.ck("the switching screen draws the SubSub loading mark", !!c1, String(c1));
  // The mark is the file the owner uploaded, drawn as a mask; a mask whose
  // file does not load draws nothing and every check on the clip still passes.
  const mk = await page.evaluate(async () => {
    const f = document.querySelector(".switching-screen .load-mark .lm-fill");
    const st = f ? getComputedStyle(f) : null;
    const mask = st ? (st.maskImage || st.webkitMaskImage || "") : "";
    const r = await fetch("/loading-mark.png").catch(() => null);
    return { mask, ok: !!r && r.ok, type: r ? r.headers.get("content-type") : null };
  });
  t.ck("and it is the uploaded mark, and that file loads",
    /loading-mark\.png/.test(mk.mask) && mk.ok && /image\/png/.test(mk.type || ""), JSON.stringify(mk));
  t.ck("and it fills over time rather than standing still", !!c1 && !!c2 && c1 !== c2, `${c1} -> ${c2}`);
  release([500, { error: "stub" }]); HOLD = null;
  await wait(800);
  const after = await page.evaluate(() => !!document.querySelector(".switching-screen"));
  t.ck("and it goes away when the switch ends, even a failed one", !after);

  t.ck("nothing threw", crashes.length === 0, crashes.join(" | "));
  await ctx.close();
} finally {
  await browser.close();
  web.close(); api.close();
}

t.done();
