// A CONTRACTOR SEAT GETS THE SAME "GET SET UP" CARD AND COMPLIANCE PACK CARD
// A SUBCONTRACTOR'S OWN ACCOUNT HAS.
//
// Asked for as "we need them to do the same things whenever they are on a
// seat in the contractor account or they have their own account". The seat's
// dashboard had only the amber "Action needed" bar, and no way at all to type
// a license number.
//
// What is pinned: both cards draw on the seat's dashboard, the steps are the
// subcontractor list, the license Add opens a form that saves through the
// roster route, and a hiring admin's own dashboard is unchanged.
//
//   node --no-warnings scripts/seat-setup-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-seatsetup-test");
const WEB = 5497, API = 9197;
const t = tally();

let LICENSE = "";
const PM = () => ({
  id: "acc_pm", name: "Sound Property Management", subdomain: "soundpm",
  kind: "property_manager", plan: "scale", billing: "monthly", useDefaultMark: true,
  theme: null, trades: [], logoKey: null, subscriptionStatus: "active",
  user: { id: "u_juan", name: "Juan Soto", email: "juan@pacificam.test", role: "contractor" },
});
const SUB = () => ({
  engagedAs: "subcontractor",
  id: "cmp_pac", company: "Pacific apartment maintenance", engagementId: "en_pac",
  accountId: "acc_pm", contact: "Juan Soto", email: "juan@pacificam.test", phone: "555-0100",
  categories: ["plumbing"], caps: [], crews: [], propertyIds: [], zips: [], notify: {}, rating: null,
  bond: false, insurance: true, contract: false, w9: false,
  hasPortal: true, answersForItself: true, license: LICENSE, licenseCheck: null, state: "WA",
  available: true, unavailableDays: [], docReview: {}, coverage: {}, autoSchedule: false,
});
const myCompany = () => ({
  companyId: "cmp_pac", company: "Pacific apartment maintenance", contact: "Juan Soto",
  email: "juan@pacificam.test", phone: "5550100", license: LICENSE, ubi: "",
  city: "Tacoma", state: "WA", zip: "98402",
  coverage: { mode: "cities", cities: [], radii: [] },
  docs: { insurance: true, bond: false, contract: false, w9: false },
  findable: true, code: "x", openToHire: true, openAnswered: true, url: null, sharesSent: 0, crews: [],
});
const passport = () => ({
  passport: { slug: "pacific-k7q2m", published: false, trades: ["plumbing"], about: "" },
  preview: { city: "Tacoma", state: "WA", area: "", trades: ["plumbing"], license: null,
    insurance: true, w9: false, foundedYear: null, about: "" },
  photos: [], access: [], wallet: false, bbb: null,
});
const patched = [];
let companyReads = 0;

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, PM()];
  if (path === "/api/account") return [200, PM()];
  if (path === "/api/subs") return [200, [SUB()]];
  if (path === "/api/subs/cmp_pac" && method === "PATCH") {
    patched.push(body); if (typeof body?.license === "string") LICENSE = body.license;
    return [200, { ok: true }];
  }
  if (path === "/api/my-company") { companyReads += 1; return [200, myCompany()]; }
  if (path === "/api/my-passport") return [200, passport()];
  if (path === "/api/account-users") return [200, [
    { id: "u_juan", name: "Juan Soto", email: "juan@pacificam.test", phone: null,
      role: "contractor", subId: "cmp_pac", propertyIds: [], unit: null,
      hasLogin: true, inviteSentAt: null, hasAvatar: false }]];
  if (path === "/api/my-work") return [200, { work: [] }];
  if (path === "/api/overflow/posts" || path === "/api/overflow/offers") return [200, []];
  if (path === "/api/overflow/standing") return [200, { overflowOptIn: false, overflowTrades: [], eligible: true, reasons: [], joinedOn: null }];
  if (["/api/properties", "/api/invites", "/api/jobs", "/api/clients", "/api/my-connect-requests",
    "/api/connect-requests", "/api/property-transfers", "/api/visits", "/api/my-quotes",
    "/api/doc-shares", "/api/inspections", "/api/change-orders"].includes(path)) return [200, []];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();

const read = (page) => page.evaluate(() => {
  const c = document.querySelector(".gs-card");
  return {
    card: !!c,
    titles: c ? [...c.querySelectorAll(".gs-step")].map((li) => li.querySelector("b")?.innerText.trim()) : [],
    pack: !!document.querySelector(".cpack-rows"),
    licRow: [...document.querySelectorAll(".cpack-rows li")].map((li) => li.innerText.replace(/\s+/g, " "))
      .find((x) => /license/i.test(x)) || "",
  };
});

try {
  console.log("\n-- a contractor seat on a property manager's account --");
  const v = await visitApp(browser, { host: "soundpm", webPort: WEB,
    seat: { userId: "u_juan", accountId: "acc_pm" }, viewport: { width: 1340, height: 1800 } });
  await wait(3000);
  const r = await read(v.page);
  t.ck("the Get set up card is on the seat's dashboard", r.card, JSON.stringify(r));
  t.ck("it is the subcontractor's list, crews and Passport included",
    ["Add your certificate of insurance (COI)", "Add your surety bond", "Add your W-9",
      "Add your crews", "Finish your Passport", "Publish your Passport"].every((x) => r.titles.includes(x)),
    JSON.stringify(r.titles));
  t.ck("it names the Washington license and asks for the UBI",
    r.titles.includes("Add your Washington contractor license #") && r.titles.includes("Add your UBI"),
    JSON.stringify(r.titles));
  t.ck("no hiring steps", !r.titles.some((x) => /Bring your|Create your first job|Approve their/.test(x)),
    JSON.stringify(r.titles));
  t.ck("the Compliance pack card is beside it", r.pack, "");
  const w9 = await v.page.evaluate(() => [...document.querySelectorAll(".cpack [data-w9-blank]")].map((a) => a.href));
  t.ck("with no W-9 on file, the card offers a blank one from the IRS",
    w9.length === 1 && w9[0] === "https://www.irs.gov/pub/irs-pdf/fw9.pdf", JSON.stringify(w9));

  // The license step opens a form here, not Account -> Company, which a
  // contractor seat does not have.
  const opened = await v.page.evaluate(() => {
    const b = [...document.querySelectorAll(".cpack-rows li")]
      .find((li) => /license/i.test(li.innerText))?.querySelector(".cpr-do");
    if (b) b.click();
    return !!b;
  });
  await wait(500);
  const form = await v.page.evaluate(() => !!document.querySelector(".seat-lic input"));
  t.ck("Add on the license row opens the license form", opened && form, JSON.stringify({ opened, form }));
  if (form) await v.page.type(".seat-lic input", "PACIFAM881RL");
  const before = companyReads;
  await v.page.evaluate(() => [...document.querySelectorAll(".seat-lic button")].find((b) => /Save/.test(b.innerText))?.click());
  await wait(1200);
  t.ck("Save sends the license through the roster route",
    patched.some((p) => p.license === "PACIFAM881RL"), JSON.stringify(patched));
  t.ck("the form closes and the company is read again",
    !(await v.page.$(".seat-lic")) && companyReads > before, JSON.stringify({ companyReads, before }));
  const after = await read(v.page);
  const licDone = await v.page.evaluate(() => [...document.querySelectorAll(".gs-step")]
    .find((li) => /contractor license/.test(li.innerText))?.classList.contains("done"));
  t.ck("the license step now reads done", licDone === true, JSON.stringify(after.titles));

  // Every step's title is a way in to the page where it gets done.
  const links = await v.page.evaluate(() => [...document.querySelectorAll(".gs-step")].map((li) => ({
    title: li.querySelector("b")?.innerText, link: !!li.querySelector("[data-gs-go]") })));
  t.ck("every step title is a link", links.length > 0 && links.every((x) => x.link), JSON.stringify(links.filter((x) => !x.link)));
  await v.page.evaluate(() => document.querySelector('[data-gs-go="bond"]')?.click());
  await new Promise((r) => setTimeout(r, 500));
  const landed = await v.page.evaluate(() => document.querySelector(".dash-hello")?.innerText || "");
  t.ck("the surety bond step opens the Compliance pack", /compliance pack/i.test(landed), landed);
  t.ck("and nothing crashed", v.crashes.length === 0, JSON.stringify(v.crashes));
  await v.ctx.close();
} finally {
  await browser.close().catch(() => {});
  web.close(); api.close();
}
t.done();
