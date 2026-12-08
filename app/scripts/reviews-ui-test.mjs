// 118. THE REVIEWS SCREEN, DRAWN: the numbers, the four sites with their API
// connection said to be coming rather than offered, Yelp marked dashboard
// only, a review recorded, a reply drafted, copied and marked posted, and the
// homeowner's invitation page offering every eligible site.
//
//   node --no-warnings scripts/reviews-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-reviewsui-test");
const WEB = 5977, API = 8934;
const t = tally();
const GC = {
  id: "acc_gc", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor", plan: "scale",
  billing: "monthly", useDefaultMark: true, theme: null, trades: [], logoKey: null,
  subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin" },
};
const SEAT = { userId: "u_admin", accountId: "acc_gc", role: "admin" };
const PLATFORMS = [
  { id: "google", label: "Google", invite: true, hint: "Your Google review link.", api: "Google Business Profile API" },
  { id: "thumbtack", label: "Thumbtack", invite: true, hint: "Your Thumbtack profile.", api: "Thumbtack Partner Platform" },
  { id: "birdeye", label: "Birdeye", invite: true, hint: "Your Birdeye review page.", api: "Birdeye partner API" },
  { id: "yelp", label: "Yelp", invite: false, hint: "Dashboard only.", api: "Yelp Partner API" },
];
const today = new Date().toISOString().slice(0, 10);
let REVIEWS = [{ id: "rv1", platform: "google", rating: 5, author: "Lee N.", body: "Great roof, clean site.", reviewedOn: today,
  url: null, response: "", responseStatus: "none", createdAt: today }];
let LINKS = { google: "https://g.page/r/outer/review" };
const posts = { links: [], reviews: [], patches: [], drafts: 0 };
const TOKEN = "abcdefghijklmnopqrstuvwxyz012345";

const web = serveApp({ dir: OUT, port: WEB });
// A customer, so the lead window offers Ask for a review.
const SOLD_LEAD = { id: "ld1", stage: "customer", firstName: "Dana", lastName: "Reyes", phone: "2065550100", email: "dana@example.test",
  address: { street: "1204 N Pine St", city: "Tacoma", state: "WA", zip: "98406" }, services: ["roofing"], source: "website",
  notes: null, ownerId: "u_admin", ownerName: "Richard Braun", createdBy: "u_admin", createdByName: "Richard Braun",
  createdAt: "2026-11-01 09:00:00", updatedAt: "2026-11-02 09:00:00", stageAt: "2026-11-02 09:00:00",
  appointments: [{ id: "ap1", status: "sold", date: "2026-11-02", time: "10:00" }],
  consent: { email: true, phone: true, text: true, record: null, capturedAt: "2026-11-01T00:00:00Z" },
  optOut: null, enrollment: null, tags: [], custom: {} };
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, GC];
  if (path === "/api/account") return [200, GC];
  if (path === "/api/appointments" && method === "GET") return [200, { appointments: [], reps: [], team: [], crmReady: true, dealsReady: true }];
  if (path === "/api/sales-leads" && method === "GET") return [200, { leads: [SOLD_LEAD], owners: [], sellingReady: true }];
  if (path.endsWith("/review-invite") && method === "POST") return [409, { error: "no_platforms" }];
  if (path === "/api/reviews" && method === "GET") return [200, { links: LINKS, legacyUrl: null, reviews: REVIEWS, platforms: PLATFORMS, aiDrafts: true,
    invites: [{ id: "i1", sentAt: today, clickedAt: today, channel: "email", source: "aftercare", clicks: {} }, { id: "i2", sentAt: today, channel: "email", source: "manual", clicks: {} }] }];
  if (path === "/api/review-links" && method === "PUT") { posts.links.push(body); LINKS = { ...LINKS, ...body.links }; return [200, { ok: true, links: LINKS }]; }
  if (path === "/api/reviews" && method === "POST") { posts.reviews.push(body);
    const r = { id: "rv2", ...body, url: null, response: "", responseStatus: "none", createdAt: today }; REVIEWS = [r, ...REVIEWS]; return [201, { review: r }]; }
  const dr = path.match(/^\/api\/reviews\/([^/]+)\/draft-reply$/);
  if (dr) { posts.drafts++; return [200, { reply: "Thank you, Dana. We'll call you to make it right. Outerhome", stored: true }]; }
  const pr = path.match(/^\/api\/reviews\/([^/]+)$/);
  if (pr && method === "PATCH") { posts.patches.push(body); const r = { ...REVIEWS.find((x) => x.id === pr[1]), ...body,
    respondedAt: body.responseStatus === "posted" ? today : null }; REVIEWS = REVIEWS.map((x) => (x.id === r.id ? r : x)); return [200, { review: r }]; }
  if (path === `/api/public/review/${TOKEN}`) return [200, { account: { name: "Outerhome", id: "acc_gc" }, firstName: "Dana",
    platforms: [{ id: "google", label: "Google" }, { id: "thumbtack", label: "Thumbtack" }] }];
  if (path.startsWith("/api/crm-") || path === "/api/sales-followups") return [200, path === "/api/sales-followups" ? { followUps: [] } : {}];
  if (path === "/api/account-users") return [200, [{ id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", phone: null,
    role: "admin", subId: null, propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false }]];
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

try {
  const { page, crashes } = await visitApp(browser, { host: "outerhome", webPort: WEB, seat: SEAT });
  for (let n = 0; n < 40; n++) { await wait(200); if (await page.$("[data-ws='crm']")) break; }
  await click(page, "[data-ws='crm']");
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$(".appt-view")) break; }
  t.ck("Reviews is in the CRM menu", await click(page, "[data-crm-nav='reviews']"));
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-crm-reviews]")) break; }
  const k = await page.evaluate(() => ({ avg: document.querySelector("[data-rv-avg]")?.innerText || "", inv: document.querySelector("[data-rv-invites]")?.innerText || "",
    un: document.querySelector("[data-rv-unanswered]")?.innerText || "" }));
  t.ck("the numbers are drawn", /5\.0/.test(k.avg) && /2\s*Invitations sent · 1 clicked \(50%\)/.test(k.inv.replace(/\n/g, " ")) && /^1/.test(k.un), JSON.stringify(k));
  // The sites are set up in My account -> Integrations now; Reviews keeps a
  // summary and the way there.
  const sum = await page.evaluate(() => [...document.querySelectorAll("[data-review-site]")].map((r) => ({ id: r.dataset.reviewSite, t: r.innerText })));
  t.ck("Reviews summarizes the four sites", sum.length === 4 && /No link yet/.test(sum.find((x) => x.id === "thumbtack")?.t || ""), JSON.stringify(sum));
  t.ck("and does not edit them here", !(await page.$("[data-review-links]")));
  t.ck("Set up in Integrations is offered", await click(page, "[data-review-sites-go]"));
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-review-links]")) break; }
  t.ck("which opens Integrations with the review sites", !!(await page.$("[data-review-links]")) && /Review sites/i.test(await page.evaluate(() => document.querySelector("[data-review-links]")?.innerText || "")));
  const links = await page.evaluate(() => [...document.querySelectorAll("[data-review-link]")].map((r) => ({ id: r.dataset.reviewLink, t: r.innerText })));
  t.ck("four sites, each saying its API connection is coming", links.length === 4 && links.every((l) => /Coming soon/.test(l.t)), JSON.stringify(links.map((l) => l.id)));
  t.ck("no switch offers a connection that does nothing", await page.evaluate(() => !document.querySelector("[data-review-links] input[type=checkbox]")));
  t.ck("Yelp is marked dashboard only", /Dashboard only/.test(links.find((l) => l.id === "yelp")?.t || ""));
  await setVal(page, "[data-review-link-input=thumbtack]", "https://www.thumbtack.com/wa/tacoma/roofing/outerhome");
  await click(page, "[data-review-links-save]"); await wait(400);
  t.ck("a link is saved", posts.links.at(-1)?.links?.thumbtack?.includes("thumbtack.com"), JSON.stringify(posts.links));
  await click(page, "[data-ws='crm']"); await wait(400);
  await click(page, "[data-crm-nav='reviews']");
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-crm-reviews]")) break; }
  t.ck("back on Reviews the summary shows the new link", /Link added/.test(await page.evaluate(() => document.querySelector("[data-review-site=thumbtack]")?.innerText || "")));

  await click(page, "[data-record-review]"); await wait(300);
  await setVal(page, "[data-review-author]", "Dana R.");
  await setVal(page, "[data-review-body]", "They left nails in the driveway.");
  t.ck("Save waits for a rating", await page.evaluate(() => document.querySelector("[data-review-save]")?.disabled === true));
  await click(page, "[data-star='2']"); await click(page, "[data-review-save]"); await wait(400);
  t.ck("a review is recorded", posts.reviews.at(-1)?.rating === 2 && posts.reviews.at(-1)?.author === "Dana R.", JSON.stringify(posts.reviews));
  await click(page, "[data-review=rv2] [data-review-draft]"); await wait(400);
  const reply = await page.evaluate(() => document.querySelector("[data-review=rv2] [data-review-reply]")?.value || "");
  t.ck("Draft a reply puts the draft in the box", posts.drafts === 1 && /make it right/.test(reply), reply);
  await click(page, "[data-review=rv2] [data-review-posted]"); await wait(400);
  t.ck("I posted it saves the reply as posted", posts.patches.at(-1)?.responseStatus === "posted" && /make it right/.test(posts.patches.at(-1)?.response || ""), JSON.stringify(posts.patches));
  t.ck("and the card says Replied", /Replied/.test(await page.evaluate(() => document.querySelector("[data-review=rv2] [data-review-status]")?.innerText || "")));
  // No review site yet: the refusal on a lead carries the way to add one.
  await click(page, "[data-crm-nav='leads']"); await wait(500);
  await click(page, "[data-lead=ld1]"); await wait(600);
  t.ck("a customer's lead offers Ask for a review", !!(await page.$("[data-lead-review-ask]")),
    await page.evaluate(() => JSON.stringify({ row: !!document.querySelector("[data-lead]"), body: document.body.innerText.slice(0, 900) })));
  await click(page, "[data-review-ask-email]"); await wait(400);
  t.ck("with no review site it says so", /Add at least one review link/.test(await page.evaluate(() => document.querySelector("[data-review-ask-note]")?.innerText || "")));
  t.ck("and offers Add review links", await click(page, "[data-review-ask-add-links]")); await wait(500);
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-review-links]")) break; }
  t.ck("which closes the lead and opens Integrations with the links", !(await page.$("[data-lead-review-ask]")) && !!(await page.$("[data-review-links]")));
  t.ck("the screen did not crash", crashes.length === 0, JSON.stringify(crashes));

  const pub = await browser.newPage();
  await pub.goto(`http://localhost:${WEB}/review/${TOKEN}`, { waitUntil: "networkidle0" });
  for (let n = 0; n < 20; n++) { await wait(200); if (await pub.$("[data-review-go]")) break; }
  const pg = await pub.evaluate(() => ({ h: document.querySelector("[data-review-page] h1")?.innerText || "",
    btns: [...document.querySelectorAll("[data-review-go]")].map((a) => ({ id: a.dataset.reviewGo, href: a.getAttribute("href") })),
    text: document.querySelector("[data-review-page]")?.innerText || "" }));
  t.ck("the homeowner's page thanks them by name", /Thank you, Dana/.test(pg.h), pg.h);
  t.ck("it offers every site, each through our counted redirect", pg.btns.map((b) => b.id).join() === "google,thumbtack"
    && pg.btns.every((b) => b.href.endsWith(`/public/review/${TOKEN}/go/${b.id}`)), JSON.stringify(pg.btns));
  t.ck("and asks no rating first", !/how (would|did) you rate|stars?/i.test(pg.text), pg.text);
} finally {
  await browser.close(); web.close(); api.close();
}
t.done();
