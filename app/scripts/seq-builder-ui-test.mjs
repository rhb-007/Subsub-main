// THE SEQUENCE BUILDER: a drag-and-drop view of a CRM sequence beside the
// list form. Drawn in a browser against a stubbed API.
//
//   Touch points (Email, Text, Letter) are dragged onto the sequence where
//   the drop line shows, or tapped to go at the end.
//
//   A card is dragged by its grip to a new place, and moved by its arrows.
//
//   The wait between touch points is edited, not the day, so every step
//   stays after the one before it however the cards are moved; what is
//   saved is still days, strictly increasing, which the server requires.
//
//   It works with a finger as well as a mouse, and fits a phone.
//
//   node --no-warnings scripts/seq-builder-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-seqbuilder-test");
const WEB = 5871, API = 8871;
const t = tally();

const GC = {
  id: "acc_gc", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor", plan: "scale",
  billing: "monthly", useDefaultMark: true, theme: null, trades: [], logoKey: null,
  subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin" },
};
const SEAT = { userId: "u_admin", accountId: "acc_gc", role: "admin" };
const LIB = { templates: [
  { id: "std:thanks", channel: "email", name: "Thanks for meeting", subject: "Thanks", body: "Hi", builtin: true },
  { id: "std:checkin", channel: "email", name: "Checking in", subject: "Checking in", body: "Hi", builtin: true },
  { id: "std:text-after", channel: "text", name: "After the visit", subject: "", body: "Hi", builtin: true },
  { id: "std:mail-thanks", channel: "mail", name: "Thank you for meeting", subject: "", body: "Thanks", builtin: true },
], sequences: [] };
const posts = [];

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, GC];
  if (path === "/api/account") return [200, GC];
  if (path === "/api/appointments" && method === "GET") return [200, { appointments: [], reps: [], team: [], crmReady: true, dealsReady: true }];
  if (path === "/api/sales-leads" && method === "GET") return [200, { leads: [], owners: [], sellingReady: true }];
  if (path === "/api/sales-followups") return [200, { followUps: [] }];
  if (path === "/api/crm-inbox") return [200, { messages: [] }];
  if (path === "/api/crm-library") return [200, LIB];
  if (path === "/api/crm-sequences" && method === "POST") { posts.push(body); return [201, { sequence: { id: "sq1", ...body } }]; }
  if (path === "/api/account-users") return [200, [{ id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin", propertyIds: [], hasLogin: true }]];
  if (path === "/api/google-calendar") return [200, { configured: false }];
  if (path.startsWith("/api/")) return [200, []];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();
const click = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (el) el.click(); return !!el; }, sel);
const cards = (page) => page.evaluate(() => [...document.querySelectorAll("[data-bld-card]")].map((c) => ({
  ch: c.dataset.bldCh, tpl: c.querySelector("[data-bld-tpl]")?.value, day: Number((c.querySelector("[data-bld-day]")?.innerText || "").replace(/\D/g, "")) })));
const center = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }, sel);
const between = (page, a, b) => page.evaluate((i, j) => {
  const r1 = document.querySelector(`[data-bld-card="${i}"]`).getBoundingClientRect();
  const r2 = j == null ? null : document.querySelector(`[data-bld-card="${j}"]`).getBoundingClientRect();
  return { x: r1.left + r1.width / 2, y: j == null ? r1.top - 8 : (r1.bottom + r2.top) / 2 };
}, a, b);
const increasing = (cs) => cs.every((c, i) => i === 0 || c.day > cs[i - 1].day);
async function mouseDrag(page, from, to, check) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await wait(80);
  const mid = check ? await check() : null;
  await page.mouse.up();
  await wait(200);
  return mid;
}

try {
  const { ctx, page, crashes } = await visitApp(browser, { host: "outerhome", webPort: WEB, seat: SEAT });
  for (let n = 0; n < 40; n++) { await wait(200); if (await page.$("[data-ws='crm']")) break; }
  await click(page, "[data-ws='crm']");
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-crm-nav]")) break; }
  await click(page, '[data-crm-nav="setup"]'); await wait(300);
  await click(page, '[data-setup-tab="sequences"]'); await wait(200);
  await click(page, "[data-seq-new]"); await wait(300);

  console.log("\n-- the builder --");
  t.ck("a new sequence opens on the builder", !!(await page.$("[data-seq-builder]")) && !(await page.$(".crm-seq-steps")));
  let cs = await cards(page);
  t.ck("with the two starting steps as cards", cs.length === 2 && cs.map((c) => c.day).join() === "0,3", JSON.stringify(cs));
  const pal = await page.evaluate(() => [...document.querySelectorAll("[data-bld-chan]")].map((b) => b.dataset.bldChan));
  t.ck("the touch points are Email, Text and Letter", pal.join() === "email,text,mail", pal.join());

  // Drag a Text in between the two emails.
  const to = await between(page, 0, 1);
  const mark = await mouseDrag(page, await center(page, '[data-bld-chan="text"]'), to,
    () => page.evaluate(() => ({ mark: !!document.querySelector("[data-bld-mark]"), ghost: !!document.querySelector(".seq-bld-ghost") })));
  t.ck("while dragging, a drop line and the touch point follow the pointer", mark?.mark && mark?.ghost, JSON.stringify(mark));
  cs = await cards(page);
  t.ck("dropping a Text between two emails puts it there", cs.map((c) => c.ch).join() === "email,text,email" && cs[1].tpl === "std:text-after", JSON.stringify(cs));
  t.ck("waiting three days after the first, and the next waits its own three after it", cs.map((c) => c.day).join() === "0,3,6", JSON.stringify(cs));

  // Drag the last card to the top by its grip.
  await page.evaluate(() => document.querySelector('[data-bld-card="1"]').scrollIntoView({ block: "center" }));
  await wait(150);
  await mouseDrag(page, await center(page, '[data-bld-grip="2"]'), await between(page, 0, null));
  cs = await cards(page);
  t.ck("a card dragged by its grip moves to where it is dropped", cs.map((c) => c.tpl).join() === "std:checkin,std:thanks,std:text-after", JSON.stringify(cs));
  t.ck("and every step is still after the one before it", increasing(cs), JSON.stringify(cs));

  // Arrows, the gap, tap to add, remove.
  await click(page, '[data-bld-card="0"] [data-bld-down]'); await wait(150);
  cs = await cards(page);
  t.ck("the down arrow moves a card one place", cs.map((c) => c.tpl).join() === "std:thanks,std:checkin,std:text-after", JSON.stringify(cs));
  const before = cs.map((c) => c.day);
  await click(page, '[data-bld-gap="1"] [data-bld-gap-more]'); await wait(150);
  cs = await cards(page);
  t.ck("one more day of waiting moves that step and every step after it", cs[0].day === before[0] && cs[1].day === before[1] + 1 && cs[2].day === before[2] + 1, `${before} -> ${cs.map((c) => c.day)}`);
  const lessOff = await page.evaluate(() => [...document.querySelectorAll("[data-bld-gap]")].slice(1).every((g) => {
    const v = Number(g.querySelector("input").value); return v > 1 || g.querySelector("[data-bld-gap-less]").disabled; }));
  t.ck("a later wait cannot go under a day", lessOff);
  await page.mouse.move(0, 0);
  const tap = await center(page, '[data-bld-chan="mail"]');
  await page.mouse.click(tap.x, tap.y); await wait(200);
  cs = await cards(page);
  t.ck("tapping Letter adds it at the end", cs.length === 4 && cs[3].ch === "mail" && increasing(cs), JSON.stringify(cs));
  const dayBefore = cs.map((c) => c.day);
  await click(page, '[data-bld-card="1"] [data-bld-remove]'); await wait(150);
  cs = await cards(page);
  t.ck("removing a step keeps the later ones on their days", cs.length === 3 && cs[1].day === dayBefore[2] && cs[2].day === dayBefore[3], `${dayBefore} -> ${JSON.stringify(cs)}`);

  console.log("\n-- with a finger --");
  await page.evaluate(() => {
    const el = document.querySelector('[data-bld-chan="text"]');
    const tgt = document.querySelector('[data-bld-card="0"]').getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const fire = (type, target, x, y) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, isPrimary: true, clientX: x, clientY: y, button: 0 }));
    const sx = r.left + r.width / 2, sy = r.top + r.height / 2, ex = tgt.left + tgt.width / 2, ey = tgt.top - 8;
    fire("pointerdown", el, sx, sy);
    for (let i = 1; i <= 6; i++) fire("pointermove", window, sx + ((ex - sx) * i) / 6, sy + ((ey - sy) * i) / 6);
    fire("pointerup", window, ex, ey);
  });
  await wait(200);
  cs = await cards(page);
  t.ck("a touch drag drops a Text at the top", cs.length === 4 && cs[0].ch === "text" && increasing(cs), JSON.stringify(cs));
  const grips = await page.evaluate(() => getComputedStyle(document.querySelector("[data-bld-grip]")).touchAction + "/" + getComputedStyle(document.querySelector("[data-bld-chan]")).touchAction);
  t.ck("the grips and touch points do not scroll the page under a finger", grips === "none/none", grips);

  console.log("\n-- saving and the list --");
  await page.evaluate(() => { const el = document.querySelector("[data-seq-name]");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "After the estimate");
    el.dispatchEvent(new Event("input", { bubbles: true })); });
  const shown = await cards(page);
  await click(page, '[data-seq-view-btn="list"]'); await wait(150);
  const listN = await page.evaluate(() => document.querySelectorAll(".crm-seq-steps li").length);
  t.ck("the List view shows the same steps", listN === shown.length && !(await page.$("[data-seq-builder]")), String(listN));
  t.ck("and the choice is remembered on this device", (await page.evaluate(() => localStorage.getItem("ss_seq_view"))) === "list");
  await click(page, '[data-seq-view-btn="builder"]'); await wait(150);
  await click(page, "[data-seq-save]"); await wait(300);
  const p = posts[0];
  t.ck("saving sends the steps as days, in the order on screen",
    p && p.steps.map((s) => s.templateId).join() === shown.map((c) => c.tpl).join() && p.steps.map((s) => s.day).join() === shown.map((c) => c.day).join(), JSON.stringify(p));
  t.ck("strictly increasing, as the server requires", p && p.steps.every((s, i) => i === 0 || s.day > p.steps[i - 1].day), JSON.stringify(p?.steps));

  console.log("\n-- on a phone --");
  await page.setViewport({ width: 390, height: 844 });
  await click(page, "[data-seq-new]"); await wait(300);
  const ph = await page.evaluate(() => {
    const chans = [...document.querySelectorAll("[data-bld-chan]")].map((b) => b.getBoundingClientRect());
    const card = document.querySelector("[data-bld-card]")?.getBoundingClientRect();
    return { row: new Set(chans.map((r) => Math.round(r.top))).size, tall: Math.min(...chans.map((r) => r.height)),
      wide: document.documentElement.scrollWidth, cardRight: card ? Math.round(card.right) : 9999 };
  });
  t.ck("the touch points sit in one row over the sequence", ph.row === 1 && ph.tall >= 44, JSON.stringify(ph));
  t.ck("and nothing runs off the page", ph.wide <= 390 && ph.cardRight <= 390, JSON.stringify(ph));
  t.ck("and nothing crashed", crashes.length === 0, crashes.join(" | "));
  await ctx.close();
} catch (err) {
  t.ck("the suite ran to the end", false, err?.stack || String(err));
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
