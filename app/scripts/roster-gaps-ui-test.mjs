// The roster's cards and the document request, three reported things.
//
//   1. COMPLIANCE GAPS IS A FILTER AND A SORT. The filter narrows by how many
//      gaps a contractor has (none, 1, 2, 3 or more), and the sort puts the
//      fewest first. Both read complianceGaps, the count the card's own amber
//      bar shows, so the three cannot disagree.
//   2. THE ASSIGN BUTTONS LINE UP ACROSS A ROW of cards whatever is above them,
//      measured as each button's top, with the gaps bar above Assign.
//   3. THE EMAIL BOX FILLS THE PREVIEW on a desktop, measured against the
//      preview it sits in. It shared a class with the conversation's edit box,
//      whose 420px textarea rule squeezed it to the left.
//
//   node scripts/roster-gaps-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-roster-gaps-test");
const WEB = 5439, API = 9439;
const t = tally();

const PM = {
  id: "acc_pm", name: "Sound Property Management", subdomain: "soundpm",
  kind: "property_manager", plan: "scale", billing: "monthly", useDefaultMark: true,
  theme: null, trades: [], logoKey: null, subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "u_mgr", name: "Christopher Lane", email: "chris@soundpm.test", role: "admin" },
};
const verified = (kinds) => Object.fromEntries(kinds.map((k) =>
  [k, { status: "verified", verifiedBy: "Christopher Lane", verifiedAt: "2026-10-01T00:00:00Z" }]));
const LIC = (n) => ({ license: n, licenseCheck: { found: true, status: "ACTIVE", expirationDate: "2027-12-31",
  checkedAt: "2026-10-20", licenseNumber: n } });
const sub = (id, company, cats, extra = {}) => ({
  id, company, engagementId: `en_${id}`, accountId: "acc_pm", contact: `${company} owner`,
  email: `${id}@test.test`, phone: "(253) 555-0100", categories: cats, caps: ["Repairs"], crews: [],
  propertyIds: [], zips: [], notify: {}, rating: 0, ratedJobs: 0, bond: true, insurance: true,
  contract: true, w9: true, hasPortal: true, license: "", licenseCheck: null, available: true,
  unavailableDays: [], docReview: {}, coverage: {}, engagedAs: "subcontractor", status: "active", ...extra,
});
// Names run the other way from their gaps, so "fewest gaps" and "A to Z"
// cannot give the same order by accident.
const SUBS = [
  sub("cmp_a", "Alpha Many", ["roofing", "siding", "gutters"], {
    caps: ["Asphalt shingle", "Metal roof", "Flat / TPO", "Cedar", "Slate", "Tile", "Skylights"],
    bond: false, insurance: false, contract: false, w9: false,
    coverage: { mode: "radius", radius: [{ zip: "98105", miles: 60 }] } }),
  sub("cmp_m", "Mid One", ["roofing"], { docReview: verified(["insurance", "bond", "contract"]), ...LIC("MIDONE881QT") }),
  sub("cmp_z", "Zed Ready", ["gutters"], { docReview: verified(["insurance", "bond", "contract", "w9"]), ...LIC("ZEDRDY881QT") }),
];
const LONG = Array.from({ length: 4 }, (_, i) => `Line ${i + 1} of a message long enough to wrap across the box when it is as wide as it should be.`).join("\n\n");

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path) => {
  if (path === "/api/auth/me") return [200, { user: PM.user, memberships: [
    { accountId: "acc_pm", accountName: PM.name, subdomain: "soundpm", kind: "property_manager",
      role: "admin", companyId: null, plan: "scale", billing: "monthly", theme: null, trades: [],
      logoKey: null, useDefaultMark: true }] }];
  if (path.startsWith("/api/account-by-subdomain/")) return [200, PM];
  if (path === "/api/account") return [200, PM];
  if (path === "/api/subs") return [200, SUBS];
  if (path === "/api/account-users") return [200, [{ id: "u_mgr", name: "Christopher Lane",
    email: "chris@soundpm.test", phone: null, role: "admin", subId: null, propertyIds: [], unit: null,
    hasLogin: true, inviteSentAt: null, hasAvatar: false }]];
  if (path === "/api/jobs") return [200, []];
  if (path === "/api/my-work") return [200, { work: [] }];
  if (path.startsWith("/api/notify/documents/preview")) return [200, { configured: true, template: "request",
    subject: "Action needed: upload your compliance documents", text: LONG, kind: null, problems: [] }];
  if (path === "/api/properties" || path === "/api/invites" || path === "/api/clients"
    || path === "/api/connect-requests" || path === "/api/my-connect-requests" || path === "/api/doc-shares"
    || path === "/api/property-transfers" || path === "/api/overflow-posts"
    || path === "/api/inspections" || path === "/api/my-quotes") return [200, []];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();
const nav = (page, re) => page.evaluate((src) => [...document.querySelectorAll("nav button")]
  .find((b) => new RegExp(src, "i").test((b.innerText || "").trim()))?.click(), re);
const names = (page) => page.evaluate(() => [...document.querySelectorAll(".grid .card .name-row h3")].map((h) => h.innerText.trim()));

try {
  const { ctx, page, crashes } = await visitApp(browser, { host: "soundpm", webPort: WEB,
    seat: { userId: "u_mgr", accountId: "acc_pm" }, viewport: { width: 1280, height: 1400 } });
  await wait(2800);
  await nav(page, "^(Sub)?contractors");
  await wait(1200);
  await page.evaluate(() => [...document.querySelectorAll(".roster-view button")]
    .find((b) => /Cards/.test(b.innerText))?.click());
  await wait(500);

  console.log("\n-- sort by compliance gaps --");
  {
    const opts = await page.evaluate(() => [...document.querySelectorAll(".sort-ctl option")].map((o) => [o.value, o.textContent]));
    t.ck("the sort offers Compliance gaps (fewest)", opts.some(([v, l]) => v === "gaps" && /Compliance gaps \(fewest\)/.test(l)), JSON.stringify(opts));
    await page.select(".sort-ctl select", "gaps");
    await wait(400);
    const n = await names(page);
    t.ck("fewest gaps first: none, then 1, then the most", n.join("|") === "Zed Ready|Mid One|Alpha Many", n.join("|"));
    await page.select(".sort-ctl select", "name");
    await wait(300);
    t.ck("and A to Z is a different order, so the sort is really by gaps", (await names(page)).join("|") === "Alpha Many|Mid One|Zed Ready");
  }

  console.log("\n-- filter by compliance gaps --");
  {
    await page.evaluate(() => document.querySelector(".filter-toggle")?.click());
    await wait(300);
    const opts = await page.evaluate(() => {
      const ms = [...document.querySelectorAll(".filters .ms")].find((m) => /Compliance gaps/.test(m.querySelector("label")?.innerText || ""));
      if (!ms) return null;
      ms.querySelector(".ms-btn").click();
      return true;
    });
    await wait(150);
    const labels = await page.evaluate(() => [...document.querySelectorAll(".ms-menu .ms-opt")].map((o) => o.innerText.trim()));
    t.ck("the filters have a Compliance gaps choice", opts === true, String(opts));
    t.ck("its options run from none to the most", labels.join("|") === "No gaps|1 gap|2 gaps|3 or more", labels.join("|"));
    await page.evaluate(() => [...document.querySelectorAll(".ms-menu .ms-opt")].find((o) => o.innerText.trim() === "No gaps")?.click());
    await wait(300);
    t.ck("No gaps lists only the contractor with none", (await names(page)).join("|") === "Zed Ready", (await names(page)).join("|"));
    await page.evaluate(() => [...document.querySelectorAll(".ms-menu .ms-opt")].find((o) => o.innerText.trim() === "No gaps")?.click());
    await page.evaluate(() => [...document.querySelectorAll(".ms-menu .ms-opt")].find((o) => o.innerText.trim() === "3 or more")?.click());
    await wait(300);
    t.ck("3 or more lists only the contractor with the most", (await names(page)).join("|") === "Alpha Many", (await names(page)).join("|"));
    const count = await page.evaluate(() => document.querySelector(".ft-count")?.innerText.trim() || null);
    t.ck("and the filter counts toward the active filters", count === "1", String(count));
    await page.evaluate(() => document.querySelector(".clear-filters")?.click());
    await page.evaluate(() => document.querySelector(".ms-scrim")?.click());
    await wait(300);
    t.ck("Clear all puts every contractor back", (await names(page)).length === 3, (await names(page)).join("|"));
  }

  console.log("\n-- the Assign buttons line up --");
  {
    await page.select(".sort-ctl select", "name");
    await wait(300);
    const r = await page.evaluate(() => [...document.querySelectorAll(".grid .card")].map((c) => {
      const btn = [...c.querySelectorAll(".card-actions button")].find((b) => /Assign/.test(b.innerText));
      const bar = c.querySelector(".req-docs-bar");
      return { name: c.querySelector("h3")?.innerText, top: btn ? Math.round(btn.getBoundingClientRect().top) : null,
        cardTop: Math.round(c.getBoundingClientRect().top), bottom: Math.round(c.getBoundingClientRect().bottom),
        btnBottom: btn ? Math.round(btn.getBoundingClientRect().bottom) : null,
        barAbove: bar && btn ? bar.getBoundingClientRect().bottom <= btn.getBoundingClientRect().top : null };
    }));
    const row = r.filter((x) => x.cardTop === r[0]?.cardTop);
    t.ck("the three cards share one row", row.length === 3, JSON.stringify(r));
    t.ck("every Assign button in the row is at the same height", row.length === 3 && row.every((x) => x.top != null && x.top === row[0].top), JSON.stringify(row.map((x) => [x.name, x.top])));
    t.ck("and each is at the foot of its card", row.every((x) => x.bottom - x.btnBottom <= 24), JSON.stringify(row.map((x) => x.bottom - x.btnBottom)));
    const many = r.find((x) => x.name === "Alpha Many");
    t.ck("the compliance gaps bar sits above Assign", many?.barAbove === true, JSON.stringify(many));
  }

  console.log("\n-- the email box fills the preview --");
  {
    await page.evaluate(() => [...document.querySelectorAll(".grid .card")].find((c) => /Alpha Many/.test(c.innerText))
      ?.querySelector(".rd-btn")?.click());
    await wait(900);
    const m = await page.evaluate(() => {
      const box = document.querySelector("[data-doc-req-edit]");
      const ta = document.querySelector("[data-doc-req-body]");
      if (!box || !ta) return null;
      const b = box.getBoundingClientRect(), a = ta.getBoundingClientRect();
      return { box: Math.round(b.width), ta: Math.round(a.width), left: Math.round(a.left - b.left) };
    });
    t.ck("the request opens with its message box", !!m, JSON.stringify(m));
    t.ck("the message box is the preview's full width", !!m && m.box - m.ta <= 4 && m.left <= 2, JSON.stringify(m));
  }
  t.ck("nothing crashed", crashes.length === 0, crashes.join(" | "));
  await ctx.close();
} finally {
  await browser.close(); web.close(); api.close();
}
t.done();
