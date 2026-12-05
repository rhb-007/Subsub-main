// View as a contractor seat: the set-up card and pack card read THAT
// contractor's company, documents, license and Passport, never the
// admin's own account's.
//
//   node --no-warnings scripts/viewas-company-test.mjs
import { readFileSync } from "node:fs";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";

let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d && !ok ? "  -- " + d : ""}`); };
const { default: worker } = await import("../worker/index.js");
const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");
const db = freshDb({ base: SCHEMA, migrations: [] });
db.exec(`
  INSERT INTO accounts(id,name,subdomain,kind,plan,billing) VALUES ('acc','Outerhome','outerhome','general_contractor','scale','monthly');
  INSERT INTO companies(id,company,contact,email,state) VALUES ('cmp_own_acc','Outerhome','R','r@o.test','WA');
  UPDATE accounts SET company_id = 'cmp_own_acc' WHERE id = 'acc';
  INSERT INTO users(id,name,email) VALUES ('u_admin','Richard','r@o.test'),('u_sub','Adan','adan@kok.test');
  INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m1','u_admin','acc','admin');
  INSERT INTO companies(id,company,contact,email,state,license,ubi,insurance,bond,doc_files)
    VALUES ('cmp_kok','King of Kings','Adan','adan@kok.test','WA','KINGOKG123AB','604123456',1,1,'{}');
  INSERT INTO engagements(id,account_id,company_id,status) VALUES ('e1','acc','cmp_kok','active');
  INSERT INTO memberships(id,user_id,account_id,role,company_id) VALUES ('m2','u_sub','acc','contractor','cmp_kok');
  INSERT INTO company_docs(id,company_id,kind,file_name,expires_on,approved_at) VALUES
    ('d1','cmp_kok','insurance','coi.pdf','2027-09-28',CURRENT_TIMESTAMP),
    ('d2','cmp_kok','bond','bond.pdf',NULL,CURRENT_TIMESTAMP),
    ('d3','cmp_kok','w9','w9.pdf',NULL,CURRENT_TIMESTAMP);
`);
const env = { DB: makeD1(db) };
const get = async (path, user = "u_admin") => {
  const res = await worker.fetch(new Request(`https://api.subsub.work${path}`, {
    headers: { "X-User-Id": user, "X-Account-Id": "acc" } }), env);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const co = await get("/api/my-company?companyId=cmp_kok");
ck("View as reads the contractor's company", co.status === 200 && co.body.companyId === "cmp_kok", JSON.stringify(co).slice(0, 200));
ck("with every document on file", ["insurance", "bond", "w9"].every((k) => co.body.docs?.[k]?.fileName), JSON.stringify(co.body.docs));
ck("and the license and UBI", co.body.license === "KINGOKG123AB" && co.body.ubi === "604123456");
const pp = await get("/api/my-passport?companyId=cmp_kok");
ck("View as reads the contractor's Passport, not the account's", pp.status === 200 && pp.body.companyId === "cmp_kok" && pp.body.preview?.name === "King of Kings", JSON.stringify(pp.body.preview?.name));
const own = await get("/api/my-passport");
ck("without it the admin reads their own", own.body.companyId === "cmp_own_acc", JSON.stringify(own.body.companyId));
const seat = await get("/api/my-company", "u_sub");
ck("the seat itself reads its own company", seat.body.companyId === "cmp_kok" && seat.body.docs?.w9?.fileName);
const stranger = await get("/api/my-passport?companyId=cmp_nobody");
ck("a company this account does not engage is not found", stranger.status === 404, JSON.stringify(stranger));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
