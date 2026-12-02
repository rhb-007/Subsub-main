// A SUBCONTRACTOR ACCOUNT'S "GET SET UP" CARD COVERS CREWS AND THE PASSPORT,
// AND THE COMPLIANCE PACK CARD SITS BESIDE IT.
//
// Asked for as a prompt to set the account up properly: add crews, finish
// filling out the Passport, publish it -- like the hiring account's card --
// plus the compliance pack check-off. The pack rows were already steps; the
// crews, the Passport's blanks and publishing were not, so a sub could tick
// every step and still hand out a QR code that opens nothing.
//
// What is pinned: each new step is drawn, its press lands where the work is,
// the Passport step NAMES what is blank, a finished item reads done, and a
// property manager (who is hired by nobody) gets none of it.
//
//   node --no-warnings scripts/sub-setup-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-subsetup-test");
const WEB = 5467, API = 9167;
const t = tally();

let KIND = "subcontractor";
let CREWS = [];
let PUBLISHED = false;
let DONE_REST = false;
const acct = () => ({
  id: "acc_pac", name: "Pacific apartment maintenance", subdomain: "pacific",
  kind: KIND, plan: "basic", billing: "monthly", useDefaultMark: true, theme: null,
  trades: ["plumbing"], logoKey: null, subscriptionStatus: "active",
  user: { id: "u_juan", name: "Juan Soto", email: "juan@pacific.test", role: "admin" },
});
const myCompany = () => ({
  companyId: "cmp_pac", company: "Pacific apartment maintenance", contact: "Juan Soto",
  email: "juan@pacific.test", phone: "2065550111", license: DONE_REST ? "PAC123" : "", ubi: "",
  city: "Seattle", state: "OR", zip: "97201",
  coverage: { mode: "cities", cities: ["Portland"], radii: [] },
  docs: { insurance: true, bond: DONE_REST, contract: false, w9: DONE_REST },
  findable: true, code: "cmp_own_acc_pac", openToHire: true, openAnswered: true,
  url: null, sharesSent: DONE_REST ? 1 : 0, crews: CREWS,
});
const passport = () => ({
  passport: { slug: "pacific-k7q2m", published: PUBLISHED, trades: ["plumbing"], about: "" },
  preview: { city: "Portland", state: "OR", area: "Portland", trades: ["plumbing"],
    license: null, insurance: true, w9: false, foundedYear: null, about: "" },
  photos: [], access: [], wallet: false, bbb: null,
});

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path) => {
  if (path === "/api/auth/me") return [200, { user: { id: "u_juan", name: "Juan Soto", email: "juan@pacific.test" },
    memberships: [{ accountId: "acc_pac", accountName: "Pacific apartment maintenance", subdomain: "pacific",
      kind: KIND, role: "admin", companyId: null, plan: "basic", billing: "monthly", theme: null,
      trades: ["plumbing"], logoKey: null, useDefaultMark: true }] }];
  if (path.startsWith("/api/account-by-subdomain/")) return [200, acct()];
  if (path === "/api/account") return [200, acct()];
  if (path === "/api/my-company") return KIND === "subcontractor" ? [200, myCompany()] : [409, { error: "not_hireable" }];
  if (path === "/api/my-passport") return KIND === "subcontractor" ? [200, passport()] : [409, { error: "not_hireable" }];
  if (path === "/api/account-users") return [200, [{ id: "u_juan", name: "Juan Soto", email: "juan@pacific.test",
    role: "admin", propertyIds: [], hasLogin: true, hasAvatar: false }]];
  if (["/api/subs", "/api/jobs", "/api/properties", "/api/invites", "/api/clients", "/api/visits",
    "/api/my-connect-requests", "/api/connect-requests", "/api/property-transfers", "/api/my-quotes",
    "/api/doc-shares", "/api/inspections", "/api/change-orders"].includes(path)) return [200, []];
  if (path === "/api/my-work") return [200, { work: [] }];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();

const card = (page) => page.evaluate(() => {
  const c = document.querySelector(".gs-card");
  if (!c) return null;
  return {
    steps: [...c.querySelectorAll(".gs-step")].map((li) => ({
      title: li.querySelector("b")?.innerText.trim(), done: li.classList.contains("done"),
      now: li.classList.contains("now"), text: li.innerText.replace(/\s+/g, " ") })),
    pack: !!document.querySelector(".cpack-rows"),
  };
});
const visit = async () => {
  const v = await visitApp(browser, { host: "pacific", webPort: WEB,
    seat: { userId: "u_juan", accountId: "acc_pac" }, viewport: { width: 1340, height: 1800 } });
  try { await v.page.evaluate(() => localStorage.removeItem("subsub.gs.acc_pac")); } catch { /* fresh */ }
  await wait(2800);
  return v;
};

try {
  console.log("\n-- a subcontractor with nothing set up --");
  let v = await visit();
  let c = await card(v.page);
  t.ck("the Get set up card is drawn", !!c, "");
  const titles = (c?.steps || []).map((s) => s.title);
  t.ck("it has Add your crews", titles.includes("Add your crews"), JSON.stringify(titles));
  t.ck("it has Finish your Passport", titles.includes("Finish your Passport"), JSON.stringify(titles));
  t.ck("it has Publish your Passport", titles.includes("Publish your Passport"), JSON.stringify(titles));
  t.ck("the compliance pack card is beside it", !!c?.pack, "");
  t.ck("and the pack rows are still steps",
    ["Add your certificate of insurance (COI)", "Add your surety bond", "Add your W-9"].every((x) => titles.includes(x)),
    JSON.stringify(titles));
  const ins = c?.steps.find((s) => /certificate of insurance/.test(s.title));
  t.ck("a document on file reads done", !!ins?.done, JSON.stringify(ins));

  await v.ctx.close();

  console.log("\n-- a crew in: Add your crews reads done --");
  CREWS = [{ id: "c1", name: "Crew A", members: [{ name: "Ana" }] }];
  v = await visit();
  c = await card(v.page);
  t.ck("with a crew, Add your crews reads done",
    !!c?.steps.find((s) => s.title === "Add your crews")?.done, JSON.stringify(c?.steps.map((s) => [s.title, s.done])));
  await v.ctx.close();

  console.log("\n-- everything before it done: the Passport step is current and names the blanks --");
  DONE_REST = true;
  v = await visit();
  c = await card(v.page);
  const ps = c?.steps.find((s) => s.title === "Finish your Passport");
  t.ck("Finish your Passport is the current step", !!ps?.now, JSON.stringify(c?.steps.map((s) => [s.title, s.now])));
  t.ck("it names what is blank", /the year you started/.test(ps?.text || "") && /photos of your work/.test(ps?.text || ""),
    ps?.text);
  t.ck("and does not name a document, which has its own row", !/w-9|certificate/i.test(ps?.text || ""), ps?.text);
  await v.page.evaluate(() => [...document.querySelectorAll(".gs-step.now .gs-acts button")]
    .find((b) => /Open Passport/.test(b.innerText))?.click());
  await wait(1500);
  const landed = await v.page.evaluate(() => ({
    tab: [...document.querySelectorAll(".acct-subtabs button, .acct-subtabs [role=tab]")]
      .find((b) => b.classList.contains("on") || b.getAttribute("aria-selected") === "true")?.innerText.trim() || "",
    text: (document.querySelector(".ss-main")?.innerText || "").slice(0, 3000) }));
  t.ck("Open Passport lands on the Passport half", /Passport/.test(landed.tab), JSON.stringify(landed.tab));
  await v.ctx.close();

  console.log("\n-- published: the publish step reads done --");
  PUBLISHED = true;
  v = await visit();
  c = await card(v.page);
  t.ck("Publish your Passport reads done",
    !!c?.steps.find((s) => s.title === "Publish your Passport")?.done, JSON.stringify(c?.steps.map((s) => [s.title, s.done])));
  t.ck("and nothing crashed", v.crashes.length === 0, JSON.stringify(v.crashes));
  await v.ctx.close();

  console.log("\n-- a property manager gets none of it --");
  KIND = "property_manager";
  v = await visit();
  c = await card(v.page);
  const pmTitles = (c?.steps || []).map((s) => s.title);
  t.ck("the PM's card is drawn", pmTitles.length > 0, JSON.stringify(pmTitles));
  t.ck("and has no crews or Passport steps",
    !pmTitles.some((x) => /crews|Passport/.test(x)), JSON.stringify(pmTitles));
  await v.ctx.close();
} finally {
  await browser.close().catch(() => {});
  web.close(); api.close();
}
t.done();
