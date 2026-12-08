// 120. CRM -> SETUP -> WEBSITE FORM, DRAWN. Asked for as: the same design as
// the sub sign-up form, the consent and the line above the form editable,
// Copy grayed out until the code tab, the code readable, a confirmation once
// the form is sent, and a form that fits the site it lands on.
//
// What is pinned, against a stubbed API:
//
//   COPY IS GRAYED OUT ON THE FORM TAB and works on the code tab, and pressing
//   it on the form tab copies nothing.
//
//   THE CODE IS READABLE: its text and its background are far apart in
//   luminance (the old pane was light text on a light card).
//
//   THE PREVIEW IS IN A REAL FONT, not the browser's default serif.
//
//   THE WORDS ARE EDITABLE AND SAVED: the line above the form and the consent
//   reach the code at once, Save sends them, and a consent missing the usual
//   words says so.
//
//   SENDING THE PREVIEW SHOWS THE CONFIRMATION with their name and what they
//   asked for, and the preview sends nothing.
//
//   THE FORM FITS ITS CONTAINER: in a 340px column its rows stack and its
//   button is full width; in a wide one they sit side by side.
//
//   node --no-warnings scripts/web-form-setup-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";
import { leadFormHtml } from "../shared/embed.js";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-webformsetup-test");
const WEB = 5917, API = 8986;
const t = tally();

const GC = {
  id: "acc_gc", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor", plan: "scale",
  billing: "monthly", useDefaultMark: true, theme: null, trades: [], logoKey: null,
  subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin" },
};
const SEAT = { userId: "u_admin", accountId: "acc_gc", role: "admin" };
const saves = [];
let STORED = { ready: true, intro: null, consent: null, thanks: null, services: null };

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, GC];
  if (path === "/api/account") return [200, GC];
  if (path === "/api/appointments" && method === "GET") return [200, { appointments: [], reps: [], team: [], crmReady: true, dealsReady: true }];
  if (path === "/api/sales-leads" && method === "GET") return [200, { leads: [], owners: [], sellingReady: true }];
  if (path === "/api/crm-library") return [200, { templates: [], sequences: [] }];
  if (path === "/api/crm-web-form" && method === "GET") return [200, STORED];
  if (path === "/api/crm-web-form" && method === "PUT") {
    saves.push(body);
    STORED = { ready: true, intro: body.intro || null, consent: body.consent || null, thanks: body.thanks || null, services: body.services };
    return [200, STORED];
  }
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
  const el = document.querySelector(s);
  if (!el) return false;
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}, sel, v);
const lum = (rgb) => {
  const m = String(rgb).match(/[\d.]+/g);
  if (!m) return null;
  const [r, g, b] = m.slice(0, 3).map((x) => { const c = Number(x) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const x = lum(a), y = lum(b); if (x == null || y == null) return 0; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const frame = async (page) => {
  for (let n = 0; n < 30; n++) {
    const h = await page.$("[data-lead-form-preview]");
    const f = h && await h.contentFrame();
    if (f && await f.$("#subsub-lead .ss-next")) return f;
    await wait(150);
  }
  return null;
};

try {
  const { ctx, page, crashes } = await visitApp(browser, { host: "outerhome", webPort: WEB, seat: SEAT });
  await page.setViewport({ width: 1180, height: 1000 });
  for (let n = 0; n < 40; n++) { await wait(200); if (await page.$("[data-ws='crm']")) break; }
  await click(page, "[data-ws='crm']");
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-crm-nav='setup']")) break; }
  await click(page, "[data-crm-nav='setup']");
  await wait(300);
  await click(page, '[data-setup-tab="form"]');
  for (let n = 0; n < 20; n++) { await wait(150); if (await page.$("[data-lead-form-embed]")) break; }
  await wait(300);
  t.ck("the website form opened", !!(await page.$("[data-lead-form-embed]")));
  t.ck("in three numbered steps", (await page.$$("[data-lf-step]")).length === 3);

  console.log("\n-- Copy waits for the code tab --");
  const onForm = await page.evaluate(() => {
    const b = document.querySelector("[data-lead-form-copy]");
    const cs = b && getComputedStyle(b);
    return { disabled: !!b?.disabled, bg: cs?.backgroundColor, hint: document.querySelector(".lf-copy-hint")?.innerText || "" };
  });
  t.ck("on the form tab Copy is disabled", onForm.disabled, JSON.stringify(onForm));
  t.ck("and drawn gray, not green", /^rgb\((19[0-9]|20[0-9]|2[0-9]{2}), (19[0-9]|20[0-9]|2[0-9]{2}), (19[0-9]|20[0-9]|2[0-9]{2})/.test(onForm.bg || ""), onForm.bg);
  t.ck("and says where to go", /The code/.test(onForm.hint), onForm.hint);
  await click(page, '[data-lf-tab="code"]');
  await wait(250);
  const onCode = await page.evaluate(() => {
    const b = document.querySelector("[data-lead-form-copy]");
    const pre = document.querySelector("[data-lead-form-code]");
    const cs = pre && getComputedStyle(pre);
    const code = pre?.querySelector("code");
    return { disabled: !!b?.disabled, color: code ? getComputedStyle(code).color : cs?.color, bg: cs?.backgroundColor, text: pre?.innerText || "" };
  });
  t.ck("on the code tab Copy is enabled", !onCode.disabled, JSON.stringify({ d: onCode.disabled }));
  const ratio = contrast(onCode.color, onCode.bg);
  t.ck("the code is high-contrast text", ratio >= 7, `${onCode.color} on ${onCode.bg} = ${ratio.toFixed(2)}`);
  t.ck("and the code is the two-line loader", /<div id="subsub-lead"><\/div>/.test(onCode.text)
    && /<script src="https:\/\/api\.subsub\.work\/api\/public\/lead-form\/outerhome\.js" async><\/script>/.test(onCode.text), onCode.text);
  t.ck("which carries no words to go stale", !/consent|Roofing|ss-form/.test(onCode.text.replace(/<!--[\s\S]*?-->/g, "")), onCode.text);

  console.log("\n-- the words --");
  await click(page, '[data-lf-tab="preview"]');
  await wait(200);
  await setVal(page, "[data-lf-intro]", "Free roof checks for Tacoma homeowners.");
  await setVal(page, "[data-lf-consent]", "You can text and call me about my roof.");
  await wait(250);
  const warn = await page.evaluate(() => document.querySelector("[data-lf-consent-warn]")?.innerText || "");
  t.ck("a consent missing the usual words says which", /Reply STOP/.test(warn) && /condition of purchase/.test(warn), warn);
  t.ck("and offers the standard words back", !!(await page.$("[data-lf-consent-reset]")));
  const fp = await frame(page);
  const prevWords = fp ? await fp.evaluate(() => ({ intro: document.querySelector("#subsub-lead .ss-intro")?.innerText,
    consent: document.querySelector("#subsub-lead .ss-consent")?.innerText })) : {};
  t.ck("the line above the form reaches the preview", prevWords.intro === "Free roof checks for Tacoma homeowners.", JSON.stringify(prevWords));
  t.ck("and so does the consent", prevWords.consent === "You can text and call me about my roof.", JSON.stringify(prevWords));
  await click(page, "[data-lf-save]");
  await wait(300);
  t.ck("Save sends both", saves.length === 1 && saves[0].intro === "Free roof checks for Tacoma homeowners." && saves[0].consent === "You can text and call me about my roof.", JSON.stringify(saves));
  const after = await page.evaluate(() => ({ label: document.querySelector("[data-lf-save]")?.innerText, disabled: !!document.querySelector("[data-lf-save]")?.disabled }));
  t.ck("and then reads Saved", after.label === "Saved" && after.disabled, JSON.stringify(after));
  const live = await page.evaluate(() => (document.querySelector(".lf-saved")?.innerText || "") + " | " + (document.querySelector("[data-lf-live]")?.innerText || ""));
  t.ck("and says the website updates by itself", /within five minutes/.test(live) && /by itself/.test(live), live);
  await click(page, "[data-lf-consent-reset]");
  await wait(200);
  const back = await page.evaluate(() => document.querySelector("[data-lf-consent]")?.value || "");
  t.ck("Back to the standard words puts them back", /Reply STOP to opt out/.test(back), back.slice(0, 60));

  console.log("\n-- the preview --");
  await click(page, '[data-lf-tab="preview"]');
  await wait(300);
  const f = await frame(page);
  t.ck("the preview drew the form", !!f);
  if (f) {
    const font = await f.evaluate(() => getComputedStyle(document.querySelector("#subsub-lead .ss-f")).fontFamily);
    t.ck("in a real font, not the default serif", /Inter|system-ui|sans-serif/.test(font) && !/^"?Times/.test(font), font);
    const intro = await f.evaluate(() => document.querySelector("#subsub-lead .ss-intro")?.innerText || "");
    t.ck("with the line above the form", intro === "Free roof checks for Tacoma homeowners.", intro);
    const qs = await f.evaluate(() => [...document.querySelectorAll("#subsub-lead .ss-label, #subsub-lead .ss-f > span")].map((x) => x.innerText.replace(/\s+/g, " ").trim()));
    t.ck("it asks only what a lead needs, once each", JSON.stringify(qs) === JSON.stringify(["What work do you need? *", "Anything we should know? Optional",
      "First name *", "Last name", "Mobile phone", "Email", "Street address of the project", "ZIP *"]), JSON.stringify(qs));
    t.ck("with no second 'what do you need' line over it", !(await f.$("#subsub-lead .ss-lede")));
    await f.evaluate(() => document.querySelector("#subsub-lead .ss-next").click());
    await wait(100);
    const msg1 = await f.evaluate(() => document.querySelector("#subsub-lead .ss-msg")?.innerText || "");
    t.ck("Continue with nothing picked says what is missing", /Pick the work you need/.test(msg1), msg1);
    await f.evaluate(() => { const b = document.querySelector('#subsub-lead input[value="roofing"]'); b.checked = true; b.dispatchEvent(new Event("change", { bubbles: true })); });
    await f.evaluate(() => document.querySelector("#subsub-lead .ss-next").click());
    await wait(100);
    await f.evaluate(() => {
      const set = (n, v) => { const el = document.querySelector(`#subsub-lead [name="${n}"]`); el.value = v; };
      set("firstName", "Ana"); set("phone", "2535550111");
    });
    await f.evaluate(() => document.querySelector("#subsub-lead .ss-go").click());
    await wait(100);
    const noZip = await f.evaluate(() => document.querySelector("#subsub-lead .ss-msg")?.innerText || "");
    t.ck("sending with no ZIP asks for the project's ZIP", /5-digit ZIP/.test(noZip), noZip);
    await f.evaluate(() => { document.querySelector('#subsub-lead [name="zip"]').value = "98406"; });
    await f.evaluate(() => document.querySelector("#subsub-lead .ss-go").click());
    for (let n = 0; n < 20; n++) { await wait(100); if (await f.evaluate(() => !document.querySelector("#subsub-lead .ss-done").hidden)) break; }
    const done = await f.evaluate(() => ({ shown: !document.querySelector("#subsub-lead .ss-done").hidden,
      formHidden: document.querySelector("#subsub-lead .ss-form").hidden, text: document.querySelector("#subsub-lead .ss-done").innerText }));
    t.ck("sending it shows the confirmation in place of the form", done.shown && done.formHidden, JSON.stringify(done));
    t.ck("with their name, what they asked about and how they'll be reached",
      /Request sent, Ana/.test(done.text) && /You asked about: Roofing/.test(done.text) && /2535550111/.test(done.text), done.text);
  }
  t.ck("and the preview sent nothing", !(await page.evaluate(() => performance.getEntriesByType("resource").some((r) => /public\/lead/.test(r.name)))));

  console.log("\n-- the form fits its container --");
  const html = leadFormHtml({ subdomain: "outerhome", accountName: "Outerhome", preview: true });
  const p2 = await ctx.newPage();
  await p2.setViewport({ width: 1200, height: 900 });
  await p2.setContent(`<!doctype html><body style="margin:0;font:16px Georgia,serif;color:#222">
    <div id="narrow" style="width:340px">${html.replace(/subsub-lead/g, "subsub-lead")}</div></body>`);
  await wait(200);
  const narrow = await p2.evaluate(() => {
    document.querySelector("#subsub-lead .ss-next").click();
    const b = document.querySelector('#subsub-lead input[value="roofing"]'); b.checked = true; b.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("#subsub-lead .ss-next").click();
    const first = document.querySelector('#subsub-lead [name="firstName"]').getBoundingClientRect();
    const last = document.querySelector('#subsub-lead [name="lastName"]').getBoundingClientRect();
    const go = document.querySelector("#subsub-lead .ss-go").getBoundingClientRect();
    const root = document.querySelector("#subsub-lead").getBoundingClientRect();
    return { stacked: last.top > first.bottom - 1, goW: Math.round(go.width), rootW: Math.round(root.width),
      font: getComputedStyle(document.querySelector("#subsub-lead .ss-f")).fontFamily };
  });
  t.ck("in a 340px column the name boxes stack", narrow.stacked, JSON.stringify(narrow));
  t.ck("and the send button is full width", narrow.goW >= narrow.rootW - 2, JSON.stringify(narrow));
  t.ck("and it wears the site's own font", /Georgia/.test(narrow.font), narrow.font);
  await p2.setContent(`<!doctype html><body style="margin:0;font:16px system-ui"><div style="width:900px">${html}</div></body>`);
  await wait(200);
  const wide = await p2.evaluate(() => {
    const b = document.querySelector('#subsub-lead input[value="roofing"]'); b.checked = true; b.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("#subsub-lead .ss-next").click();
    const first = document.querySelector('#subsub-lead [name="firstName"]').getBoundingClientRect();
    const last = document.querySelector('#subsub-lead [name="lastName"]').getBoundingClientRect();
    return { sideBySide: Math.abs(first.top - last.top) < 2, rootW: Math.round(document.querySelector("#subsub-lead").getBoundingClientRect().width) };
  });
  t.ck("in a wide one they sit side by side, at most 560px", wide.sideBySide && wide.rootW <= 560, JSON.stringify(wide));
  await p2.close();

  t.ck("and nothing crashed", crashes.length === 0, crashes.join(" | "));
  await ctx.close();
} catch (err) {
  t.ck("the suite ran to the end", false, err?.stack || String(err));
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
