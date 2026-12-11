// 121. CONTACT CHANNELS, DRAWN. CRM, Setup, Channels sets the call, text,
// WhatsApp and Messenger buttons and the hours; the Inbox answers a text or a
// message on the channel it came in on.
//
// What is pinned, against a stubbed API:
//
//   SETUP SAVES WHAT WAS TYPED: the numbers, the hours and the Page token go
//   out in one PUT, the token is never drawn back, and a number Twilio does
//   not know is said in words with a way to try again.
//
//   THE PREVIEW IS WHAT THE WEBSITE GETS: the buttons that are on, in the
//   order of the screenshot, under the line saying whether somebody is there.
//   Copy waits for the code tab, and the code is the two-line loader.
//
//   THE INBOX ANSWERS ON THE CHANNEL: a lead who texted gets Reply by text,
//   which posts to the reply route and draws what it sent; a WhatsApp past
//   its 24 hours is grayed with the reason.
//
//   node --no-warnings scripts/contact-channels-ui-test.mjs

import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp, serveApp, serveApi, launch, visitApp, tally, wait } from "./lib/stub-stack.mjs";
import { defaultChannelSettings, validChannelSettings, contactWidgetLoaderJs } from "../shared/contactchannels.js";

const app = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const OUT = join(app, "dist-channelsui-test");
const WEB = 5951, API = 9353;
const t = tally();

const GC = {
  id: "acc_gc", name: "Outerhome", subdomain: "outerhome", kind: "general_contractor", plan: "scale",
  billing: "monthly", useDefaultMark: true, theme: null, trades: [], logoKey: null,
  subscriptionStatus: "active", hostnameStatus: "active",
  user: { id: "u_admin", name: "Richard Braun", email: "rb@outerhome.test", role: "admin" },
};
const SEAT = { userId: "u_admin", accountId: "acc_gc", role: "admin" };
const puts = [], replies = [];
const SNIPPET = '<div data-subsub-contact></div>\n<script src="https://api.subsub.work/api/public/contact/outerhome.js" async></script>';
let STATE = { ready: true, twilioReady: true, metaReady: true, sealing: true, messengerTokenSet: false,
  webhooks: { twilio: "https://api.subsub.work/api/inbound/twilio", messenger: "https://api.subsub.work/api/inbound/messenger" },
  snippet: SNIPPET, settings: defaultChannelSettings(), textHook: { at: null, error: null } };

const now = new Date();
const ago = (h) => new Date(now.getTime() - h * 3600 * 1000).toISOString();
const LEAD = { id: "ld_txt", stage: "lead", firstName: "Dana", lastName: "Ruiz", phone: "2065550123", email: null,
  address: { street: "", city: "", state: "", zip: "" }, services: [], source: "text_message", notes: null, ownerId: null,
  createdAt: ago(3), updatedAt: ago(1), stageAt: ago(3), appointments: [], consent: null };
let MSGS = [
  { id: "m1", leadId: "ld_txt", channel: "text", direction: "inbound", body: "Can someone look at my roof?", to: "2065550123",
    status: "received", createdAt: ago(2), who: "Dana Ruiz", readAt: null },
  { id: "m2", leadId: "ld_txt", channel: "whatsapp", direction: "inbound", body: "Hola", to: "2065550123",
    status: "received", createdAt: ago(30), who: "Dana Ruiz", readAt: null },
];

const web = serveApp({ dir: OUT, port: WEB });
const api = serveApi({ port: API, routes: (path, method, body) => {
  if (path.startsWith("/api/account-by-subdomain/")) return [200, GC];
  if (path === "/api/account") return [200, GC];
  if (path === "/api/appointments" && method === "GET") return [200, { appointments: [], reps: [], team: [], crmReady: true, dealsReady: true }];
  if (path === "/api/sales-leads" && method === "GET") return [200, { leads: [LEAD], owners: [], sellingReady: true }];
  if (path === "/api/crm-library") return [200, { templates: [], sequences: [] }];
  if (path === "/api/crm-inbox") return [200, { messages: MSGS }];
  if (path === "/api/crm-channels" && method === "GET") return [200, STATE];
  if (path === "/api/crm-channels" && method === "PUT") {
    puts.push(body);
    const v = validChannelSettings(body.settings);
    if (!v.ok) return [400, { error: v.error, key: v.key }];
    STATE = { ...STATE, settings: v.value, messengerTokenSet: STATE.messengerTokenSet || !!body.messengerToken,
      textHook: v.value.text.on ? { at: null, error: "not_our_number" } : { at: null, error: null } };
    return [200, STATE];
  }
  if (path === "/api/sales-leads/ld_txt/messages" && method === "GET") {
    return [200, { messages: MSGS, consent: null, blocks: { email: "no_email", text: "no_text_consent", mail: "no_address" },
      replies: { text: { block: null, windowEndsAt: null }, whatsapp: { block: "window_closed", windowEndsAt: ago(6) } },
      canReply: true, accountName: "Outerhome" }];
  }
  if (path === "/api/sales-leads/ld_txt/channel-reply" && method === "POST") {
    replies.push(body);
    const m = { id: "m_out", leadId: "ld_txt", channel: body.channel, direction: "outbound", body: body.body, to: "2065550123",
      status: "sent", createdAt: new Date().toISOString(), sentByName: "Richard Braun", who: "Dana Ruiz" };
    MSGS = [m, ...MSGS];
    return [201, { message: m, sent: { ok: true } }];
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
  const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, val);
  el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  return true;
}, sel, v);

try {
  const { ctx, page, crashes } = await visitApp(browser, { host: "outerhome", webPort: WEB, seat: SEAT });
  await page.setViewport({ width: 1180, height: 1000 });
  for (let n = 0; n < 40; n++) { await wait(200); if (await page.$("[data-ws='crm']")) break; }
  await click(page, "[data-ws='crm']");
  for (let n = 0; n < 20; n++) { await wait(200); if (await page.$("[data-crm-nav='setup']")) break; }
  await click(page, "[data-crm-nav='setup']");
  await wait(300);
  t.ck("Setup has a Channels tab", await click(page, '[data-setup-tab="channels"]'));
  for (let n = 0; n < 20; n++) { await wait(150); if (await page.$("[data-crm-channels]")) break; }
  t.ck("it opens", !!(await page.$("[data-crm-channels]")));
  t.ck("with hours, the four channels and the website", (await page.$$("[data-ch-step]")).length === 6);
  t.ck("an account that never set them up has nothing for its website", !!(await page.$("[data-ch-none]")));

  console.log("\n-- setting them up --");
  await click(page, '[data-ch-on="call"]');
  await setVal(page, '[data-ch-number="call"]', "(253) 555-0199");
  await click(page, '[data-ch-on="text"]');
  await setVal(page, '[data-ch-number="text"]', "253-555-0100");
  await click(page, '[data-ch-on="messenger"]');
  await setVal(page, "[data-ch-page-id]", "777000");
  await setVal(page, "[data-ch-page-name]", "outerhome");
  await setVal(page, "[data-ch-token]", "EAAGpage");
  await click(page, "[data-ch-always]");
  await wait(200);
  const now1 = await page.evaluate(() => document.querySelector("[data-ch-now]")?.innerText || "");
  t.ck("the screen says what the website will say right now", /Available 24\/7\/365/.test(now1), now1);
  await click(page, "[data-ch-save]");
  await wait(500);
  const p = puts[0] || {};
  t.ck("Save sends the numbers, the hours and the token", p.settings?.text?.number === "253-555-0100" && p.settings?.call?.on
    && p.settings?.hours?.always === true && p.messengerToken === "EAAGpage", JSON.stringify(p).slice(0, 300));
  const after = await page.evaluate(() => ({
    token: document.querySelector("[data-ch-token]")?.value,
    ph: document.querySelector("[data-ch-token]")?.placeholder || "",
    hook: document.querySelector("[data-ch-hook-err]")?.innerText || "" }));
  t.ck("the token is not drawn back", after.token === "" && /Saved/.test(after.ph), JSON.stringify(after));
  t.ck("a number Twilio doesn't know is said in words, with a way to try again",
    /isn't on SubSub's Twilio account/.test(after.hook) && /Try again/.test(after.hook), after.hook);

  console.log("\n-- the website --");
  const frameOk = await page.evaluate(() => {
    const f = document.querySelector("[data-ch-preview]");
    const doc = f && f.contentDocument;
    if (!doc) return null;
    return { items: [...doc.querySelectorAll("[data-ssc]")].map((a) => a.dataset.ssc), status: doc.querySelector(".ssc-avail")?.textContent || "",
      hrefs: [...doc.querySelectorAll("[data-ssc]")].map((a) => a.getAttribute("href")) };
  });
  t.ck("the preview draws the buttons that are on, call first", frameOk?.items?.join() === "call,text,messenger", JSON.stringify(frameOk));
  t.ck("each opens what it says", frameOk?.hrefs?.[0] === "tel:+12535550199" && frameOk?.hrefs?.[1] === "sms:+12535550100"
    && frameOk?.hrefs?.[2] === "https://m.me/outerhome", JSON.stringify(frameOk?.hrefs));
  t.ck("under the line saying somebody is there", frameOk?.status === "Available 24/7/365", frameOk?.status);
  t.ck("Copy waits for the code tab", await page.evaluate(() => !!document.querySelector("[data-ch-copy]")?.disabled));
  await click(page, '[data-ch-tab="code"]');
  await wait(200);
  const code = await page.evaluate(() => document.querySelector("[data-ch-code]")?.innerText || "");
  t.ck("and the code is the two-line loader", code.includes('<div data-subsub-contact></div>') && code.includes("/api/public/contact/outerhome.js"), code);

  console.log("\n-- what goes in the module --");
  const opts = await page.evaluate(() => [...document.querySelectorAll("[data-ch-pick-opt]")].map((o) => ({ id: o.dataset.chPickOpt, on: o.querySelector("input").checked })));
  t.ck("a box for each channel that is on, all ticked", opts.map((o) => o.id).join() === "call,text,messenger" && opts.every((o) => o.on), JSON.stringify(opts));
  await click(page, '[data-ch-pick-opt="messenger"] input');
  await wait(200);
  const code2 = await page.evaluate(() => document.querySelector("[data-ch-code]")?.innerText || "");
  t.ck("unticking one writes the list into the code", code2.includes('data-channels="call,text"'), code2);
  await click(page, '[data-ch-tab="preview"]');
  await wait(300);
  const items2 = await page.evaluate(() => [...(document.querySelector("[data-ch-preview]")?.contentDocument?.querySelectorAll("[data-ssc]") || [])].map((a) => a.dataset.ssc).join());
  t.ck("and the preview leaves it out", items2 === "call,text", items2);
  await click(page, '[data-ch-pick-opt="text"] input');
  await wait(200);
  const lastOn = await page.evaluate(() => document.querySelector('[data-ch-pick-opt="call"] input')?.disabled);
  t.ck("the last one ticked cannot be unticked", lastOn === true);
  await click(page, '[data-ch-pick-opt="text"] input');
  await click(page, '[data-ch-pick-opt="messenger"] input');
  await wait(200);
  await click(page, '[data-ch-tab="code"]');
  await wait(200);
  const code3 = await page.evaluate(() => document.querySelector("[data-ch-code]")?.innerText || "");
  t.ck("ticking them all again writes no list", code3.includes("<div data-subsub-contact></div>"), code3);

  console.log("\n-- a button per channel --");
  const cards = await page.evaluate(() => [...document.querySelectorAll("[data-ch-btn]")].map((c) => {
    const d = c.querySelector("iframe")?.contentDocument;
    const a = d && d.querySelector("[data-ssb]");
    return { id: c.dataset.chBtn, code: c.querySelector("pre")?.innerText || "", href: a?.getAttribute("href"), label: a?.innerText.trim() };
  }));
  t.ck("one card for each channel that is on", cards.map((c) => c.id).join() === "call,text,messenger", JSON.stringify(cards.map((c) => c.id)));
  t.ck("each card's code is that channel's button", cards.every((c) => c.code.includes(`data-subsub-button="${c.id}"`) && c.code.includes("/api/public/contact/outerhome.js")), JSON.stringify(cards.map((c) => c.code)));
  const tx = cards.find((c) => c.id === "text");
  t.ck("and the preview button opens what it says", tx?.href === "sms:+12535550100" && tx?.label === "Text us", JSON.stringify(tx));
  t.ck("each card has its own Copy", !!(await page.$('[data-ch-btn-copy="messenger"]')));

  console.log("\n-- the script on somebody's website --");
  const live = validChannelSettings({ ...defaultChannelSettings(), hours: { always: true, tz: "America/Los_Angeles", days: defaultChannelSettings().hours.days },
    call: { on: true, number: "253-555-0199", afterHours: true }, text: { on: true, number: "253-555-0100" },
    messenger: { on: true, pageId: "123", username: "outerhome" }, whatsapp: { on: false, number: "" } }).value;
  const loader = contactWidgetLoaderJs(live);
  const site = await ctx.newPage();
  await site.setContent(`<!doctype html><html><head></head><body>
    <section id="a"><div data-subsub-contact data-channels="text,call"></div></section>
    <section id="b"><div id="subsub-contact"></div></section>
    <section id="c"><span data-subsub-button="text" data-color="#aa0000"></span></section>
    <section id="d"><span data-subsub-button="whatsapp"></span></section>
    <section id="e"><span data-subsub-button="call" data-style="outline"></span></section></body></html>`);
  await site.addScriptTag({ content: loader });
  await site.addScriptTag({ content: loader });
  await site.evaluate(() => { const x = document.createElement("section"); x.id = "f"; x.innerHTML = '<span data-subsub-button="messenger"></span>'; document.body.appendChild(x); });
  await wait(300);
  const got = await site.evaluate(() => {
    const ids = (sel) => [...document.querySelectorAll(sel + " [data-ssc]")].map((a) => a.dataset.ssc).join();
    const btn = (sel) => { const a = document.querySelector(sel + " [data-ssb]"); return a ? { id: a.dataset.ssb, bg: getComputedStyle(a).backgroundColor, cls: a.className } : null; };
    return { a: ids("#a"), b: ids("#b"), c: btn("#c"), d: document.querySelector("#d").innerHTML.trim(), e: btn("#e"), f: btn("#f"),
      styles: document.querySelectorAll("#subsub-contact-style").length, marks: document.querySelectorAll("#a .ssc-by svg").length };
  });
  t.ck("a module draws only the channels it lists, in the usual order", got.a === "call,text", got.a);
  t.ck("the old box with no list still draws every channel", got.b === "call,text,messenger", got.b);
  t.ck("a button draws its channel in the color it was given", got.c?.id === "text" && got.c?.bg === "rgb(170, 0, 0)", JSON.stringify(got.c));
  t.ck("a button for a channel that is off draws nothing", got.d === "", got.d);
  t.ck("an outlined button is outlined", /ssb-outline/.test(got.e?.cls || ""), JSON.stringify(got.e));
  t.ck("a button added after the page loaded is filled in", got.f?.id === "messenger", JSON.stringify(got.f));
  t.ck("loading it twice adds one stylesheet", got.styles === 1, String(got.styles));
  t.ck("the module still says Powered by SubSub", got.marks === 1, String(got.marks));
  await site.close();

  console.log("\n-- answering in the Inbox --");
  await click(page, '[data-crm-nav="inbox"]');
  for (let n = 0; n < 20; n++) { await wait(150); if (await page.$('[data-inbox-conv="ld_txt"]')) break; }
  t.ck("the texter is in the Inbox", !!(await page.$('[data-inbox-conv="ld_txt"]')));
  t.ck("WhatsApp and Messenger are kinds the Inbox filters by", !!(await page.$('[data-inbox-kind="whatsapp"]')) && !!(await page.$('[data-inbox-kind="messenger"]')));
  await click(page, '[data-inbox-conv="ld_txt"]');
  for (let n = 0; n < 20; n++) { await wait(150); if (await page.$("[data-reply-channel]")) break; }
  const btns = await page.evaluate(() => [...document.querySelectorAll("[data-reply-channel]")].map((b) => ({ ch: b.dataset.replyChannel, off: b.disabled, text: b.innerText.trim() })));
  t.ck("a reply button for each channel they wrote in on", btns.map((b) => b.ch).join() === "text,whatsapp", JSON.stringify(btns));
  t.ck("text is open", btns.find((b) => b.ch === "text")?.off === false);
  t.ck("WhatsApp past 24 hours is grayed", btns.find((b) => b.ch === "whatsapp")?.off === true);
  const why = await page.evaluate(() => document.querySelector('[data-reply-block="whatsapp"]')?.innerText || "");
  t.ck("and says why", /24 hours/.test(why), why);
  const thread = await page.evaluate(() => [...document.querySelectorAll("[data-lead-msg]")].map((m) => m.innerText.replace(/\s+/g, " ")).join(" | "));
  t.ck("their text is drawn as received", /\btext\b/i.test(thread) && /Received/.test(thread), thread.slice(0, 200));
  await click(page, '[data-reply-channel="text"]');
  await wait(200);
  await setVal(page, "[data-reply-body]", "Sure, how is Tuesday?");
  await click(page, "[data-send-reply]");
  await wait(500);
  t.ck("Send posts to the reply route on that channel", replies[0]?.channel === "text" && replies[0]?.body === "Sure, how is Tuesday?", JSON.stringify(replies));
  const sentNow = await page.evaluate(() => [...document.querySelectorAll('[data-lead-msg="m_out"]')].map((m) => m.innerText.replace(/\s+/g, " ")).join(""));
  t.ck("and draws what it sent", /Sure, how is Tuesday\?/.test(sentNow) && /Sent/.test(sentNow), sentNow);

  t.ck("nothing crashed", crashes.length === 0, crashes.join(" | "));
  await ctx.close();
} catch (err) {
  t.ck("the suite ran", false, String(err?.stack || err));
} finally {
  await browser.close();
  web.close(); api.close();
}
t.done();
