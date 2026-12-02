// 117. SEND FROM YOUR OWN EMAIL (GMAIL, OUTLOOK, SMTP), AND OUTLOOK CALENDAR.
//
// What is pinned:
//   - a lead email goes from the sender's own mailbox when they connected one,
//     with the CRM's reply address still on it, and from SubSub otherwise;
//   - a mailbox that refuses never loses the email: it goes from SubSub and
//     the reason is kept on the connection;
//   - SMTP details are tried before they are kept, the password is sealed,
//     port 25 is refused, and a server that will not upgrade to TLS on 587 is
//     never sent a password;
//   - the Google and Microsoft trips back are one-use, and a grant missing the
//     scope that matters is refused;
//   - Outlook Calendar writes the same events the Google sync does, once,
//     updates rather than duplicates, and deletes the calendar when turned off.
//
//   node --no-warnings scripts/mailbox-test.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";
import { runCheck } from "./lib/check-sql.mjs";
import { sealSecret } from "../worker/secretbox.js";
import { setSmtpConnect } from "../worker/smtp.js";
import { buildMime, encodeWord, addressHeader } from "../shared/mime.js";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };
const KEY = "a-long-random-sealing-key-for-tests-0117";

// --- the message --------------------------------------------------------------
{
  const m = buildMime({ from: "sam@roof.test", fromName: "Sam Seller · Outerhome", to: "dana@home.test", subject: "Café estimate",
    text: "Hi", html: "<p>Hi</p>", replyTo: "l-abc@reply.subsub.work", headers: { "List-Unsubscribe": "<https://x/u>", "Bad Header": "no" },
    messageId: "<id@subsub.work>", boundary: "BND", date: Date.UTC(2026, 11, 2) });
  ck("the subject is an encoded word when it is not plain ASCII", /^Subject: =\?UTF-8\?B\?/m.test(m));
  ck("a name with a middle dot is encoded too", m.includes(`From: ${encodeWord("Sam Seller · Outerhome")} <sam@roof.test>`));
  ck("Reply-To carries the CRM's address", /^Reply-To: <l-abc@reply\.subsub\.work>$/m.test(m));
  ck("text and HTML both go, as alternatives", /multipart\/alternative; boundary="BND"/.test(m) && /text\/plain/.test(m) && /text\/html/.test(m));
  ck("a header name that is not a header name is dropped", !/Bad Header/.test(m) && /List-Unsubscribe: <https:\/\/x\/u>/.test(m));
  const inj = buildMime({ from: "a@b.test", to: "c@d.test", subject: "Hi\r\nBcc: evil@x.test", text: "x" });
  ck("a line break in a subject cannot add a header", !/^Bcc:/m.test(inj));
  ck("a bad address is refused", (() => { try { buildMime({ from: "nope", to: "c@d.test", subject: "x", text: "x" }); return false; } catch { return true; } })());
  ck("a plain name is quoted", addressHeader("a@b.test", "Sam") === `"Sam" <a@b.test>`);
}

// --- a stand-in SMTP server ------------------------------------------------------
const smtp = { log: [], data: [], refuseRcpt: false, noTls: false, pass: "right-pass", upgrades: 0 };
function fakeSmtp() {
  const enc = new TextEncoder(), dec = new TextDecoder();
  let push, inData = false, dataBuf = "";
  const make = () => {
    const readable = new ReadableStream({ start(ctrl) { push = (s) => ctrl.enqueue(enc.encode(s)); } });
    const writable = new WritableStream({ write(chunk) {
      const t = dec.decode(chunk);
      if (inData) {
        dataBuf += t;
        if (dataBuf.endsWith("\r\n.\r\n")) { inData = false; smtp.data.push(dataBuf); dataBuf = ""; push("250 queued\r\n"); }
        return;
      }
      for (const line of t.split("\r\n").filter(Boolean)) {
        smtp.log.push(line.startsWith("AUTH PLAIN") ? `AUTH PLAIN ${Buffer.from(line.slice(11), "base64").toString().split("\u0000").join("|")}` : line);
        if (/^EHLO/.test(line)) push(`250-hello\r\n${smtp.noTls || sock.tls ? "" : "250-STARTTLS\r\n"}250 AUTH PLAIN LOGIN\r\n`);
        else if (line === "STARTTLS") push("220 go ahead\r\n");
        else if (line.startsWith("AUTH PLAIN")) {
          const [, user, pw] = Buffer.from(line.slice(11), "base64").toString().split("\u0000");
          push(user === "sam@roof.test" && pw === smtp.pass ? "235 ok\r\n" : "535 bad credentials\r\n");
        } else if (line.startsWith("MAIL FROM")) push("250 ok\r\n");
        else if (line.startsWith("RCPT TO")) push(smtp.refuseRcpt ? "550 no such user\r\n" : "250 ok\r\n");
        else if (line === "DATA") { inData = true; push("354 send it\r\n"); }
        else if (line === "QUIT") push("221 bye\r\n");
        else push("500 what\r\n");
      }
    } });
    return { readable, writable };
  };
  const sock = { ...make(), tls: false, startTls() { smtp.upgrades += 1; const n = make(); Object.assign(sock, n, { tls: true }); return sock; }, close() {} };
  setTimeout(() => push("220 smtp.roof.test ready\r\n"), 0);
  return sock;
}

// --- fetch: Resend, Google, Microsoft -----------------------------------------------
const resend = [], gmail = [], graphCalls = [], tokens = [];
let msScope = "openid email offline_access User.Read Mail.Send Calendars.ReadWrite";
let gScope = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send";
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.y`;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  const body = String(init.body || "");
  const j = (o, status = 200) => new Response(o == null ? null : JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  if (url.startsWith("https://mail.test")) { resend.push(JSON.parse(body || "{}")); return j({ id: "em_" + resend.length }); }
  if (url.startsWith("https://oauth.test/token")) {
    tokens.push(Object.fromEntries(new URLSearchParams(body)));
    return j({ access_token: "g_at", expires_in: 3600, refresh_token: "g_rt", scope: gScope, id_token: idToken("sam@gmail.test") });
  }
  if (url.startsWith("https://gmail.test/gmail/v1/users/me/messages/send")) { gmail.push(JSON.parse(body)); return j({ id: "gm1" }); }
  if (url.startsWith("https://ms-oauth.test/token")) {
    tokens.push(Object.fromEntries(new URLSearchParams(body)));
    return j({ access_token: "ms_at", expires_in: 3600, refresh_token: "ms_rt", scope: msScope });
  }
  if (url.startsWith("https://graph.test")) {
    const path = url.slice("https://graph.test".length);
    graphCalls.push({ method: init.method || "GET", path, body: body ? JSON.parse(body) : null });
    if (path.startsWith("/me?")) return j({ mail: "sam@outerhome.onmicrosoft.test", userPrincipalName: "sam@x" });
    if (path === "/me/sendMail") return new Response(null, { status: 202 });
    if (path === "/me/calendars" && init.method === "POST") return j({ id: `cal_${graphCalls.length}` }, 201);
    if (/\/events$/.test(path) && init.method === "POST") return j({ id: `ev_${graphCalls.length}` }, 201);
    if (init.method === "PATCH" || init.method === "DELETE") return new Response(null, { status: 204 });
  }
  return j({}, 404);
};

const { default: worker } = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");
const pad = (n) => String(n).padStart(2, "0");
const ahead = (d) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; };
const seed = () => {
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO accounts(id,name,kind,subdomain,plan) VALUES ('acc_gc','Outerhome','general_contractor','outerhome','scale'),
      ('acc_pm','Sound','property_manager','sound','scale');
    INSERT INTO users(id,name,email) VALUES ('u_sm','Sam Seller','sam@outerhome.test'),('u_cc','Cara Call','cara@outerhome.test'),
      ('u_ten','Tim Tenant','tim@t.test');
    INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m_sm','u_sm','acc_gc','sales'),('m_cc','u_cc','acc_gc','callcenter'),
      ('m_t','u_ten','acc_pm','tenant');
  `);
  return db;
};
const db = seed();
const ENV = { DB: makeD1(db), INTEGRATION_SECRET_KEY: KEY, RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <hello@subsub.work>",
  RESEND_API_BASE: "https://mail.test", MESSAGE_REPLY_DOMAIN: "reply.subsub.work",
  GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "gsecret", GOOGLE_OAUTH_API_BASE: "https://oauth.test", GMAIL_API_BASE: "https://gmail.test",
  MS_CLIENT_ID: "mscid", MS_CLIENT_SECRET: "mssecret", MS_OAUTH_API_BASE: "https://ms-oauth.test", MS_GRAPH_API_BASE: "https://graph.test", };
setSmtpConnect(() => fakeSmtp());
const call = (path, { method = "GET", body, who = "u_sm", acct = "acc_gc", env = ENV } = {}) => worker.fetch(
  new Request(`https://api.subsub.work${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    headers: { "Content-Type": "application/json", "X-User-Id": who, "X-Account-Id": acct } }), env);
const json = async (r) => [r.status, await r.json().catch(() => ({}))];

try {
  // A lead who said yes to email, made the way the CRM makes one.
  let [s, b] = await json(await call("/api/appointments", { method: "POST", body: {
    direction: "inbound", source: "Google", services: ["roofing"],
    details: { roofing: { material: "Asphalt shingle", age: "Over 20 years", leaks: "Yes", stories: "2" } },
    home: { owns: "Yes", timeline: "Within 3 months" },
    homeowner: { firstName: "Dana", lastName: "Ruiz", phone: "(253) 555-0142", email: "dana@home.test" },
    address: { street: "1204 N Pine St", city: "Tacoma", state: "WA", zip: "98406" },
    second: null, date: ahead(5), time: "10:00", minutes: 90, repId: "u_sm", consent: { email: true, phone: false, text: true, record: null } } }));
  ck("(a lead to write to)", s === 201, `${s} ${JSON.stringify(b).slice(0, 200)}`);
  const leadId = db.prepare("SELECT id FROM sales_leads LIMIT 1").get()?.id;
  const email = (subject) => json(call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject, body: "Hi Dana" } }).then((r) => r));

  console.log("\n-- no mailbox: SubSub sends it --");
  [s, b] = await json(await call("/api/mailbox"));
  ck("nothing connected, and what is on offer", s === 200 && b.connection === null && b.available.gmail && b.available.outlook && b.available.smtp, JSON.stringify(b));
  resend.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "One", body: "Hi Dana" } }));
  ck("a lead email goes from SubSub", s === 201 && b.sent.via === "subsub" && resend.length === 1, `${s} ${JSON.stringify(b.sent)}`);

  console.log("\n-- SMTP --");
  [s, b] = await json(await call("/api/mailbox/smtp", { method: "PUT", body: { host: "smtp.roof.test", port: 25, user: "sam@roof.test", email: "sam@roof.test", password: "x" } }));
  ck("port 25 is refused", s === 400 && b.error === "bad_port");
  [s, b] = await json(await call("/api/mailbox/smtp", { method: "PUT", body: { host: "smtp.roof.test", port: 587, user: "sam@roof.test", email: "sam@roof.test", password: "wrong" } }));
  ck("a login the server refuses is said, and nothing is kept", s === 422 && b.reason === "login_refused" && !db.prepare("SELECT 1 FROM mail_connections").get(), `${s} ${JSON.stringify(b)}`);
  smtp.noTls = true; smtp.log.length = 0;
  [s, b] = await json(await call("/api/mailbox/smtp", { method: "PUT", body: { host: "smtp.roof.test", port: 587, user: "sam@roof.test", email: "sam@roof.test", password: "right-pass" } }));
  ck("587 with no STARTTLS is refused before any password is sent", s === 422 && b.reason === "no_starttls" && !smtp.log.some((l) => /^AUTH/.test(l)), `${s} ${JSON.stringify(b)} ${smtp.log.join("|")}`);
  smtp.noTls = false; smtp.upgrades = 0;
  [s, b] = await json(await call("/api/mailbox/smtp", { method: "PUT", body: { host: "SMTP.roof.test", port: 587, user: "sam@roof.test", email: "sam@roof.test", password: "right-pass" } }));
  ck("good details on 587 upgrade to TLS, log in and are kept", s === 200 && b.connection.provider === "smtp" && b.connection.smtpHost === "smtp.roof.test" && smtp.upgrades === 1, `${s} ${JSON.stringify(b)}`);
  const row = db.prepare("SELECT secret_enc FROM mail_connections WHERE user_id = 'u_sm'").get();
  ck("the password is sealed, never stored as typed", !!row?.secret_enc && !String(row.secret_enc).includes("right-pass"));
  resend.length = 0; smtp.data.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "Two", body: "Hi Dana" } }));
  const sentMime = smtp.data[0] || "";
  ck("a lead email now goes through their mailbox, not SubSub", s === 201 && b.sent.via === "smtp" && b.sent.from === "sam@roof.test" && resend.length === 0 && !!sentMime, `${s} ${JSON.stringify(b.sent)}`);
  ck("from their address, with the CRM's reply address on it", /^From: .*<sam@roof\.test>$/m.test(sentMime) && /^Reply-To: <l-[a-z0-9]+@reply\.subsub\.work>$/m.test(sentMime), sentMime.slice(0, 400));
  ck("and the unsubscribe headers", /^List-Unsubscribe: /m.test(sentMime) && /^List-Unsubscribe-Post: List-Unsubscribe=One-Click$/m.test(sentMime));
  ck("the message is recorded as sent", db.prepare("SELECT status FROM lead_messages WHERE subject = 'Two'").get()?.status === "sent");
  smtp.refuseRcpt = true; resend.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "Three", body: "Hi Dana" } }));
  ck("a mailbox that refuses never loses the email: SubSub sends it", s === 201 && b.sent.ok && b.sent.via === "subsub" && b.sent.mailboxError === "provider_refused" && resend.length === 1, JSON.stringify(b.sent));
  [s, b] = await json(await call("/api/mailbox"));
  ck("and the reason is kept on the connection", b.connection?.lastError === "provider_refused", JSON.stringify(b.connection));
  smtp.refuseRcpt = false;
  smtp.data.length = 0;
  [s, b] = await json(await call("/api/mailbox/test", { method: "POST" }));
  ck("Send a test goes to themselves through the mailbox", s === 200 && b.ok && /^To: <sam@roof\.test>$/m.test(smtp.data[0] || ""), `${s} ${JSON.stringify(b)}`);

  console.log("\n-- Gmail --");
  [s, b] = await json(await call("/api/mailbox/google/start", { method: "POST", body: { returnTo: "https://outerhome.subsub.work/?pane=settings" } }));
  const gu = new URL(b.url || "https://x/");
  ck("Gmail asks Google for gmail.send and nothing that reads mail", s === 200 && gu.searchParams.get("scope").split(" ").includes("https://www.googleapis.com/auth/gmail.send")
    && !/gmail\.(readonly|modify)|mail\.google\.com/.test(gu.searchParams.get("scope")), b.url);
  ck("coming back to this Worker", gu.searchParams.get("redirect_uri") === "https://api.subsub.work/api/mailbox/google/callback");
  const gstate = gu.searchParams.get("state");
  gScope = "openid email";
  let r = await call(`/api/mailbox/google/callback?state=${gstate}&code=c1`);
  ck("a grant without gmail.send is refused", r.status === 302 && /mailbox=missing_scope/.test(r.headers.get("location") || ""), r.headers.get("location"));
  r = await call(`/api/mailbox/google/callback?state=${gstate}&code=c1`);
  ck("and the state is one use", /mailbox=expired/.test(r.headers.get("location") || ""));
  gScope = "openid https://www.googleapis.com/auth/gmail.send";
  [s, b] = await json(await call("/api/mailbox/google/start", { method: "POST", body: {} }));
  r = await call(`/api/mailbox/google/callback?state=${new URL(b.url).searchParams.get("state")}&code=c2`);
  ck("Gmail connects and replaces SMTP", /mailbox=connected/.test(r.headers.get("location") || "")
    && db.prepare("SELECT provider, email FROM mail_connections WHERE user_id='u_sm'").get()?.provider === "gmail", r.headers.get("location"));
  gmail.length = 0; resend.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "Four", body: "Hi Dana" } }));
  const raw = Buffer.from(String(gmail[0]?.raw || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString();
  ck("a lead email goes through Gmail's send, as a raw message", s === 201 && b.sent.via === "gmail" && resend.length === 0 && /^From: .*<sam@gmail\.test>$/m.test(raw), `${JSON.stringify(b.sent)} ${raw.slice(0, 200)}`);
  ck("with the CRM's reply address", /^Reply-To: <l-[a-z0-9]+@reply\.subsub\.work>$/m.test(raw));
  [s] = await json(await call("/api/mailbox", { method: "DELETE" }));
  ck("disconnecting removes it", s === 200 && !db.prepare("SELECT 1 FROM mail_connections").get());

  console.log("\n-- Outlook --");
  [s, b] = await json(await call("/api/microsoft/start", { method: "POST", body: { timeZone: "America/Los_Angeles", forMail: true } }));
  const mu = new URL(b.url || "https://x/");
  ck("Microsoft is asked for Mail.Send and Calendars.ReadWrite, with offline_access", s === 200
    && ["Mail.Send", "Calendars.ReadWrite", "offline_access"].every((x) => mu.searchParams.get("scope").split(" ").includes(x)), b.url);
  msScope = "openid email offline_access User.Read";
  r = await call(`/api/microsoft/callback?state=${mu.searchParams.get("state")}&code=m1`);
  ck("a grant without Mail.Send and Calendars.ReadWrite is refused", /outlook=missing_scope/.test(r.headers.get("location") || ""), r.headers.get("location"));
  msScope = "openid email offline_access User.Read Mail.Send Calendars.ReadWrite";
  [s, b] = await json(await call("/api/microsoft/start", { method: "POST", body: { timeZone: "America/Los_Angeles", forMail: true } }));
  graphCalls.length = 0;
  r = await call(`/api/microsoft/callback?state=${new URL(b.url).searchParams.get("state")}&code=m2`);
  ck("connecting for mail makes Outlook their mailbox", /mailbox=connected/.test(r.headers.get("location") || "")
    && db.prepare("SELECT provider, email FROM mail_connections WHERE user_id='u_sm'").get()?.email === "sam@outerhome.onmicrosoft.test", r.headers.get("location"));
  const cals = graphCalls.filter((x) => x.path === "/me/calendars" && x.method === "POST");
  ck("and the Outlook calendar for their sales appointments is made", cals.length === 1 && cals[0].body.name === "SubSub Sales", JSON.stringify(cals));
  const ev = graphCalls.find((x) => /\/events$/.test(x.path) && x.method === "POST");
  ck("with the estimate on it, in UTC, and no phone or email", ev && ev.body.start.timeZone === "UTC" && /T1[78]:00:00$/.test(ev.body.start.dateTime)
    && /SubSub Estimate/.test(ev.body.subject) && !JSON.stringify(ev.body).match(/2535550142|dana@home\.test/), JSON.stringify(ev?.body));
  graphCalls.length = 0;
  [s, b] = await json(await call("/api/microsoft/sync", { method: "POST" }));
  ck("syncing again changes nothing that did not change", s === 200 && graphCalls.filter((x) => x.method !== "GET").length === 0, JSON.stringify(graphCalls));
  resend.length = 0; graphCalls.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "Five", body: "Hi Dana" } }));
  const sm = graphCalls.find((x) => x.path === "/me/sendMail");
  ck("a lead email goes through Outlook's sendMail", s === 201 && b.sent.via === "outlook" && resend.length === 0 && sm?.body.saveToSentItems === true
    && sm.body.message.toRecipients[0].emailAddress.address === "dana@home.test", JSON.stringify(sm));
  ck("with the CRM's reply address", /^l-[a-z0-9]+@reply\.subsub\.work$/.test(sm?.body.message.replyTo?.[0]?.emailAddress?.address || ""));
  graphCalls.length = 0;
  [s, b] = await json(await call("/api/microsoft", { method: "PATCH", body: { salesOn: false } }));
  ck("turning sales off deletes that calendar", s === 200 && graphCalls.some((x) => x.method === "DELETE" && /^\/me\/calendars\//.test(x.path))
    && !db.prepare("SELECT 1 FROM ms_events WHERE kind = 'sales'").get(), JSON.stringify(graphCalls));
  [s, b] = await json(await call("/api/microsoft"));
  ck("the status says who and what", s === 200 && b.connected && b.email === "sam@outerhome.onmicrosoft.test" && b.salesOn === false && b.salesAvailable === true, JSON.stringify(b));
  [s] = await json(await call("/api/microsoft", { method: "DELETE" }));
  ck("disconnecting Microsoft takes the Outlook mailbox with it", s === 200 && !db.prepare("SELECT 1 FROM mail_connections").get() && !db.prepare("SELECT 1 FROM ms_connections").get());

  console.log("\n-- who --");
  [s] = await json(await call("/api/mailbox", { who: "u_cc" }));
  ck("a contact center seat reaches its own mailbox (it emails leads too)", s === 200, String(s));
  [s] = await json(await call("/api/microsoft", { who: "u_cc" }));
  ck("but not an Outlook calendar, as it books for others", s === 403, String(s));
  [s] = await json(await call("/api/mailbox", { who: "u_ten", acct: "acc_pm" }));
  ck("a tenant has none", s === 403, String(s));
  ck("CHECK.sql reads 117 as run", String(runCheck(db).m117_mail_connections) === "10" && String(runCheck(db).m117_ms_events) === "6",
    `${runCheck(db).m117_mail_connections} ${runCheck(db).m117_ms_events}`);
  db.exec("DROP TABLE mail_connections");
  resend.length = 0;
  [s, b] = await json(await call(`/api/sales-leads/${leadId}/messages`, { method: "POST", body: { channel: "email", subject: "Six", body: "Hi Dana" } }));
  ck("without 117 a lead email still goes, from SubSub", s === 201 && b.sent.via === "subsub" && resend.length === 1, JSON.stringify(b.sent));
  [s, b] = await json(await call("/api/mailbox"));
  ck("and the mailbox panel names the file", s === 503 && b.migration === "117_mail_connections", `${s} ${JSON.stringify(b)}`);
  void sealSecret; void email;
} catch (err) {
  ck("threw", false, err?.stack || String(err));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
