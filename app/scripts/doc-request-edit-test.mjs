// The document request can be edited before it is sent, and the link it
// exists to carry stays in it. And a bond can be recorded as ongoing, with a
// start date and no expiration.
//
//   node --no-warnings scripts/doc-request-edit-test.mjs

import { readFileSync } from "node:fs";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";

let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d && !ok ? "  -- " + d : ""}`); };

const { default: worker, ownMessage } = await import("../worker/index.js");
const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");

const seed = () => {
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO accounts(id,name,subdomain,kind,plan,billing) VALUES ('acc','Outerhome','outerhome','general_contractor','scale','monthly');
    INSERT INTO users(id,name,email) VALUES ('u_admin','Richard','r@outerhome.test'),('u_sub','Sam','sam@seated.test');
    INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m1','u_admin','acc','admin');
    INSERT INTO companies(id,company,contact,email,bond) VALUES ('cmp_seat','Seated Siding','Sam','sam@seated.test',1);
    INSERT INTO engagements(id,account_id,company_id,status) VALUES ('e3','acc','cmp_seat','active');
    INSERT INTO memberships(id,user_id,account_id,role,company_id) VALUES ('m2','u_sub','acc','contractor','cmp_seat');
    INSERT INTO company_docs(id,company_id,kind,file_name,expires_on) VALUES ('d_bond','cmp_seat','bond','bond.pdf','2027-09-28');
  `);
  return db;
};
const call = async (env, path, body, method) => {
  const res = await worker.fetch(new Request(`https://api.subsub.work${path}`, {
    method: method || (body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", "X-User-Id": "u_admin", "X-Account-Id": "acc" },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url).includes("resend")) { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ id: "em_1" }), { status: 200 }); }
  return realFetch(url, init);
};
const ENV = (db) => ({ DB: makeD1(db), RESEND_API_KEY: "re_x", MAIL_FROM: "no-reply@subsub.work" });

try {
  console.log("\n-- the rule --");
  const mail = { subject: "Std", text: "Hi\n\nUpload: https://outerhome.subsub.work/documents\n\n-- Outerhome", link: "https://outerhome.subsub.work/documents" };
  ck("unchanged words send the standard ones", (() => { const o = ownMessage({ subject: "Std", text: mail.text }, mail); return !o.subject && !o.text; })());
  const lost = ownMessage({ text: "Sam, we need your bond by Friday." }, mail);
  ck("an edit that dropped the link gets it back", lost.text?.endsWith("https://outerhome.subsub.work/documents"), lost.text);
  const ph = ownMessage({ text: "Choose a password: (your personal sign-up link)" }, { ...mail, text: "x", link: "https://app.subsub.work/?invite=abc" });
  ck("the preview's link placeholder becomes the real link", ph.text === "Choose a password: https://app.subsub.work/?invite=abc", ph.text);
  ck("an empty message is refused", ownMessage({ text: "   " }, mail).error === "message_empty");
  ck("a long subject is refused", ownMessage({ subject: "x".repeat(201) }, mail).error === "subject_too_long");

  console.log("\n-- the route --");
  const db = seed(); const env = ENV(db);
  const pv = await call(env, "/api/notify/documents/preview?companyId=cmp_seat");
  sent.length = 0;
  const r = await call(env, "/api/notify/documents", { companyId: "cmp_seat", subject: "Your bond, please", text: "Sam, please send your bond renewal this week." });
  ck("the edited request goes", r.status === 200, JSON.stringify(r));
  ck("with the subject as typed", sent[0]?.subject === "Your bond, please", sent[0]?.subject);
  ck("and the words as typed", sent[0]?.text?.startsWith("Sam, please send your bond renewal this week."), sent[0]?.text);
  ck("and the upload link still in it", sent[0]?.text?.includes("/documents") && sent[0]?.html?.includes("/documents"), sent[0]?.text);
  sent.length = 0;
  await call(env, "/api/notify/documents", { companyId: "cmp_seat" });
  ck("no edit sends the standard words", sent[0]?.text === pv.body.text, sent[0]?.text);
  const log = db.prepare(`SELECT subject FROM email_log WHERE kind = 'doc_request' ORDER BY rowid`).all().map((x) => x.subject);
  ck("the mail log records the subject that went", log.includes("Your bond, please"), JSON.stringify(log));
  const empty = await call(env, "/api/notify/documents", { companyId: "cmp_seat", text: "" });
  ck("an emptied message is refused, not sent", empty.status === 400 && empty.body.error === "message_empty", JSON.stringify(empty));

  console.log("\n-- an ongoing bond --");
  const rv = await call(env, "/api/subs/cmp_seat/documents/bond/review", { status: "verified", ongoing: true,
    effectiveOn: "2025-09-28", issuer: "Philadelphia Indemnity", policyNo: "PB10163415278", amount: "30000",
    findings: {}, checks: {} }, "POST");
  const doc = db.prepare(`SELECT expires_on, effective_on, issuer FROM company_docs WHERE id = 'd_bond'`).get();
  ck("verified as ongoing", rv.status === 200, JSON.stringify(rv));
  ck("the old expiration is cleared", doc.expires_on === null, JSON.stringify(doc));
  ck("the start date is kept", doc.effective_on === "2025-09-28", JSON.stringify(doc));
  const rv2 = await call(env, "/api/subs/cmp_seat/documents/bond/review", { status: "verified", expires: "2028-01-31",
    findings: {}, checks: {} }, "POST");
  const doc2 = db.prepare(`SELECT expires_on FROM company_docs WHERE id = 'd_bond'`).get();
  ck("and a dated bond keeps its date", rv2.status === 200 && doc2.expires_on === "2028-01-31", JSON.stringify(doc2));

  console.log("\n-- View as reads the sub's own company --");
  db.exec(`UPDATE companies SET ubi = '604123456', state = 'WA' WHERE id = 'cmp_seat';
    INSERT INTO companies(id,company) VALUES ('cmp_x','Stranger Co');`);
  const va = await call(env, "/api/my-company?companyId=cmp_seat");
  ck("an admin previewing a seat gets that sub's company", va.status === 200 && va.body.companyId === "cmp_seat", JSON.stringify(va).slice(0, 200));
  ck("with their UBI and documents on it", va.body.ubi === "604123456" && !!va.body.docs?.bond, JSON.stringify(va.body).slice(0, 200));
  const stranger = await call(env, "/api/my-company?companyId=cmp_x");
  ck("a company this account does not engage is not found", stranger.status === 404, JSON.stringify(stranger));
} finally {
  globalThis.fetch = realFetch;
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
