// 121. CONTACT CHANNELS: A CALL, A TEXT, MESSENGER AND WHATSAPP ON THE
// ACCOUNT'S WEBSITE, ANSWERED FROM THE CRM INBOX.
//
// What is pinned:
//
//   SAVING A TEXT NUMBER POINTS IT AT SUBSUB, through Twilio's own API, and a
//   number SubSub's Twilio account does not own is said by name rather than
//   saved to receive nothing. One number or Page answers for one account.
//
//   A TEXT ARRIVES ONLY WITH TWILIO'S SIGNATURE, computed here independently
//   (the SDK's rule: the URL, then every parameter sorted by name). It makes a
//   lead the first time, lands on the same lead after that, is recorded once
//   however often Twilio delivers it, and tells the office.
//
//   OUTSIDE THE HOURS IT ANSWERS ONCE, from the account's own number, and not
//   again inside the quiet window. Inside the hours it does not answer.
//
//   A REPLY GOES OUT ON THE CHANNEL THEY WROTE IN ON, from the account's
//   number or Page. STOP ends it, WhatsApp and Messenger close after 24 hours,
//   and Do not contact refuses it.
//
//   MESSENGER takes Meta's verify handshake and its signature, names the lead
//   from the Page's profile lookup, and replies as a RESPONSE.
//
//   THE WEBSITE SCRIPT draws only what is switched on.
//
//   node --no-warnings scripts/contact-channels-test.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { makeD1, makeR2, freshDb } from "./lib/d1-sqlite.mjs";
import { runCheck } from "./lib/check-sql.mjs";
import { validChannelSettings, isOpenAt, availabilityText, nextOpenText, parseTwilioInbound, parseMessengerWebhook,
  replyBlock, contactWidgetItems, contactWidgetLoaderJs } from "../shared/contactchannels.js";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };

const { default: worker } = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");

const OUR_NUMBERS = new Set(["+12535550100", "+12535550101"]);
const calls = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  const method = init.method || "GET";
  const body = String(init.body || "");
  calls.push({ url, method, body });
  if (url.includes("mail.test")) return Response.json({ id: "em_" + calls.length });
  if (url.startsWith("https://twilio.test")) {
    if (/IncomingPhoneNumbers\.json\?/.test(url)) {
      const n = new URL(url).searchParams.get("PhoneNumber");
      return Response.json({ incoming_phone_numbers: OUR_NUMBERS.has(n) ? [{ sid: "PN" + n.slice(-4), phone_number: n, sms_url: "" }] : [] });
    }
    if (/IncomingPhoneNumbers\/PN\d+\.json$/.test(url)) return Response.json({ sid: "PN1" });
    if (/Messages\.json$/.test(url)) return Response.json({ sid: "SM" + calls.length }, { status: 201 });
  }
  if (url.startsWith("https://graph.test")) {
    if (url.includes("/me/messages")) return Response.json({ recipient_id: "1", message_id: "m_" + calls.length });
    if (/\/\d+\?fields=/.test(url)) return Response.json({ first_name: "Fay", last_name: "Book" });
  }
  return Response.json({});
};

const SECRET_KEY = "k".repeat(48);
const seed = ({ basic = false } = {}) => {
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO accounts(id,name,kind,subdomain,plan) VALUES
      ('acc_gc','Outerhome','general_contractor','outerhome','${basic ? "basic" : "scale"}'),
      ('acc_gc2','Ridge Roofing','general_contractor','ridge','scale');
    INSERT INTO users(id,name,email) VALUES
      ('u_admin','Richard Braun','rb@outerhome.test'),
      ('u_cc','Cara Call','cara@outerhome.test'),
      ('u_sm','Sam Seller','sam@outerhome.test'),
      ('u_r','Rae Ridge','rae@ridge.test');
    INSERT INTO memberships(id,user_id,account_id,role) VALUES
      ('m_admin','u_admin','acc_gc','admin'),
      ('m_cc','u_cc','acc_gc','callcenter'),
      ('m_sm','u_sm','acc_gc','sales'),
      ('m_r','u_r','acc_gc2','admin');
  `);
  return { db, env: { DB: makeD1(db), FILES: makeR2(), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <hello@subsub.work>",
    RESEND_API_BASE: "https://mail.test", TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "tw_token",
    TWILIO_API_BASE: "https://twilio.test", META_APP_SECRET: "meta_secret", META_VERIFY_TOKEN: "verify_me",
    META_API_BASE: "https://graph.test", INTEGRATION_SECRET_KEY: SECRET_KEY } };
};

const call = (env, path, { method = "GET", body, who = "u_admin", acct = "acc_gc" } = {}) => worker.fetch(
  new Request(`https://api.subsub.work${path}`, {
    method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json", "X-User-Id": who, "X-Account-Id": acct },
  }), env);
const json = async (r) => [r.status, await r.json().catch(() => ({}))];

// Twilio's rule, written here from the SDK independently of the Worker.
const twilioSign = (token, url, params) => createHmac("sha1", token)
  .update(Object.keys(params).sort().reduce((a, k) => a + k + params[k], url)).digest("base64");
const HOOK = "https://api.subsub.work/api/inbound/twilio";
const twilioPost = (env, params, { sig } = {}) => worker.fetch(new Request(HOOK, {
  method: "POST", body: new URLSearchParams(params).toString(),
  headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": sig ?? twilioSign("tw_token", HOOK, params) },
}), env);
const metaPost = (env, payload, { sig } = {}) => {
  const raw = JSON.stringify(payload);
  return worker.fetch(new Request("https://api.subsub.work/api/inbound/messenger", {
    method: "POST", body: raw,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig ?? `sha256=${createHmac("sha256", "meta_secret").update(raw).digest("hex")}` },
  }), env);
};

const CLOSED = { always: false, tz: "America/Los_Angeles", days: { sun: null, mon: null, tue: null, wed: null, thu: null, fri: null, sat: null } };
const settings = (over = {}) => ({
  hours: CLOSED, call: { on: true, number: "(253) 555-0199", afterHours: true },
  text: { on: true, number: "253-555-0100" }, whatsapp: { on: true, number: "2535550101" },
  messenger: { on: true, pageId: "777000", pageName: "outerhome" }, away: { on: true, message: "We're away, back soon." },
  ...over,
});

// ---------------------------------------------------------------------------
console.log("\nthe rules");
{
  const v = validChannelSettings(settings());
  ck("settings check out", v.ok, JSON.stringify(v));
  ck("a number is stored as ten digits", v.value.text.number === "2535550100");
  ck("a channel switched on with no number is refused by name",
    validChannelSettings({ text: { on: true, number: "" } }).error === "number_required");
  ck("closing before opening is refused", validChannelSettings({ hours: { days: { mon: { open: "17:00", close: "09:00" } } } }).error === "closes_before_opens");
  const week = validChannelSettings({}).value.hours;
  // Wednesday 9 Dec 2026, 2pm Pacific.
  ck("open at 2pm on a weekday", isOpenAt(week, new Date("2026-12-09T22:00:00Z")));
  ck("closed at 10pm", !isOpenAt(week, new Date("2026-12-10T06:00:00Z")));
  ck("and says when it is back", nextOpenText(week, new Date("2026-12-10T06:00:00Z")) === "tomorrow at 8 AM",
    nextOpenText(week, new Date("2026-12-10T06:00:00Z")));
  ck("24/7 says so", availabilityText({ ...week, always: true }) === "Available 24/7/365");
  const wa = parseTwilioInbound({ From: "whatsapp:+12065550123", To: "whatsapp:+12535550101", Body: "Hi", MessageSid: "SM1" });
  ck("a whatsapp: number is a WhatsApp message", wa?.channel === "whatsapp" && wa.from === "2065550123");
  ck("an echo of the Page's own reply is not a message",
    parseMessengerWebhook({ object: "page", entry: [{ id: "1", messaging: [{ sender: { id: "2" }, recipient: { id: "1" }, message: { text: "x", is_echo: true } }] }] }).length === 0);
  const old = { channel: "whatsapp", direction: "inbound", status: "received", body: "hi", createdAt: "2026-12-01T00:00:00Z" };
  ck("WhatsApp closes after 24 hours", replyBlock("whatsapp", { messages: [old], settings: settings(), now: new Date("2026-12-02T01:00:00Z") }) === "window_closed");
  ck("a text does not", replyBlock("text", { messages: [{ ...old, channel: "text" }], settings: settings(), now: new Date("2026-12-09T00:00:00Z") }) === null);
  const items = contactWidgetItems(validChannelSettings(settings({ whatsapp: { on: false, number: "" } })).value);
  ck("the website draws only what is on", items.map((i) => i.id).join() === "call,text,messenger");
}

console.log("\nsaving the channels");
const { db, env } = seed();
{
  let [s, b] = await json(await call(env, "/api/crm-channels"));
  ck("an account that never set them up reads as everything off", s === 200 && !b.settings.text.on && b.ready, JSON.stringify(b).slice(0, 200));
  [s, b] = await json(await call(env, "/api/crm-channels", { method: "PUT", body: { settings: settings() } }));
  ck("Messenger on with no Page token is refused by name", s === 400 && b.error === "token_required", JSON.stringify(b));
  calls.length = 0;
  [s, b] = await json(await call(env, "/api/crm-channels", { method: "PUT", body: { settings: settings(), messengerToken: "EAAGpage" } }));
  ck("they save", s === 200 && b.settings.text.on && b.settings.messenger.on, JSON.stringify(b).slice(0, 300));
  ck("the Page token is never sent back", !JSON.stringify(b).includes("EAAGpage") && b.messengerTokenSet === true);
  const row = db.prepare("SELECT messenger_token_enc FROM contact_channels WHERE account_id='acc_gc'").get();
  ck("and is stored sealed", row.messenger_token_enc && !row.messenger_token_enc.includes("EAAGpage"));
  const up = calls.find((x) => /IncomingPhoneNumbers\/PN\d+\.json$/.test(x.url));
  ck("the text number was pointed at SubSub", up && new URLSearchParams(up.body).get("SmsUrl") === HOOK, up?.body);
  ck("and the screen says it is connected", !!b.textHook.at && !b.textHook.error);
  [s, b] = await json(await call(env, "/api/crm-channels", { method: "PUT",
    body: { settings: settings({ text: { on: true, number: "2535550111" }, messenger: { on: false } }) } }));
  ck("a number SubSub's Twilio does not own is said by name", s === 200 && /not_our_number/.test(b.textHook.error || ""), JSON.stringify(b.textHook));
  await call(env, "/api/crm-channels", { method: "PUT", body: { settings: settings() } });
  [s, b] = await json(await call(env, "/api/crm-channels", { method: "PUT", who: "u_r", acct: "acc_gc2",
    body: { settings: settings({ messenger: { on: false } }) } }));
  ck("one number answers for one account", s === 409 && b.error === "in_use" && b.key === "text.number", JSON.stringify(b));
  [s, b] = await json(await call(env, "/api/crm-channels", { who: "u_cc" }));
  ck("a contact center seat does not set them", s === 403, String(s));
}

console.log("\na text arriving");
let leadId;
{
  calls.length = 0;
  const p = { From: "+12065550123", To: "+12535550100", Body: "Can someone look at my roof?", MessageSid: "SMa1", NumMedia: "0" };
  let r = await twilioPost(env, p, { sig: "nope" });
  ck("an unsigned request is refused", r.status === 403, String(r.status));
  r = await twilioPost(env, p);
  ck("a signed one is answered with TwiML", r.status === 200 && (await r.text()).includes("<Response>"));
  const lead = db.prepare("SELECT * FROM sales_leads WHERE account_id='acc_gc'").get();
  leadId = lead?.id;
  ck("it made a lead", lead && lead.phone === "2065550123" && lead.source === "text_message", JSON.stringify(lead));
  const msgs = db.prepare("SELECT * FROM lead_messages WHERE lead_id = ? ORDER BY created_at").all(leadId);
  ck("their message is in the Inbox", msgs.some((m) => m.direction === "inbound" && m.channel === "text" && m.body.includes("my roof")));
  const away = calls.find((x) => /Messages\.json$/.test(x.url));
  ck("closed, it answered once from the account's own number",
    away && new URLSearchParams(away.body).get("From") === "+12535550100" && new URLSearchParams(away.body).get("Body") === "We're away, back soon.", away?.body);
  ck("and the office was told", calls.some((x) => x.url.includes("mail.test") && x.body.includes("rb@outerhome.test")));
  await twilioPost(env, p);
  ck("the same message delivered twice is one message",
    db.prepare("SELECT COUNT(*) n FROM lead_messages WHERE lead_id = ? AND direction='inbound'").get(leadId).n === 1);
  calls.length = 0;
  await twilioPost(env, { ...p, Body: "Also the gutters", MessageSid: "SMa2" });
  ck("a second message lands on the same lead",
    db.prepare("SELECT COUNT(*) n FROM sales_leads WHERE account_id='acc_gc'").get().n === 1
    && db.prepare("SELECT COUNT(*) n FROM lead_messages WHERE lead_id = ? AND direction='inbound'").get(leadId).n === 2);
  ck("and gets no second away reply", !calls.some((x) => /Messages\.json$/.test(x.url)));
  ck("nor a second email inside half an hour", !calls.some((x) => x.url.includes("mail.test")));
  await call(env, "/api/crm-channels", { method: "PUT", body: { settings: settings({ hours: { ...CLOSED, always: true } }) } });
  calls.length = 0;
  await twilioPost(env, { From: "+12065550999", To: "+12535550100", Body: "Hello", MessageSid: "SMb1" });
  ck("open, nobody is sent an away reply", !calls.some((x) => /Messages\.json$/.test(x.url)));
  await twilioPost(env, { From: "+12065550999", To: "+15555550000", Body: "Wrong number", MessageSid: "SMb2" });
  ck("a number no account answers for is dropped",
    db.prepare("SELECT COUNT(*) n FROM lead_messages WHERE body = 'Wrong number'").get().n === 0);
}

console.log("\nreplying from the Inbox");
{
  let [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/messages`));
  ck("the lead's messages say a text reply is open", s === 200 && b.replies?.text && b.replies.text.block === null, JSON.stringify(b.replies));
  calls.length = 0;
  [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/channel-reply`, { method: "POST", body: { channel: "text", body: "Sure, how is Tuesday?" } }));
  const tw = calls.find((x) => /Messages\.json$/.test(x.url));
  ck("a reply goes from the account's number to theirs", s === 201 && tw
    && new URLSearchParams(tw.body).get("From") === "+12535550100" && new URLSearchParams(tw.body).get("To") === "+12065550123", tw?.body);
  ck("and is in the thread as sent", b.message?.direction === "outbound" && b.message.status === "sent");
  [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/channel-reply`, { method: "POST", who: "u_cc", body: { channel: "text", body: "Following up" } }));
  ck("a contact center seat can answer too", s === 201, JSON.stringify(b));
  [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/channel-reply`, { method: "POST", who: "u_sm", body: { channel: "text", body: "Hi" } }));
  ck("a sales manager cannot answer somebody else's lead", s === 404, String(s));
  [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/channel-reply`, { method: "POST", body: { channel: "whatsapp", body: "Hi" } }));
  ck("nor can anybody answer on a channel they never wrote in on", s === 409 && b.error === "no_conversation", JSON.stringify(b));
  await twilioPost(env, { From: "+12065550123", To: "+12535550100", Body: "STOP", MessageSid: "SMa3" });
  [s, b] = await json(await call(env, `/api/sales-leads/${leadId}/channel-reply`, { method: "POST", body: { channel: "text", body: "Still there?" } }));
  ck("STOP ends texting them", s === 409 && b.error === "they_said_stop", JSON.stringify(b));
  ck("and takes their yes to texts off", db.prepare("SELECT text FROM sales_lead_consents WHERE lead_id = ?").get(leadId)?.text === 0);
  // WhatsApp, and the window.
  await twilioPost(env, { From: "whatsapp:+12065550777", To: "whatsapp:+12535550101", Body: "Hola", MessageSid: "SMw1" });
  const wl = db.prepare("SELECT lead_id FROM lead_messages WHERE body = 'Hola'").get().lead_id;
  calls.length = 0;
  [s, b] = await json(await call(env, `/api/sales-leads/${wl}/channel-reply`, { method: "POST", body: { channel: "whatsapp", body: "Hi there" } }));
  const wt = calls.find((x) => /Messages\.json$/.test(x.url));
  ck("WhatsApp goes out as WhatsApp", s === 201 && new URLSearchParams(wt.body).get("From") === "whatsapp:+12535550101"
    && new URLSearchParams(wt.body).get("To") === "whatsapp:+12065550777", wt?.body);
  db.prepare("UPDATE lead_messages SET created_at = '2026-01-01T00:00:00.000Z' WHERE lead_id = ? AND direction='inbound'").run(wl);
  [s, b] = await json(await call(env, `/api/sales-leads/${wl}/channel-reply`, { method: "POST", body: { channel: "whatsapp", body: "Hi again" } }));
  ck("and not after 24 hours", s === 409 && b.error === "window_closed", JSON.stringify(b));
  db.prepare(`INSERT INTO lead_opt_outs (lead_id, account_id, dnc_at, dnc_reason, updated_at) VALUES (?, 'acc_gc', ?, 'asked', ?)`)
    .run(wl, new Date().toISOString(), new Date().toISOString());
  db.prepare("UPDATE lead_messages SET created_at = ? WHERE lead_id = ?").run(new Date().toISOString(), wl);
  [s, b] = await json(await call(env, `/api/sales-leads/${wl}/channel-reply`, { method: "POST", body: { channel: "whatsapp", body: "Hi" } }));
  ck("Do not contact refuses a reply", s === 409 && b.error === "do_not_contact", JSON.stringify(b));
}

console.log("\nMessenger");
{
  let r = await worker.fetch(new Request("https://api.subsub.work/api/inbound/messenger?hub.mode=subscribe&hub.verify_token=verify_me&hub.challenge=abc123"), env);
  ck("Meta's subscription check gets its challenge back", r.status === 200 && (await r.text()) === "abc123");
  r = await worker.fetch(new Request("https://api.subsub.work/api/inbound/messenger?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123"), env);
  ck("and only with the right verify token", r.status === 403);
  const payload = { object: "page", entry: [{ id: "777000", messaging: [{ sender: { id: "5550001" }, recipient: { id: "777000" },
    timestamp: Date.now(), message: { mid: "mid.1", text: "Do you do siding?" } }] }] };
  r = await metaPost(env, payload, { sig: "sha256=00" });
  ck("an unsigned delivery is refused", r.status === 403);
  calls.length = 0;
  r = await metaPost(env, payload);
  ck("a signed one is taken", r.status === 200);
  const lead = db.prepare("SELECT * FROM sales_leads WHERE source = 'messenger'").get();
  ck("it made a lead named from the Page's profile lookup", lead && lead.first_name === "Fay" && lead.last_name === "Book", JSON.stringify(lead));
  ck("open hours, no away reply on Messenger either", !calls.some((x) => x.url.includes("/me/messages")));
  calls.length = 0;
  const [s, b] = await json(await call(env, `/api/sales-leads/${lead.id}/channel-reply`, { method: "POST", body: { channel: "messenger", body: "We do!" } }));
  const sent = calls.find((x) => x.url.includes("/me/messages"));
  const sb = JSON.parse(sent?.body || "{}");
  ck("a reply goes to them through the Page as a RESPONSE", s === 201 && sb.recipient?.id === "5550001"
    && sb.messaging_type === "RESPONSE" && sb.message?.text === "We do!" && sent.url.includes("access_token=EAAGpage"), sent?.url);
}

console.log("\nthe website script");
{
  let r = await worker.fetch(new Request("https://api.subsub.work/api/public/contact/outerhome.js"), env);
  const js = await r.text();
  ck("it is a script", r.headers.get("Content-Type").includes("javascript") && (() => { try { new Function(js); return true; } catch { return false; } })());
  ck("with a call, a text, Messenger and WhatsApp", js.includes("tel:+12535550199") && js.includes("sms:+12535550100")
    && js.includes("m.me/outerhome") && js.includes("wa.me/12535550101"));
  r = await worker.fetch(new Request("https://api.subsub.work/api/public/contact/ridge.js"), env);
  ck("an account with nothing on draws nothing", (await r.text()).startsWith("/* SubSub: no contact channels"));
  const none = contactWidgetLoaderJs(validChannelSettings({}).value);
  ck("and says why", none.includes("no contact channels"));
}

console.log("\nplans and migrations");
{
  const b = seed({ basic: true });
  const [s, j] = await json(await call(b.env, "/api/crm-channels"));
  ck("the channels are part of Scale", s === 403 && j.error === "scale_required", JSON.stringify(j));
  const m = seed();
  m.db.exec("DROP TABLE channel_inbound; DROP TABLE lead_handles; DROP TABLE contact_channels;");
  const [s2, j2] = await json(await call(m.env, "/api/crm-channels"));
  ck("without 121 the screen names the file", s2 === 200 && j2.ready === false && j2.migration === "121_contact_channels", JSON.stringify(j2).slice(0, 200));
  const r = await twilioPost(m.env, { From: "+12065550123", To: "+12535550100", Body: "Hi", MessageSid: "SMz" });
  ck("and a text arriving is answered, not a 500", r.status === 200);
  const chk = runCheck(db);
  ck("CHECK.sql sees 121", ["m121_contact_channels", "m121_lead_handles", "m121_channel_inbound"].every((k) => chk[k] >= 1),
    JSON.stringify(["m121_contact_channels", "m121_lead_handles", "m121_channel_inbound"].map((k) => chk[k])));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
