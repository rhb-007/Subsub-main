// 112. "VIEW AS" A TEAMMATE HAS A WAY BACK, like the staff console's banner.
//
// What is pinned in a browser, against a stubbed API:
//
//   Pressing View as on a teammate's row draws a banner naming them and saying
//   the admin is still signed in as themselves, with Back to your admin view.
//   Pressing it takes them back to their own view, on the page they left, and
//   the banner goes.
//
//   node --no-warnings scripts/view-as-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-viewas-test");
const WEB = 5291, API = 8919;
const t = tally();

const ACCOUNT = {
  id: "acc_x", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor",
  plan: "scale", billing: "monthly", useDefaultMark: true, theme: null, trades: ["roofing"],
  logoKey: null, subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "usr_r", name: "Richard Braun", email: "rb@outerhome.co", role: "admin" },
};
const USERS = [
  { id: "usr_r", name: "Richard Braun", email: "rb@outerhome.co", phone: null, role: "admin",
    subId: null, propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false },
  { id: "usr_p", name: "Pat Lee", email: "pat@outerhome.co", phone: null, role: "pm",
    subId: null, propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false },
  { id: "usr_a", name: "Adan Santiago Hernandez", email: "adan@kok.test", phone: null, role: "contractor",
    subId: "cmp_kok", propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false },
];
const KOK = {
  engagedAs: "subcontractor", id: "cmp_kok", company: "King of Kings General Contractor, LLC", engagementId: "en_kok",
  accountId: "acc_x", contact: "Adan", email: "adan@kok.test", phone: "555-0100",
  categories: ["roofing"], caps: [], crews: [], propertyIds: [], zips: [], notify: {}, rating: null,
  bond: true, insurance: true, contract: false, w9: true, hasPortal: true, answersForItself: true,
  license: "KINGOKG123AB", ubi: "604123456", licenseCheck: null, state: "WA", available: true,
  unavailableDays: [], docReview: {}, coverage: {}, autoSchedule: false,
};
// What the server answers when the card names King of Kings, and what it
// answers when it names nobody (the admin's own account, Outerhome).
const KOK_CO = { companyId: "cmp_kok", company: KOK.company, state: "WA", license: "KINGOKG123AB", ubi: "604123456",
  docs: { insurance: { fileName: "coi.pdf", expiresOn: "2027-09-28" }, bond: { fileName: "bond.pdf" }, w9: { fileName: "w9.pdf" } },
  crews: [{ id: "c1", name: "Crew 1", people: 3, available: true, unavailableDays: [] }], sharesSent: 1,
  coverage: { mode: "cities", cities: [], radii: [] }, findable: true, openToHire: true };
const OWN_CO = { companyId: "cmp_own_x", company: "Outerhome", state: "WA", license: "", ubi: "", docs: {}, crews: [], sharesSent: 0,
  coverage: { mode: "cities", cities: [], radii: [] }, findable: false, openToHire: true };
const pass = (name, published) => ({ passport: { slug: "x", published, url: `https://app.subsub.work/p/${name.toLowerCase().replace(/\W+/g, "-")}-kf8wf`, viewCount: 0, trades: ["roofing"] }, preview: { name, city: "Tacoma", state: "WA",
  trades: ["roofing"], foundedYear: 2010, about: "Roofs.", area: "Tacoma" }, photos: [{ id: "p1" }], access: [], wallet: false, bbb: null });
const asked = [];

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body, headers, url) => {
  const q = new URL(url, "http://x").searchParams.get("companyId");
  if (path === "/api/my-company") { asked.push(`company:${q}`); return [200, q === "cmp_kok" ? KOK_CO : OWN_CO]; }
  if (path === "/api/my-passport") { asked.push(`passport:${q}`); return [200, q === "cmp_kok" ? pass(KOK.company, true) : pass("Outerhome", false)]; }
  if (path === "/api/subs") return [200, [KOK]];
  if (path === "/api/my-work") return [200, { work: [] }];
  if (path.startsWith("/api/account-by-subdomain/")) return [200, ACCOUNT];
  if (path === "/api/account") return [200, ACCOUNT];
  if (path === "/api/account-users") return [200, USERS];
  if (path === "/api/subs" || path === "/api/jobs" || path === "/api/invites" || path === "/api/properties"
    || path === "/api/connect-requests" || path === "/api/my-connect-requests" || path === "/api/clients") return [200, []];
  if (path === "/api/payouts/status") return [200, { status: "none", ready: false, requirements: [], configured: false }];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();

try {
  const { ctx, page, crashes } = await visitApp(browser, { host: "outerhome", webPort: WEB,
    seat: { userId: "usr_r", accountId: "acc_x" }, viewport: { width: 1340, height: 1200 } });
  await wait(2200);
  await page.evaluate(() => [...document.querySelectorAll("nav button, .nav-item, header button")]
    .find((b) => /My account|Account/i.test(b.innerText || ""))?.click());
  await wait(600);
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Users")?.click());
  await wait(800);
  t.ck("the users screen opened, so the rest of this can fail", !!(await page.$(".login-as-btn")));
  t.ck("there is no banner before anybody is viewed as", !(await page.$("[data-viewas]")));

  await page.evaluate(() => [...document.querySelectorAll(".user-row")].find((r) => /Pat Lee/.test(r.innerText))
    ?.querySelector(".login-as-btn")?.click());
  await wait(800);
  const banner = await page.evaluate(() => document.querySelector("[data-viewas]")?.innerText || "");
  t.ck("View as draws a banner naming who", /viewing as Pat Lee/.test(banner), banner);
  t.ck("and that you are still signed in as yourself", /still signed in as yourself/.test(banner), banner);
  t.ck("with a way back", /Back to your admin view/.test(banner), banner);

  await page.evaluate(() => [...document.querySelectorAll("[data-viewas] button")]
    .find((b) => /Back to your admin view/.test(b.innerText))?.click());
  await wait(800);
  t.ck("Back takes the banner away", !(await page.$("[data-viewas]")));
  t.ck("and lands back on My account, where they left", !!(await page.$(".login-as-btn")));
  t.ck("nothing crashed", crashes.length === 0, crashes.join(" | "));

  // View as a CONTRACTOR seat. The request is still the admin's, so the set-up
  // card and the pack card have to name King of Kings, or they read Outerhome's
  // own company and show his documents as never added -- the report.
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Users")?.click());
  await wait(800);
  asked.length = 0;
  await page.evaluate(() => [...document.querySelectorAll(".user-row")].find((r) => /Adan Santiago/.test(r.innerText))
    ?.querySelector(".login-as-btn")?.click());
  await wait(2500);
  const seen = await page.evaluate(() => ({
    card: !!document.querySelector(".gs-card"),
    left: [...document.querySelectorAll(".gs-step")].filter((li) => !li.classList.contains("done"))
      .map((li) => li.querySelector("b")?.innerText.trim()),
    pack: document.querySelector(".cpack")?.innerText.replace(/\s+/g, " ") || "",
  }));
  t.ck("the contractor's dashboard is drawn (the pack card is there)", !!seen.pack, JSON.stringify(seen));
  t.ck("with nothing left, Get set up is not drawn at all", !seen.card, JSON.stringify(seen.left));
  t.ck("it asks about King of Kings' company", asked.includes("company:cmp_kok") && !asked.includes("company:null"), JSON.stringify(asked));
  t.ck("and King of Kings' Passport, not Outerhome's", asked.includes("passport:cmp_kok") && !asked.includes("passport:null"), JSON.stringify(asked));
  t.ck("his documents, license, UBI, crews and Passport read done",
    !seen.left.some((x) => /insurance|surety|W-9|license|UBI|crews|Passport/.test(x || "")), JSON.stringify(seen.left));
  t.ck("the pack card reads ready, not Not added", !/Not added/.test(seen.pack) && /Everything is on file/.test(seen.pack), seen.pack.slice(0, 300));
  // The Passport pane is King of Kings', read only, with none of the admin's own requests.
  asked.length = 0;
  await page.evaluate(() => [...document.querySelectorAll("nav button, .ss-nav button, button")]
    .find((b) => /^Passport/.test((b.innerText || "").trim()))?.click());
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$(".pp-edit .pp-url")) break; }
  const pp = await page.evaluate(() => ({ url: document.querySelector(".pp-edit .pp-url")?.innerText || "",
    ro: !!document.querySelector("[data-pp-readonly]"), save: [...document.querySelectorAll(".pp-edit button")].some((b) => /^(Save|Take it down|Publish my Passport)$/.test(b.innerText.trim())) }));
  t.ck("the Passport tab asks for King of Kings' Passport", asked.includes("passport:cmp_kok") && !asked.includes("passport:null"), JSON.stringify(asked));
  t.ck("and shows his address, not Outerhome's", /king-of-kings/.test(pp.url) && !/outerhome/.test(pp.url), pp.url);
  t.ck("read only: it says so and offers nothing that would write to Outerhome's", pp.ro && !pp.save, JSON.stringify(pp));
  await ctx.close();
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
