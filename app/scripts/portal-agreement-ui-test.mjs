// The agreement email lands a contractor seat on the Compliance pack with the
// Agreements section, and the standard agreement can be read and signed there.
//
// Reported: "the link in the signing invitation opens the Compliance pack, but
// the agreement section only lets them upload a signed copy, not sign the
// standard SubSub agreement." The portal's pack carried a generic "Signed
// subcontractor agreement" upload row and no Agreements section at all; the
// signing screen lived only on a subcontractor account's own pack.
//
//   node --no-warnings scripts/portal-agreement-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-portalagr-test");
const WEB = 5528, API = 9528;
const t = tally();

const GC = () => ({
  id: "acc_out", name: "Outerhome", subdomain: "outerhome",
  kind: "general_contractor", plan: "scale", billing: "monthly", useDefaultMark: true,
  theme: null, trades: [], logoKey: null, subscriptionStatus: "active",
  user: { id: "u_alex", name: "Alex Burd", email: "alex@burd.test", role: "contractor" },
});
const SUB = () => ({
  engagedAs: "subcontractor", id: "cmp_ab", company: "Alexburd llc", engagementId: "en_ab",
  accountId: "acc_out", contact: "Alex Burd", email: "alex@burd.test", phone: "555-0100",
  categories: ["roofing"], caps: [], crews: [], propertyIds: [], zips: [], notify: {}, rating: null,
  bond: true, insurance: true, contract: false, w9: true,
  hasPortal: true, answersForItself: true, license: "", licenseCheck: null, state: "WA",
  available: true, unavailableDays: [], docReview: {}, coverage: {}, autoSchedule: false,
});
let signed = null;
let signedTitle = null;
const agreements = () => [{
  id: "agr_out", accountId: "acc_out", companyId: "cmp_ab", source: "subsub_standard",
  status: signed ? "signed" : "sent", waitingOn: signed ? "hiring_countersign" : "sub_sign", inForce: false,
  accountName: "Outerhome", parties: { hiring: { name: "Outerhome" }, sub: { name: "Alexburd llc" } },
  signedAt: signed ? "2026-12-12 10:00:00" : null, signedByName: signed,
  document: { title: "SubSub Standard Subcontractor Agreement", partyTerms: { hiring: "Contractor", hired: "Subcontractor" },
    sections: [{ id: "parties", heading: "1. Parties", paragraphs: ["Outerhome hires Alexburd llc."] }] },
}];

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, GC()];
  if (path === "/api/account") return [200, GC()];
  if (path === "/api/subs") return [200, [SUB()]];
  if (path === "/api/my-agreements") return [200, agreements()];
  if (path === "/api/my-agreements/agr_out/sign" && method === "POST") { signed = body?.typedName; signedTitle = body?.title; return [200, { ok: true }]; }
  if (path === "/api/account-users") return [200, [
    { id: "u_alex", name: "Alex Burd", email: "alex@burd.test", phone: null, role: "contractor", subId: "cmp_ab",
      propertyIds: [], unit: null, hasLogin: true, inviteSentAt: null, hasAvatar: false }]];
  if (path === "/api/my-work") return [200, { work: [] }];
  if (path === "/api/overflow/posts" || path === "/api/overflow/offers") return [200, []];
  if (path === "/api/overflow/standing") return [200, { overflowOptIn: false, overflowTrades: [], eligible: true, reasons: [], joinedOn: null }];
  if (["/api/properties", "/api/invites", "/api/jobs", "/api/clients", "/api/my-connect-requests",
    "/api/connect-requests", "/api/property-transfers", "/api/visits", "/api/my-quotes", "/api/my-waivers",
    "/api/doc-shares", "/api/inspections", "/api/change-orders", "/api/my-events"].includes(path)) return [200, []];
  return undefined;
} });

console.log("\n-- building --");
buildApp({ outDir: OUT, apiPort: API });
const browser = await launch();

try {
  console.log("\n-- the agreement email's link, as a contractor seat --");
  const v = await visitApp(browser, { host: "outerhome", webPort: WEB, path: "/?open=agreement",
    seat: { userId: "u_alex", accountId: "acc_out" }, viewport: { width: 1280, height: 1100 } });
  let seen = null;
  for (let n = 0; n < 30; n++) {
    await wait(250);
    seen = await v.page.evaluate(() => ({
      head: [...document.querySelectorAll(".dash-hello h2")].map((h) => h.innerText).join("|") || "",
      panel: !!document.querySelector("[data-my-agreements]"),
      sign: [...document.querySelectorAll("[data-my-agreements] button")].some((b) => /Read and sign/.test(b.innerText)),
      rows: [...document.querySelectorAll(".doc-manage-row .dm-label")].map((b) => b.innerText.trim()),
      url: location.search,
    }));
    if (seen.panel) break;
  }
  t.ck("it opens the Compliance pack", /Compliance pack/.test(seen.head), JSON.stringify(seen));
  t.ck("with the Agreements section on it", seen.panel === true);
  t.ck("and Read and sign for the standard agreement", seen.sign === true);
  t.ck("the document rows are drawn, so the next check can fail", seen.rows.length === 3, JSON.stringify(seen.rows));
  t.ck("and no generic agreement upload row in its place",
    !seen.rows.some((x) => /subcontractor agreement/i.test(x)), JSON.stringify(seen.rows));
  t.ck("the link is taken off the address", seen.url === "", seen.url);

  await v.page.evaluate(() => [...document.querySelectorAll("[data-my-agreements] button")].find((b) => /Read and sign/.test(b.innerText))?.click());
  await wait(500);
  const modal = await v.page.evaluate(() => ({
    doc: !!document.querySelector(".modal .agr-doc"),
    sigs: document.querySelectorAll(".modal .agr-sigs .agr-sig").length,
    input: !!document.querySelector(".modal .agr-sign input"),
  }));
  t.ck("the agreement opens, with both signature blocks", modal.doc && modal.sigs === 2, JSON.stringify(modal));
  t.ck("and a box to sign it", modal.input === true);
  // Each signature block carries a Name, a Title and a Signed line under the
  // signature itself.
  t.ck("each signature block has a name, title and date line",
    await v.page.evaluate(() => [...document.querySelectorAll(".modal .agr-sig")].every((b) =>
      b.querySelector("[data-sig-typed]") && b.querySelector("[data-sig-title]") && b.querySelector("[data-sig-at]"))));
  await v.page.type(".modal .agr-sign input", "Alex Burd");
  await wait(200);
  // A TITLE IS REQUIRED: with the name typed and no title, Sign stays off.
  t.ck("with no title, Sign is still off",
    await v.page.evaluate(() => [...document.querySelectorAll(".modal button")].find((b) => /^Sign agreement/.test(b.innerText.trim()))?.disabled === true));
  await v.page.type('.modal [data-sign-title="sub"]', "Owner");
  await wait(200);
  await v.page.evaluate(() => [...document.querySelectorAll(".modal button")].find((b) => /^Sign/.test(b.innerText.trim()) && !b.disabled)?.click());
  for (let n = 0; n < 30 && !signed; n++) await wait(150);
  t.ck("signing sends their typed name", signed === "Alex Burd", String(signed));
  t.ck("and their title", signedTitle === "Owner", String(signedTitle));
  t.ck("nothing crashed", v.crashes.length === 0, v.crashes.join(" | "));
  await v.ctx.close();
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
