// THE SUBSUB CRM IS SCALE. Every CRM route answers 403 scale_required on
// Basic, a comp counts as Scale, and the doors that belong to somebody
// outside the account (the website form, the homeowner's estimate link,
// unsubscribing), the ZIP lookups Where you work uses, and the integrations'
// word rules stay open. A Basic account's running sequence is stopped.
//
//   node --no-warnings scripts/crm-scale-test.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };
const worker = await import("../worker/index.js");
const SCHEMA = readFileSync(join(app, "worker", "schema.sql"), "utf8");

const db = freshDb({ base: SCHEMA, migrations: [] });
db.exec(`
  INSERT INTO accounts(id,name,kind,subdomain,plan,comped) VALUES
    ('acc_basic','Basic Roofing','general_contractor','basicroof','basic',0),
    ('acc_scale','Scale Roofing','general_contractor','scaleroof','scale',0),
    ('acc_comp','Comp Roofing','general_contractor','comproof','basic',1);
  INSERT INTO users(id,name,email) VALUES ('u_b','Bea','bea@b.test'),('u_s','Sam','sam@s.test'),('u_c','Cal','cal@c.test');
  INSERT INTO memberships(id,user_id,account_id,role) VALUES
    ('m_b','u_b','acc_basic','admin'),('m_s','u_s','acc_scale','admin'),('m_c','u_c','acc_comp','admin');
`);
const env = { DB: makeD1(db) };
const call = (path, who, acct, { method = "GET", body } = {}) => worker.default.fetch(new Request(`https://api.subsub.work${path}`, {
  method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  headers: { "Content-Type": "application/json", ...(who ? { "X-User-Id": who, "X-Account-Id": acct } : {}) },
}), env);
const status = async (r) => [r.status, await r.json().catch(() => ({}))];

const CRM = ["/api/appointments", "/api/sales-leads", "/api/sales-followups", "/api/crm-inbox", "/api/crm-settings", "/api/crm-web-form",
  "/api/crm-templates", "/api/crm-sequences", "/api/crm-views", "/api/crm-commissions", "/api/estimate-branding", "/api/markets"];
for (const p of CRM) {
  const [s, b] = await status(await call(p, "u_b", "acc_basic"));
  ck(`Basic is refused ${p}`, s === 403 && b.error === "scale_required" && b.feature === "crm", `${s} ${JSON.stringify(b)}`);
}
const [ps] = await status(await call("/api/sales-leads", "u_b", "acc_basic", { method: "POST", body: { firstName: "Dana", phone: "2535550142" } }));
ck("Basic cannot add a lead", ps === 403);
for (const [who, acct, label] of [["u_s", "acc_scale", "Scale"], ["u_c", "acc_comp", "a comp"]]) {
  for (const p of ["/api/sales-leads", "/api/appointments", "/api/markets"]) {
    const [s] = await status(await call(p, who, acct));
    ck(`${label} opens ${p}`, s !== 403, String(s));
  }
}
// Open doors.
const [zs] = await status(await call("/api/markets/zips-near?center=98406&miles=5", "u_b", "acc_basic"));
ck("Basic still looks up ZIPs near a place (Where you work)", zs !== 403, String(zs));
const [zt] = await status(await call("/api/markets/zip-towns?zips=98406", "u_b", "acc_basic"));
ck("Basic still looks up the towns of ZIPs", zt !== 403, String(zt));
const [cr, crb] = await status(await call("/api/crm-rules", "u_b", "acc_basic"));
ck("the integrations' word rules are not the CRM", crb.feature !== "crm", `${cr} ${JSON.stringify(crb)}`);
const [us, usb] = await status(await call("/api/public/unsubscribe/nosuchtoken", null, null));
ck("a homeowner's unsubscribe link is not refused for the plan", usb.feature !== "crm", `${us}`);
const [pp, ppb] = await status(await call("/api/public/proposal/nosuchtoken", null, null));
ck("a homeowner's estimate link is not refused for the plan", ppb.feature !== "crm", `${pp}`);
const [wf, wfb] = await status(await call("/api/public/lead/basicroof", null, null, { method: "POST",
  body: { firstName: "Dana", lastName: "Ruiz", phone: "2535550142", email: "dana@home.test", services: ["roofing"] } }));
ck("the website form still takes an inquiry", wfb.feature !== "crm", `${wf} ${JSON.stringify(wfb)}`);

// A Basic account's running sequence stops rather than sending.
const now = new Date().toISOString();
try {
  db.exec(`
    INSERT INTO sales_leads(id,account_id,first_name,last_name,phone,email,stage,source,created_at,updated_at)
      VALUES ('ld1','acc_basic','Dana','Ruiz','2535550142','dana@home.test','lead','Google','${now}','${now}');
    INSERT INTO crm_sequences(id,account_id,name,steps,active,stop_on_booking,created_at,updated_at)
      VALUES ('sq1','acc_basic','Follow up','[{"days":0,"templateId":"x"}]',1,1,'${now}','${now}');
    INSERT INTO crm_enrollments(id,account_id,lead_id,sequence_id,status,next_step,next_at,started_at,start_stage)
      VALUES ('en1','acc_basic','ld1','sq1','active',0,'2000-01-01T00:00:00.000Z','${now}','lead');`);
  await worker.crmSequenceSweep(env);
  const e = db.prepare(`SELECT status, stopped_reason FROM crm_enrollments WHERE id = 'en1'`).get();
  ck("a Basic account's sequence is stopped, not sent", e?.status === "stopped" && e?.stopped_reason === "not_on_scale", JSON.stringify(e));
} catch (err) { ck("a Basic account's sequence is stopped, not sent", false, err.message); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
