// 081. Messages between an account and the people it already works with,
// server side.
//
// What is pinned, and why each is here rather than assumed:
//
//   NOT A DIRECTORY. A thread can only be started with somebody the caller
//   already works with: its own tenants, its own roster, the owners of its own
//   buildings -- or, from the other side, the office of the building or the
//   account that hires you. A company that is not on the roster, another
//   account's tenant, and a job the party is not on all answer not_found, the
//   same as an id that does not exist. The contacts list carries nothing else.
//
//   EACH SIDE READS ITS OWN. A tenant reads their own threads and never
//   another tenant's; a project manager narrowed to one building reads that
//   building's tenants and not the other's. Only a fixture with two buildings
//   and a narrowed manager can tell scoping from "every thread on the account".
//
//   A SUBCONTRACTOR ACCOUNT ANSWERS ITS CLIENT FROM HOME, through its own
//   company, with no seat on the client -- and stops being able to the moment
//   the engagement ends, while the client keeps the history read-only.
//
//   UNREAD IS PER PERSON AND PER SIDE. A teammate's message is not waiting on
//   you, and opening a thread reads it.
//
//   PHOTOS ARE CHECKED. A key under another account's prefix is refused, and
//   a photo is served only to somebody on the thread.
//
//   THE EMAIL GOES ONCE. After the wait, to whoever has not read it, honoring
//   their own email setting, and a second run sends nothing.
//
//   node --no-warnings scripts/messaging-test.mjs

import { readFileSync } from "node:fs";
import { makeD1, freshDb, makeR2 } from "./lib/d1-sqlite.mjs";
import { runCheck } from "./lib/check-sql.mjs";
import { threadKey, partyShapeOk, sideOf, validMessage, mayEditMessage, messageDeleteKind, owesEmail,
  NOTIFY_AFTER_MS, EDIT_WINDOW_MS, looksLikeTime, jobSeedFrom, replyTextFrom, tokenFromAddress,
  REPLY_MARKER } from "../shared/messaging.js";

let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };

const { default: worker, handleInboundEmail } = await import("../worker/index.js");
const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");

// acc1 (Cascade, a property manager) runs p1 and p3, and p4, which acc4 owns.
// Tenants: t1 at p1 (reported j1), t2 at p3. pm3 is narrowed to p3. own1 is
// an owner seat on p1. Its roster: cmp1 (a contractor seat, sub1, holds a work
// order on j1), and cmp3, which is Pacific's own company (acc3, admin pac).
// acc2 (Sound) is somebody else entirely, with its own tenant x.
const seed = () => {
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO companies(id,company) VALUES ('cmp1','Sam Plumbing'),('cmp3','Pacific Apartment Maintenance'),
      ('cmp_x','Stranger Roofing');
    INSERT INTO accounts(id,name,subdomain,kind,company_id) VALUES
      ('acc1','Cascade Management','cascade','property_manager',NULL),
      ('acc2','Sound PM','sound','property_manager',NULL),
      ('acc3','Pacific','pacific','subcontractor','cmp3'),
      ('acc4','Lake Owners','lake','building_owner',NULL);
    INSERT INTO properties(id,account_id,owner_account_id,name,city,state) VALUES
      ('p1','acc1','acc1','Rainier Apartments','Tacoma','WA'),
      ('p3','acc1','acc1','Harbor House','Olympia','WA'),
      ('p4','acc1','acc4','Lake House','Tacoma','WA'),
      ('p9','acc2','acc2','Elsewhere Flats','Spokane','WA');
    INSERT INTO users(id,name,email,notify) VALUES
      ('admin','Ann Admin','admin@cascade.test',NULL),
      ('pm3','Pat Narrow','pm3@cascade.test',NULL),
      ('t1','Tess Tenant','tess@home.test',NULL),
      ('t2','Olly Olympia','olly@home.test','{"email":false}'),
      ('own1','Owen Owner','owen@own.test',NULL),
      ('sub1','Sam Sub','sam@sub.test',NULL),
      ('pac','Juan Soto','juan@pacific.test',NULL),
      ('oa','Lena Lake','lena@lake.test',NULL),
      ('x','Xena Other','x@sound.test',NULL),
      ('farad','Far Admin','far@sound.test',NULL);
    INSERT INTO memberships(id,user_id,account_id,role,company_id,unit) VALUES
      ('m_admin','admin','acc1','admin',NULL,NULL),
      ('m_pm3','pm3','acc1','pm',NULL,NULL),
      ('m_t1','t1','acc1','tenant',NULL,'4B'),
      ('m_t2','t2','acc1','tenant',NULL,'1'),
      ('m_own1','own1','acc1','owner',NULL,NULL),
      ('m_sub1','sub1','acc1','contractor','cmp1',NULL),
      ('m_pac','pac','acc3','admin',NULL,NULL),
      ('m_oa','oa','acc4','admin',NULL,NULL),
      ('m_x','x','acc2','tenant',NULL,'9'),
      ('m_far','farad','acc2','admin',NULL,NULL);
    INSERT INTO membership_properties(membership_id,property_id) VALUES
      ('m_pm3','p3'),('m_t1','p1'),('m_t2','p3'),('m_own1','p1'),('m_x','p9');
    INSERT INTO engagements(id,account_id,company_id,status) VALUES
      ('e1','acc1','cmp1','active'),('e3','acc1','cmp3','active');
    INSERT INTO jobs(id,account_id,title,property_id,requested_by,status) VALUES
      ('j1','acc1','Leaking sink','p1','t1','active'),
      ('j2','acc1','Hall lights','p3',NULL,'active');
    INSERT INTO work_orders(id,wo_number,job_id,trade,company_id,engagement_id,status) VALUES
      ('wo1','WO-1','j1','plumbing','cmp1','e1','pending');
  `);
  return db;
};

const sent = [];
// 083: what Resend hands back for a received email, by id, and raw downloads.
const RECEIVED = new Map(), DOWNLOADS = new Map();
const fetched = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  const rm = url.match(/mail\.test\/emails\/receiving\/([^/?]+)$/);
  if (rm) {
    fetched.push({ url, auth: (init.headers || {}).Authorization });
    const got = RECEIVED.get(decodeURIComponent(rm[1]));
    return got ? new Response(JSON.stringify(got), { headers: { "Content-Type": "application/json" } })
      : new Response("{}", { status: 404 });
  }
  if (DOWNLOADS.has(url)) return new Response(DOWNLOADS.get(url));
  if (url.includes("mail.test")) sent.push(JSON.parse(String(init.body || "{}")));
  return new Response(JSON.stringify({ id: "em_" + sent.length }), { headers: { "Content-Type": "application/json" } });
};
const envOf = (db) => ({ DB: makeD1(db), FILES: makeR2(), CRON_SECRET: "cron",
  RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <no-reply@subsub.work>", RESEND_API_BASE: "https://mail.test" });
const SEATS = { admin: "acc1", pm3: "acc1", t1: "acc1", t2: "acc1", own1: "acc1", sub1: "acc1",
  pac: "acc3", oa: "acc4", x: "acc2", farad: "acc2" };
const call = async (env, who, path, opts = {}) => {
  const r = await worker.fetch(new Request(`https://api.subsub.work/api${path}`, {
    ...opts, headers: { "Content-Type": "application/json", "X-User-Id": who, "X-Account-Id": SEATS[who], ...(opts.headers || {}) },
  }), env);
  return [r.status, await r.json().catch(() => ({}))];
};
const start = (env, who, body) => call(env, who, "/threads", { method: "POST", body: JSON.stringify(body) });
const say = (env, who, id, body) => call(env, who, `/threads/${id}/messages`, { method: "POST", body: JSON.stringify(typeof body === "string" ? { body } : body) });
const list = async (env, who) => (await call(env, who, "/threads"))[1];

console.log("\n-- the rules, before any of it reaches a database --");
{
  const k = (o) => threadKey({ accountId: "a", kind: "crew", partyCompanyId: "c", ...o });
  ck("one key per party, general and per job", k({}) !== k({ jobId: "j" }) && k({}) === k({}));
  ck("a user id and a company id cannot collide", threadKey({ accountId: "a", kind: "crew", partyCompanyId: "z" })
    !== threadKey({ accountId: "a", kind: "crew", partyUserId: "z" }));
  ck("an owner's general thread is per building", threadKey({ accountId: "a", kind: "owner", partyUserId: "o", propertyId: "p1" })
    !== threadKey({ accountId: "a", kind: "owner", partyUserId: "o", propertyId: "p2" }));
  ck("a thread names exactly the party its kind needs",
    partyShapeOk({ kind: "tenant", partyUserId: "u" }) && !partyShapeOk({ kind: "tenant", partyUserId: "u", partyCompanyId: "c" })
    && !partyShapeOk({ kind: "owner", partyUserId: "u", partyAccountId: "a", propertyId: "p" })
    && !partyShapeOk({ kind: "owner", partyUserId: "u" }));
  const t = { accountId: "acc1", kind: "tenant", partyUserId: "t1", propertyId: "p1" };
  ck("the running team is home", sideOf(t, { accountId: "acc1", role: "admin" }) === "home");
  ck("a manager narrowed to another building is neither", sideOf(t, { accountId: "acc1", role: "pm", propertyIds: ["p3"] }) === null);
  ck("the named tenant is the party", sideOf(t, { accountId: "acc1", role: "tenant", userId: "t1" }) === "party");
  ck("another tenant is neither", sideOf(t, { accountId: "acc1", role: "tenant", userId: "t2" }) === null);
  ck("a contractor seat cannot read a tenant thread", sideOf(t, { accountId: "acc1", role: "contractor", companyId: "cmp1" }) === null);
  const crew = { accountId: "acc1", kind: "crew", partyCompanyId: "cmp3" };
  ck("a company's own team is the party from home", sideOf(crew, { accountId: "acc3", role: "admin", ownCompanyId: "cmp3" }) === "party");
  ck("but not a tenant of that account", sideOf(crew, { accountId: "acc3", role: "tenant", ownCompanyId: "cmp3" }) === null);
  ck("a narrowed manager still reads a general crew thread", sideOf(crew, { accountId: "acc1", role: "pm", propertyIds: ["p3"] }) === "home");
  ck("an empty message is refused", validMessage({ body: "   " }).error === "empty");
  ck("a key outside the prefix is refused", validMessage({ photos: ["acc2/message-photo/x.jpg"] }, { keyPrefix: "acc1/message-photo/" }).error === "bad_photo");
  ck("a photo alone is a message", !validMessage({ photos: [{ key: "acc1/message-photo/a.jpg" }] }, { keyPrefix: "acc1/message-photo/" }).error);
  const now = Date.now();
  const m = { authorUserId: "u", createdAt: new Date(now - 60000).toISOString() };
  ck("the author may correct a typo", mayEditMessage(m, "u"));
  ck("nobody else may", !mayEditMessage(m, "v"));
  ck("and still after ten minutes", mayEditMessage({ ...m, createdAt: new Date(now - EDIT_WINDOW_MS - 1000).toISOString() }, "u"));
  const mm = { authorUserId: "u", authorSide: "home" };
  ck("the author deletes for everybody", messageDeleteKind(mm, "u", "home") === "everyone");
  ck("the other side deletes for themselves", messageDeleteKind(mm, "v", "party") === "me");
  ck("a teammate may not delete it", messageDeleteKind(mm, "w", "home") === null);
  const old = new Date(now - NOTIFY_AFTER_MS - 1000).toISOString();
  ck("an unread message past the wait owes an email", owesEmail({ latestOtherAt: old, nowMs: now }));
  ck("not before the wait", !owesEmail({ latestOtherAt: new Date(now - 1000).toISOString(), nowMs: now }));
  ck("not once read", !owesEmail({ latestOtherAt: old, readAt: new Date(now).toISOString(), nowMs: now }));
  ck("not twice", !owesEmail({ latestOtherAt: old, notifiedAt: new Date(now).toISOString(), nowMs: now }));
}

console.log("\n-- a tenant and the office --");
{
  const db = seed(); const env = envOf(db);
  const [s1, r1] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "Is anyone coming about the sink?" });
  ck("a tenant writes to their building's office", s1 === 201 && !!r1.thread?.id, `${s1} ${JSON.stringify(r1).slice(0, 200)}`);
  ck("the thread sits at their building", r1.thread?.propertyId === "p1");
  const [s2] = await start(env, "t1", { kind: "tenant", partyUserId: "t2", body: "hi" });
  ck("a tenant cannot open a thread naming somebody else", s2 === 404, String(s2));
  const a = await list(env, "admin");
  const th = a.threads?.find((t) => t.id === r1.thread.id);
  ck("the office sees it, unread", th?.unread === 1 && th?.side === "home" && th?.partyName === "Tess Tenant", JSON.stringify(th));
  ck("with their unit and building", th?.unit === "4B" && th?.propertyName === "Rainier Apartments");
  const pm = await list(env, "pm3");
  ck("a manager narrowed to the other building does not", !pm.threads?.some((t) => t.id === r1.thread.id), JSON.stringify(pm));
  const [s3] = await call(env, "pm3", `/threads/${r1.thread.id}`);
  ck("and opening it by id answers not_found", s3 === 404, String(s3));
  const [s4] = await call(env, "t2", `/threads/${r1.thread.id}`);
  ck("another tenant cannot open it either", s4 === 404);
  const [s5, r5] = await call(env, "admin", `/threads/${r1.thread.id}`);
  ck("opening it reads it", s5 === 200 && r5.messages?.length === 1 && (await list(env, "admin")).threads.find((t) => t.id === r1.thread.id).unread === 0);
  await say(env, "admin", r1.thread.id, "Yes -- Sam is booked for Tuesday.");
  const tt = (await list(env, "t1")).threads?.find((t) => t.id === r1.thread.id);
  ck("the tenant now has one unread, from the office", tt?.unread === 1 && tt?.side === "party" && tt?.lastSide === "home", JSON.stringify(tt));
  ck("and their own message never counted against them", tt?.unread === 1);
  const [s6, r6] = await start(env, "t1", { kind: "tenant", partyUserId: "t1" });
  ck("starting again finds the same thread", s6 === 201 && r6.thread.id === r1.thread.id);
  const [s7] = await say(env, "t1", r1.thread.id, "   ");
  ck("an empty message is refused", s7 === 400);
  // A teammate's message is not waiting on you: pm3 reads Olly's building.
  const [, ro] = await start(env, "admin", { kind: "tenant", partyUserId: "t2", body: "Your package is at the desk." });
  const po = (await list(env, "pm3")).threads?.find((t) => t.id === ro.thread.id);
  ck("a teammate's message is not unread for you", po && po.unread === 0 && po.side === "home", JSON.stringify(po));
  ck("but it is for the tenant", (await list(env, "t2")).threads?.find((t) => t.id === ro.thread.id)?.unread === 1);
  const [sx] = await call(env, "x", `/threads/${r1.thread.id}`);
  ck("a tenant of another account cannot open it", sx === 404);
}

console.log("\n-- no directory --");
{
  const db = seed(); const env = envOf(db);
  const [s1] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp_x", body: "Want some work?" });
  ck("a company that is not on the roster cannot be written to", s1 === 404, String(s1));
  const [s2] = await start(env, "admin", { kind: "tenant", partyUserId: "x", body: "hello" });
  ck("nor another account's tenant", s2 === 404, String(s2));
  const [, c] = await call(env, "admin", "/message-contacts");
  const labels = (c.contacts || []).map((k) => k.label);
  ck("contacts are the account's own relationships", ["Tess Tenant", "Olly Olympia", "Sam Plumbing",
    "Pacific Apartment Maintenance", "Owen Owner", "Lake Owners"].every((l) => labels.includes(l)), JSON.stringify(labels));
  ck("and nobody else", !labels.includes("Stranger Roofing") && !labels.includes("Xena Other"), JSON.stringify(labels));
  const [, c3] = await call(env, "pm3", "/message-contacts");
  const l3 = (c3.contacts || []).filter((k) => k.kind === "tenant").map((k) => k.label);
  ck("a narrowed manager's tenants are their building's", l3.length === 1 && l3[0] === "Olly Olympia", JSON.stringify(l3));
  const [, ct] = await call(env, "t1", "/message-contacts");
  ck("a tenant's only contact is the office", ct.contacts?.length === 1 && ct.contacts[0].label === "Cascade Management");
}

console.log("\n-- jobs --");
{
  const db = seed(); const env = envOf(db);
  const [s1, r1] = await start(env, "admin", { kind: "tenant", partyUserId: "t1", jobId: "j1", body: "Can you send a photo?" });
  ck("a job thread with the tenant who reported it", s1 === 201 && r1.thread.jobId === "j1" && r1.thread.jobTitle === "Leaking sink");
  const [s2] = await start(env, "admin", { kind: "tenant", partyUserId: "t2", jobId: "j1", body: "?" });
  ck("not with a tenant who has nothing to do with it", s2 === 404);
  const [s3] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp1", jobId: "j1", body: "Parts in?" });
  ck("a job thread with the company holding its work order", s3 === 201);
  const [s4] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp3", jobId: "j1", body: "?" });
  ck("not with a roster company that is not on the job", s4 === 404, String(s4));
  const sub = await list(env, "sub1");
  ck("the contractor seat reads its own job thread", sub.threads?.length === 1 && sub.threads[0].jobId === "j1", JSON.stringify(sub));
  ck("and not the tenant's", !sub.threads?.some((t) => t.kind === "tenant"));
  const [s5] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", jobId: "j2", body: "?" });
  ck("a tenant cannot open a thread on somebody else's job", s5 === 404);
}

console.log("\n-- a subcontractor account answers its client from home --");
{
  const db = seed(); const env = envOf(db);
  const [s1, r1] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp3", body: "Can you take Unit 2?" });
  ck("the client writes to Pacific", s1 === 201);
  const p = await list(env, "pac");
  const pt = p.threads?.find((t) => t.id === r1.thread.id);
  ck("Pacific's own admin sees it at home, as the party", pt?.side === "party" && pt?.unread === 1 && pt?.accountName === "Cascade Management", JSON.stringify(p));
  const [s2] = await say(env, "pac", r1.thread.id, "Yes, Thursday.");
  ck("and answers it with no seat on the client", s2 === 201, String(s2));
  const [, c] = await call(env, "pac", "/message-contacts");
  ck("its contacts are the clients that hire it", c.contacts?.some((k) => k.label === "Cascade Management" && k.start.accountId === "acc1"), JSON.stringify(c.contacts));
  db.exec(`UPDATE engagements SET status = 'ended' WHERE id = 'e3'`);
  const [s3] = await call(env, "pac", `/threads/${r1.thread.id}`);
  ck("once the engagement ends Pacific cannot open it", s3 === 404, String(s3));
  ck("or list it", !(await list(env, "pac")).threads?.some((t) => t.id === r1.thread.id));
  const [s4, r4] = await call(env, "admin", `/threads/${r1.thread.id}`);
  ck("the client keeps the history, read-only", s4 === 200 && r4.messages?.length === 2 && r4.partyGone === true && r4.canPost === false);
  const [s5, r5] = await say(env, "admin", r1.thread.id, "Hello?");
  ck("and cannot write into it", s5 === 409 && r5.error === "party_gone");
}

console.log("\n-- owners --");
{
  const db = seed(); const env = envOf(db);
  const [s1] = await start(env, "own1", { kind: "owner", partyUserId: "own1", propertyId: "p1", body: "How is the roof?" });
  ck("an owner seat writes about its building", s1 === 201, String(s1));
  const [s2] = await start(env, "own1", { kind: "owner", partyUserId: "own1", propertyId: "p3", body: "?" });
  ck("not about a building it does not own", s2 === 404, String(s2));
  const [s3, r3] = await start(env, "oa", { kind: "owner", accountId: "acc1", partyAccountId: "acc4", propertyId: "p4", body: "Any vacancies?" });
  ck("an owning account writes to the manager it appointed", s3 === 201, `${s3} ${JSON.stringify(r3)}`);
  const at = (await list(env, "admin")).threads?.find((t) => t.id === r3.thread?.id);
  ck("the manager sees it, from the owning account", at?.side === "home" && at?.partyName === "Lake Owners", JSON.stringify(at));
  const [s4] = await start(env, "oa", { kind: "owner", accountId: "acc1", partyAccountId: "acc4", propertyId: "p1", body: "?" });
  ck("not about a building it does not own", s4 === 404);
  const [s5] = await start(env, "farad", { kind: "owner", accountId: "acc1", partyAccountId: "acc4", propertyId: "p4", body: "?" });
  ck("and nobody can claim to be the owning account", s5 === 404, String(s5));
}

console.log("\n-- photos and corrections --");
{
  const db = seed(); const env = envOf(db);
  const up = await worker.fetch(new Request("https://api.subsub.work/api/uploads/message-photo/sink.jpg", {
    method: "PUT", body: new Uint8Array([1, 2, 3, 4]),
    headers: { "Content-Type": "image/jpeg", "X-User-Id": "t1", "X-Account-Id": "acc1" } }), env);
  const u = await up.json();
  ck("a tenant may upload a message photo", up.status === 200 && u.key?.startsWith("acc1/message-photo/"), JSON.stringify(u));
  const bad = await worker.fetch(new Request("https://api.subsub.work/api/uploads/message-photo/x.txt", {
    method: "PUT", body: "hello", headers: { "Content-Type": "text/plain", "X-User-Id": "t1", "X-Account-Id": "acc1" } }), env);
  ck("and it is the checked kind", bad.status === 415);
  const [s1, r1] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "Here it is", photos: [{ key: u.key, type: "image/jpeg", name: "sink.jpg" }] });
  ck("a message carries the photo", s1 === 201 && r1.message?.photos?.length === 1);
  const [s2] = await say(env, "t1", r1.thread.id, { body: "x", photos: [{ key: "acc2/message-photo/z.jpg" }] });
  ck("a key from another account is refused", s2 === 400);
  const ph = (who) => worker.fetch(new Request(`https://api.subsub.work/api/threads/${r1.thread.id}/photos/${r1.message.id}/0`,
    { headers: { "X-User-Id": who, "X-Account-Id": SEATS[who] } }), env);
  ck("the office can see the photo", (await ph("admin")).status === 200);
  ck("another tenant cannot", (await ph("t2")).status === 404);
  const [e1, er1] = await call(env, "t1", `/messages/${r1.message.id}`, { method: "PATCH", body: JSON.stringify({ body: "Here it is (under the sink)" }) });
  ck("the author corrects a typo", e1 === 200 && er1.message?.editedAt && er1.message.body.includes("under"));
  const [e2] = await call(env, "admin", `/messages/${r1.message.id}`, { method: "PATCH", body: JSON.stringify({ body: "changed" }) });
  ck("nobody else may", e2 === 403, String(e2));
  db.exec(`UPDATE messages SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = '${r1.message.id}'`);
  const [e3, er3] = await call(env, "t1", `/messages/${r1.message.id}`, { method: "PATCH", body: JSON.stringify({ body: "later" }) });
  ck("and still after ten minutes", e3 === 200 && er3.message?.body === "later", JSON.stringify(er3));

  // Deleting. The office writes to the tenant; the tenant deletes it for
  // themselves, and the office still sees it.
  const [, o1] = await say(env, "admin", r1.thread.id, { body: "We'll send someone Tuesday" });
  const [, o2] = await say(env, "admin", r1.thread.id, { body: "A second note" });
  const read = async (who) => (await call(env, who, `/threads/${r1.thread.id}`))[1].messages.map((x) => x.id);
  const [d1, dr1] = await call(env, "t1", `/messages/${o1.message.id}`, { method: "DELETE" });
  ck("the tenant deletes the office's message for themselves", d1 === 200 && dr1.deleted === "me", JSON.stringify(dr1));
  ck("it is gone from the tenant's view", !(await read("t1")).includes(o1.message.id));
  ck("and still there for the office", (await read("admin")).includes(o1.message.id));
  const [, lst] = await call(env, "t1", `/threads`);
  const lt = (lst.threads || []).find((x) => x.id === r1.thread.id);
  ck("their inbox preview skips it", lt && lt.lastBody === "A second note", JSON.stringify(lt));
  const [d2, dr2] = await call(env, "t1", `/messages/${o2.message.id}`, { method: "DELETE" });
  const [, lst2] = await call(env, "t1", `/threads`);
  const lt2 = (lst2.threads || []).find((x) => x.id === r1.thread.id);
  ck("the preview falls back past every hidden message", d2 === 200 && lt2?.lastBody === "later", JSON.stringify(lt2));
  ck("and the office's preview is unchanged", ((await call(env, "admin", `/threads`))[1].threads || [])
    .find((x) => x.id === r1.thread.id)?.lastBody === "A second note");
  const [e4] = await call(env, "t1", `/messages/${o2.message.id}`, { method: "PATCH", body: JSON.stringify({ body: "mine now" }) });
  ck("nobody edits a message they did not write", e4 === 403);

  // The author deletes their own: gone for everybody, and logged.
  const [d3, dr3] = await call(env, "t1", `/messages/${r1.message.id}`, { method: "DELETE" });
  ck("the author deletes their own for everybody", d3 === 200 && dr3.deleted === "everyone", JSON.stringify(dr3));
  ck("it is gone for the office too", !(await read("admin")).includes(r1.message.id));
  const ev = db.prepare(`SELECT payload FROM events WHERE kind = 'message.deleted' AND subject_id = ?`).get(r1.message.id);
  ck("the event log keeps what it said", ev && JSON.parse(ev.payload).body === "later", JSON.stringify(ev));
  const [d4] = await call(env, "t2", `/messages/${o2.message.id}`, { method: "DELETE" });
  ck("somebody not on the thread cannot delete anything", d4 === 404, String(d4));
}

console.log("\n-- the email --");
{
  const db = seed(); const env = envOf(db);
  const [, r1] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "The water is coming through the ceiling" });
  const [, r2] = await start(env, "admin", { kind: "tenant", partyUserId: "t2", body: "Your package is at the desk." });
  const cron = async () => (await worker.fetch(new Request("https://api.subsub.work/api/cron/message-notify",
    { headers: { Authorization: "Bearer cron" } }), env)).json();
  // 083 emails each message the moment it is sent. The sweep is the net under
  // that: here the immediate sends are taken as having failed, which is the
  // only case it exists for.
  db.exec(`UPDATE message_reads SET notified_at = NULL`);
  sent.length = 0;
  let out = await cron();
  ck("nothing goes before the wait", sent.length === 0, JSON.stringify(out));
  const old = new Date(Date.now() - NOTIFY_AFTER_MS - 60000).toISOString();
  db.exec(`UPDATE messages SET created_at = '${old}'`);
  out = await cron();
  const toAdmin = sent.find((m) => (Array.isArray(m.to) ? m.to : [m.to]).includes("admin@cascade.test"));
  ck("the office is told after the wait", !!toAdmin && /Tess Tenant/.test(toAdmin.subject) && /ceiling/.test(toAdmin.text), JSON.stringify(sent.map((m) => m.to)));
  ck("a tenant who switched email off is not", !sent.some((m) => String(m.to).includes("olly@home.test")), JSON.stringify(out));
  ck("the narrowed manager of the other building is not", !sent.some((m) => String(m.to).includes("pm3@")));
  ck("the email links to the thread", toAdmin?.text?.includes(`thread=${r1.thread.id}`));
  const n = sent.length;
  await cron();
  ck("a second run sends nothing", sent.length === n, String(sent.length));
  // Somebody who has read the thread before: their row exists, so the ledger
  // has to UPDATE it rather than insert one, or every run emails them again.
  await call(env, "admin", `/threads/${r1.thread.id}`);
  await say(env, "t1", r1.thread.id, "Still dripping.");
  db.exec(`UPDATE messages SET created_at = '${new Date(Date.now() - NOTIFY_AFTER_MS - 1000).toISOString()}' WHERE body = 'Still dripping.';
    UPDATE message_reads SET read_at = '${new Date(Date.now() - NOTIFY_AFTER_MS - 5000).toISOString()}', notified_at = '${new Date(Date.now() - NOTIFY_AFTER_MS - 5000).toISOString()}' WHERE user_id = 'admin';`);
  sent.length = 0;
  await cron();
  ck("a new message after reading is emailed once", sent.filter((m) => String(m.to).includes("admin@")).length === 1, String(sent.length));
  await cron();
  ck("and only once", sent.filter((m) => String(m.to).includes("admin@")).length === 1, String(sent.length));
}


console.log("\n-- 083: every message is emailed, and a reply by email comes back --");
{
  const db = seed();
  const env = { ...envOf(db), MESSAGE_REPLY_DOMAIN: "reply.subsub.work" };
  const toOf = (m) => (Array.isArray(m.to) ? m.to : [m.to]).join(",");
  sent.length = 0;
  const [, r1] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "The water is coming through the ceiling" });
  const id = r1.thread.id;
  const toAdmin = sent.find((m) => toOf(m).includes("admin@cascade.test"));
  ck("a message is emailed to the other side at once, with the whole message", !!toAdmin && /ceiling/.test(toAdmin.text)
    && /Tess Tenant/.test(toAdmin.subject), JSON.stringify(sent.map(toOf)));
  ck("not to whoever wrote it, nor a manager narrowed to another building",
    !sent.some((m) => toOf(m).includes("tess@")) && !sent.some((m) => toOf(m).includes("pm3@")), JSON.stringify(sent.map(toOf)));
  const adminTok = tokenFromAddress(toAdmin?.reply_to, "reply.subsub.work");
  ck("it carries a reply address of its own", !!adminTok, String(toAdmin?.reply_to));
  ck("and says replying works, above a marker the reply is cut at",
    /Reply to this email to answer/.test(toAdmin?.text || "") && (toAdmin?.text || "").startsWith(`-- ${REPLY_MARKER} --`));
  ck("the send is recorded, so the sweep does not send it again",
    !!db.prepare(`SELECT notified_at FROM message_reads WHERE thread_id = ? AND user_id = 'admin'`).get(id)?.notified_at);

  // The office answers; Tess left the app long ago.
  db.exec(`UPDATE message_reads SET read_at = '2020-01-01T00:00:00.000Z' WHERE user_id = 't1'`);
  sent.length = 0;
  await say(env, "admin", id, "On it, a plumber is coming");
  const toTess = sent.find((m) => toOf(m).includes("tess@home.test"));
  const tessTok = tokenFromAddress(toTess?.reply_to, "reply.subsub.work");
  ck("an answer is emailed back, with the other person's own address", !!tessTok && tessTok !== adminTok, String(toTess?.reply_to));
  ck("named with the office it comes from", /Ann Admin \(Cascade Management\)/.test(toTess?.subject || ""), toTess?.subject);
  // Somebody reading the thread right now is not emailed about it.
  await call(env, "t1", `/threads/${id}`);
  sent.length = 0;
  await say(env, "admin", id, "He'll call ahead");
  ck("somebody in the conversation right now is not emailed", !sent.some((m) => toOf(m).includes("tess@")), JSON.stringify(sent.map(toOf)));
  db.exec(`UPDATE message_reads SET read_at = '2020-01-01T00:00:00.000Z'`);
  sent.length = 0;
  await say(env, "admin", id, "Also bring towels");
  ck("the same address comes back on the next email", tokenFromAddress(sent.find((m) => toOf(m).includes("tess@"))?.reply_to, "reply.subsub.work") === tessTok);

  // A reply by email.
  const mail = (o) => {
    const raw = o.raw || [`From: ${o.fromName || "Tess"} <${o.from}>`, `To: ${o.to}`, "Subject: Re: message",
      "Content-Type: text/plain; charset=utf-8", "", o.text].join("\r\n");
    return { from: o.envFrom || o.from, to: o.to, raw, rawSize: raw.length, rejected: null, setReject(why) { this.rejected = why; } };
  };
  const count = () => db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?`).get(id).n;
  const before = count();
  sent.length = 0;
  let m = mail({ from: "tess@home.test", to: `m-${tessTok}@reply.subsub.work`,
    text: "Thanks, I'll be home after 3\r\n\r\nOn Thu, Oct 15, 2026 at 10:04 AM Ann Admin <x@y> wrote:\r\n> Also bring towels" });
  let out = await handleInboundEmail(m, env);
  const last = db.prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1`).get(id);
  ck("a reply by email is added to the conversation", out.ok && count() === before + 1 && !m.rejected, JSON.stringify(out));
  ck("as that person, on their side, without the quoted part", last.author_user_id === "t1" && last.author_side === "party"
    && last.body === "Thanks, I'll be home after 3", JSON.stringify(last));
  ck("and the other side is emailed about it in turn", sent.some((m2) => toOf(m2).includes("admin@") && /after 3/.test(m2.text)), JSON.stringify(sent.map(toOf)));
  out = await handleInboundEmail(mail({ from: "tess@home.test", to: `m-${tessTok}@reply.subsub.work`,
    text: "Thanks, I'll be home after 3\r\n\r\nOn Thu wrote:\r\n> x" }), env);
  ck("the same email delivered twice is one message", count() === before + 1 && !!out.duplicate, JSON.stringify(out));

  m = mail({ from: "someone@else.test", to: `m-${tessTok}@reply.subsub.work`, text: "Forwarded and answered by somebody else" });
  out = await handleInboundEmail(m, env);
  ck("a reply from any other address is refused, with a reason", !!m.rejected && count() === before + 1, String(m.rejected));
  m = mail({ from: "tess@home.test", envFrom: "tess@home.test", fromName: "Tess", to: `m-${adminTok}@reply.subsub.work`, text: "using Ann's address" });
  out = await handleInboundEmail(m, env);
  ck("nor can somebody use another person's reply address", !!m.rejected && count() === before + 1, String(m.rejected));
  m = mail({ from: "tess@home.test", to: "m-aaaaaaaaaaaaaaaaaaaaaaaa@reply.subsub.work", text: "hello" });
  await handleInboundEmail(m, env);
  ck("an address nobody was given is refused", !!m.rejected, String(m.rejected));
  m = mail({ from: "tess@home.test", to: `m-${tessTok}@reply.subsub.work`, text: "\r\nOn Thu wrote:\r\n> only the quote" });
  await handleInboundEmail(m, env);
  ck("a reply with nothing above the quote is refused, not stored empty", !!m.rejected && count() === before + 1, String(m.rejected));

  // A photo in the reply.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const raw = ["From: Tess <tess@home.test>", `To: m-${tessTok}@reply.subsub.work`, "Subject: Re: photo",
    "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b1"', "", "--b1",
    "Content-Type: text/plain; charset=utf-8", "", "Here is the stain", "--b1",
    'Content-Type: image/png; name="stain.png"', 'Content-Disposition: attachment; filename="stain.png"',
    "Content-Transfer-Encoding: base64", "", png, "--b1--", ""].join("\r\n");
  m = mail({ from: "tess@home.test", to: `m-${tessTok}@reply.subsub.work`, raw });
  out = await handleInboundEmail(m, env);
  const withPhoto = db.prepare(`SELECT photos FROM messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1`).get(id);
  const ph = JSON.parse(withPhoto?.photos || "[]");
  ck("a photo in the reply comes with it, stored under the account", out.ok && ph.length === 1 && ph[0].key.startsWith("acc1/message-photo/")
    && ph[0].type === "image/png", JSON.stringify({ out, ph }));
  const [ps] = await call(env, "admin", `/threads/${id}/photos/${out.messageId}/0`);
  ck("and the office can open it", ps === 200, String(ps));

  // Somebody who has gone can no longer answer by email either.
  db.exec(`DELETE FROM memberships WHERE id = 'm_t1'`);
  m = mail({ from: "tess@home.test", to: `m-${tessTok}@reply.subsub.work`, text: "Am I still here?" });
  await handleInboundEmail(m, env);
  ck("a tenant who has moved out is refused", !!m.rejected && !db.prepare(`SELECT 1 FROM messages WHERE body = 'Am I still here?'`).get(), String(m.rejected));
  // And the office cannot write by email to somebody who has gone, which the
  // app refuses too (party_gone): the office's own seat is still there, so
  // only the live check can stop it.
  m = mail({ from: "admin@cascade.test", fromName: "Ann", to: `m-${adminTok}@reply.subsub.work`, text: "Are you still there?" });
  await handleInboundEmail(m, env);
  ck("nor can the office write by email to a tenant who has gone", !!m.rejected
    && !db.prepare(`SELECT 1 FROM messages WHERE body = 'Are you still there?'`).get(), String(m.rejected));
}
{
  const db = seed(); const env = envOf(db);
  sent.length = 0;
  const [, r1] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "No reply domain here" });
  const e = sent.find((m) => String(m.to).includes("admin@"));
  ck("with no reply domain the email still goes, says to answer in the app, and carries no reply address",
    !!e && !e.reply_to && /answer in SubSub/.test(e.text), JSON.stringify(e));
  const m = { from: "tess@home.test", to: "m-aaaaaaaaaaaaaaaaaaaaaaaa@reply.subsub.work", raw: "x", rawSize: 1, rejected: null, setReject(w) { this.rejected = w; } };
  await handleInboundEmail(m, env);
  ck("and a reply is refused rather than lost", !!m.rejected && !!r1.thread);
}
{
  const t = (x) => replyTextFrom(x);
  ck("Gmail's quote is cut", t("Yes Tuesday works\n\nOn Thu, Oct 15, 2026 at 10:04 AM Sound <a@b> wrote:\n> hi") === "Yes Tuesday works");
  ck("a quote line wrapped onto two lines is cut", t("Fine.\n\nOn Thu, Oct 15, 2026 at 10:04 AM Sound Property\nManagement <a@b> wrote:\n> q") === "Fine.");
  ck("Outlook's original message is cut", t("Thanks\n\n-----Original Message-----\nFrom: x") === "Thanks");
  ck("our own marker is cut", t(`A\n\n-- ${REPLY_MARKER} --\nold`) === "A");
  ck("a phone signature goes", t("ok\n\nSent from my iPhone") === "ok");
  ck("a reply address is read whatever its case, and a short one is not", tokenFromAddress("M-ABCDEFGHIJKLMNOPQRSTUVWX@Reply.SubSub.work", "reply.subsub.work") === "abcdefghijklmnopqrstuvwx"
    && tokenFromAddress("m-short@reply.subsub.work", "reply.subsub.work") === null
    && tokenFromAddress("m-abcdefghijklmnopqrstuvwx@other.test", "reply.subsub.work") === null);
}

console.log("\n-- one email per inbox, however many seats somebody reads from --");
{
  // Juan runs Pacific (acc3) and, having accepted Cascade's connect request,
  // also holds a contractor seat on Cascade for Pacific's company. Both seats
  // read the crew thread. A second user row carries his address as well.
  const db = seed();
  db.exec(`INSERT INTO memberships(id,user_id,account_id,role,company_id) VALUES ('m_pac_c','pac','acc1','contractor','cmp3');
    INSERT INTO users(id,name,email,notify) VALUES ('pac2','Juan S','JUAN@pacific.test',NULL);
    INSERT INTO memberships(id,user_id,account_id,role,company_id) VALUES ('m_pac2','pac2','acc1','contractor','cmp3');`);
  const env = { ...envOf(db), MESSAGE_REPLY_DOMAIN: "reply.subsub.work" };
  const toOf = (m) => (Array.isArray(m.to) ? m.to : [m.to]).join(",").toLowerCase();
  sent.length = 0;
  const [, r] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp3", body: "Can you look at unit 4B?" });
  const juan = sent.filter((m) => toOf(m).includes("juan@pacific.test"));
  ck("one message is one email to one inbox, not one per seat", juan.length === 1, JSON.stringify(sent.map(toOf)));
  const tok = tokenFromAddress(juan[0]?.reply_to, "reply.subsub.work");
  const seat = db.prepare(`SELECT user_id, account_id FROM message_reply_tokens WHERE token = ?`).get(tok);
  ck("and it is issued for his own account's seat, the one he answers clients from",
    seat?.user_id === "pac" && seat?.account_id === "acc3", JSON.stringify(seat));
  // The digest twenty minutes on, if nobody read it: one email, not two.
  db.exec(`UPDATE message_reads SET notified_at = NULL`);
  db.exec(`UPDATE messages SET created_at = '${new Date(Date.now() - NOTIFY_AFTER_MS - 60000).toISOString()}'`);
  sent.length = 0;
  await worker.fetch(new Request("https://api.subsub.work/api/cron/message-notify",
    { headers: { Authorization: "Bearer cron" } }), env);
  const digests = sent.filter((m) => toOf(m).includes("juan@pacific.test"));
  ck("the digest also goes once to that inbox", digests.length === 1, JSON.stringify(sent.map(toOf)));
  ck("(the thread was there to be owed)", !!r?.thread?.id);

  // Somebody testing both sides with one address: Pacific writes back, and
  // the office's admin row carries Juan's address too. He wrote it; his
  // inbox does not get it back.
  db.exec(`UPDATE users SET email = 'Juan@Pacific.test' WHERE id = 'admin'`);
  db.exec(`UPDATE message_reads SET read_at = NULL, notified_at = NULL`);
  sent.length = 0;
  await say(env, "pac", r.thread.id, "On my way");
  ck("a message is never emailed to the address it was written from",
    !sent.some((m) => toOf(m).includes("juan@pacific.test")), JSON.stringify(sent.map(toOf)));
  db.exec(`UPDATE users SET email = 'admin@cascade.test' WHERE id = 'admin'`);
  db.exec(`UPDATE message_reads SET read_at = NULL, notified_at = NULL`);
  sent.length = 0;
  await say(env, "pac", r.thread.id, "Running late");
  ck("(while the office's own address still gets it)", sent.some((m) => toOf(m).includes("admin@cascade.test")), JSON.stringify(sent.map(toOf)));
}

console.log("\n-- 083: a reply through Resend's inbound webhook --");
{
  const db = seed();
  const secretBytes = new Uint8Array(24).map((_, i) => i * 7 + 3);
  const SECRET = "whsec_" + Buffer.from(secretBytes).toString("base64");
  const env = { ...envOf(db), MESSAGE_REPLY_DOMAIN: "reply.subsub.work", RESEND_WEBHOOK_SECRET: SECRET,
    RESEND_INBOUND_API_KEY: "re_full" };
  const { createHmac } = await import("node:crypto");
  const post = async (event, { sign = true, ts = Math.floor(Date.now() / 1000), envOver = env } = {}) => {
    const body = JSON.stringify(event);
    const id = "msg_" + Math.random().toString(36).slice(2);
    const sig = createHmac("sha256", Buffer.from(secretBytes)).update(`${id}.${ts}.${body}`).digest("base64");
    const headers = { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": String(ts),
      "svix-signature": sign ? `v1,${sig}` : "v1,AAAA" };
    const r = await worker.fetch(new Request("https://api.subsub.work/api/inbound/resend", { method: "POST", headers, body }), envOver);
    return [r.status, await r.json().catch(() => ({}))];
  };
  const toOf = (m) => (Array.isArray(m.to) ? m.to : [m.to]).join(",");
  sent.length = 0;
  db.exec(`UPDATE message_reads SET read_at = '2020-01-01T00:00:00.000Z'`);
  const [, r1] = await start(env, "admin", { kind: "tenant", partyUserId: "t1", body: "Can we come Tuesday?" });
  const id = r1.thread.id;
  const tok = tokenFromAddress(sent.find((m) => toOf(m).includes("tess@"))?.reply_to, "reply.subsub.work");
  ck("the office's message reaches the tenant with a reply address", !!tok);
  const count = () => db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?`).get(id).n;
  const before = count();

  let [st] = await post({ type: "email.received", data: { email_id: "e1" } }, { sign: false });
  ck("an unsigned webhook is refused", st === 400, String(st));
  [st] = await post({ type: "email.received", data: { email_id: "e1" } }, { ts: Math.floor(Date.now() / 1000) - 3600 });
  ck("and so is a replayed old one", st === 400, String(st));
  const noSecret = { ...env }; delete noSecret.RESEND_WEBHOOK_SECRET;
  [st] = await post({ type: "email.received", data: {} }, { envOver: noSecret });
  ck("with no signing secret set it is not open to anybody", st === 501, String(st));
  let [st2, b2] = await post({ type: "email.sent", data: {} });
  ck("other events are acknowledged and ignored", st2 === 200 && b2.ignored === "email.sent", JSON.stringify(b2));

  // The body comes back from Resend by id, as text and html fields.
  RECEIVED.set("e1", { id: "e1", from: "Tess <tess@home.test>", to: [`m-${tok}@reply.subsub.work`],
    text: "Tuesday works, after 3\n\nOn Thu, Oct 15, 2026 at 10:04 AM Cascade <x@y> wrote:\n> Can we come Tuesday?", html: "" });
  sent.length = 0; fetched.length = 0;
  [st2, b2] = await post({ type: "email.received", data: { email_id: "e1", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`] } });
  const last = db.prepare(`SELECT * FROM messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1`).get(id);
  ck("a reply through Resend is added to the conversation", st2 === 200 && b2.ok && count() === before + 1
    && last.body === "Tuesday works, after 3" && last.author_user_id === "t1", JSON.stringify({ b2, last }));
  ck("read back from Resend with the inbound key", fetched.length === 1 && fetched[0].auth === "Bearer re_full", JSON.stringify(fetched));
  ck("and the office is emailed about it", sent.some((m) => toOf(m).includes("admin@") && /after 3/.test(m.text)), JSON.stringify(sent.map(toOf)));
  [st2, b2] = await post({ type: "email.received", data: { email_id: "e1", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`] } });
  ck("Resend delivering it twice is one message", count() === before + 1 && b2.duplicate === true, JSON.stringify(b2));

  // A raw download is parsed like Cloudflare's, photo and all.
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  DOWNLOADS.set("https://dl.test/raw-e2", ["From: Tess <tess@home.test>", `To: m-${tok}@reply.subsub.work`, "Subject: Re",
    "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="b1"', "", "--b1", "Content-Type: text/plain; charset=utf-8", "",
    "The stain is here", "--b1", 'Content-Type: image/png; name="s.png"', 'Content-Disposition: attachment; filename="s.png"',
    "Content-Transfer-Encoding: base64", "", png, "--b1--", ""].join("\r\n"));
  RECEIVED.set("e2", { id: "e2", raw: { download_url: "https://dl.test/raw-e2" } });
  [st2, b2] = await post({ type: "email.received", data: { email_id: "e2", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`] } });
  const withPhoto = JSON.parse(db.prepare(`SELECT photos FROM messages WHERE thread_id = ? ORDER BY rowid DESC LIMIT 1`).get(id)?.photos || "[]");
  ck("a raw download is parsed, with its photo", b2.ok && withPhoto.length === 1 && withPhoto[0].type === "image/png", JSON.stringify({ b2, withPhoto }));

  // Refusals: the owner is told why; a stranger is told nothing.
  RECEIVED.set("e3", { id: "e3", from: "someone@else.test", to: [`m-${tok}@reply.subsub.work`], text: "Not Tess" });
  sent.length = 0;
  [st2, b2] = await post({ type: "email.received", data: { email_id: "e3", from: "someone@else.test", to: [`m-${tok}@reply.subsub.work`] } });
  ck("a reply from another address is refused, and answered 200 so it is not retried", st2 === 200 && !!b2.rejected && !db.prepare(`SELECT 1 FROM messages WHERE body = 'Not Tess'`).get(), JSON.stringify(b2));
  ck("and nobody is emailed about it, least of all the stranger", sent.length === 0, JSON.stringify(sent.map(toOf)));
  RECEIVED.set("e4", { id: "e4", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`], text: "\nOn Thu wrote:\n> only quote" });
  sent.length = 0;
  [st2, b2] = await post({ type: "email.received", data: { email_id: "e4", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`] } });
  ck("an empty reply from the owner is refused, and they are told why", !!b2.rejected
    && sent.length === 1 && toOf(sent[0]).includes("tess@home.test") && /empty/.test(sent[0].text), JSON.stringify(sent));
  sent.length = 0;
  [st2, b2] = await post({ type: "email.received", data: { email_id: "missing", from: "tess@home.test", to: [`m-${tok}@reply.subsub.work`] } });
  ck("an email Resend cannot hand back is retried rather than lost", st2 === 500, String(st2));
}

console.log("\n-- 082: what a message is not --");
{
  ck("a day and a clock time looks like a time", looksLikeTime("Tuesday at 9 works for me"));
  ck("so does tomorrow, a date and a bare hour", looksLikeTime("can you come tomorrow") && looksLikeTime("10/14?") && looksLikeTime("around 3"));
  ck("sun damage and a saturated wall do not", !looksLikeTime("sun damage on the deck") && !looksLikeTime("the drywall is saturated"));
  ck("nor does a count", !looksLikeTime("I have 2 kids and a dog"));
  const msgs = [
    { id: "a", authorSide: "party", body: "Old leak, fixed already", photos: [{ index: 0 }], createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "b", authorSide: "home", body: "Thanks", photos: [], createdAt: "2026-01-02T00:00:00.000Z" },
    { id: "c", authorSide: "party", body: "Bathroom fan is rattling\nloud at night", photos: [{ index: 0 }, { index: 1 }], createdAt: "2026-02-01T00:00:00.000Z" },
  ];
  const seed = jobSeedFrom(msgs, "home", "2026-01-15T00:00:00.000Z");
  ck("a job seed is the other side's words since the last job", seed.title === "Bathroom fan is rattling" && !/Old leak/.test(seed.scope) && !/Thanks/.test(seed.scope), JSON.stringify(seed));
  ck("with their photos from then", seed.photos.length === 2 && seed.photos.every((p) => p.messageId === "c"));
  const mine = jobSeedFrom(msgs, "party");
  ck("a tenant's seed is their own words", /Old leak/.test(mine.scope) && /rattling/.test(mine.scope) && !/Thanks/.test(mine.scope));
}

console.log("\n-- 082: the job beside the conversation --");
{
  const db = seed(); const env = envOf(db);
  db.exec(`UPDATE jobs SET approved_at = '2026-10-01 10:00:00', created_at = '2026-10-01 09:00:00' WHERE id = 'j1';
    UPDATE work_orders SET status = 'accepted', issued_at = '2026-10-02 09:00:00', responded_at = '2026-10-02 12:00:00' WHERE id = 'wo1';
    INSERT INTO engagements(id,account_id,company_id,status) VALUES ('e9','acc1','cmp_x','active');
    INSERT INTO work_orders(id,wo_number,job_id,trade,company_id,engagement_id,status,issued_at)
      VALUES ('wo9','WO-9','j1','drywall','cmp_x','e9','pending','2026-10-03 09:00:00');
    INSERT INTO visits(id,account_id,job_id,proposed_by,date,start_time,end_time,status,created_at)
      VALUES ('v1','acc1','j1','admin','2099-10-14','09:00','10:00','proposed','2026-10-01 09:30:00');`);
  const [, ta] = await start(env, "admin", { kind: "tenant", partyUserId: "t1", jobId: "j1", body: "Morning works?" });
  const [, ra] = await call(env, "admin", `/threads/${ta.thread.id}`);
  const cx = ra.context || {};
  ck("a job thread carries the job", cx.job?.title === "Leaking sink" && cx.job.approved === true, JSON.stringify(cx.job));
  ck("and its live window, with whose turn it is", cx.visit?.id === "v1" && Array.isArray(cx.visit.parties) && "turn" in cx.visit, JSON.stringify(cx.visit));
  const kinds = (cx.events || []).map((e) => e.kind);
  ck("and its history from the records", ["job_reported", "job_approved", "wo_issued", "wo_accepted", "visit_proposed"].every((k) => kinds.includes(k)), JSON.stringify(kinds));
  ck("in time order", (cx.events || []).every((e, i, a) => !i || a[i - 1].at <= e.at));
  ck("the office sees every work order", (cx.events || []).filter((e) => e.kind === "wo_issued").length === 2);
  ck("the office may propose a time", cx.canPropose === true && cx.viewerParty === "manager");
  ck("and a message is not an event", !(cx.events || []).some((e) => /Morning works/.test(JSON.stringify(e))));

  const [, tc] = await start(env, "sub1", { kind: "crew", jobId: "j1", body: "Parts in" });
  ck("a crew writing from its own side need not name its company", tc.thread?.partyCompanyId === "cmp1", JSON.stringify(tc));
  const [, rc] = await call(env, "sub1", `/threads/${tc.thread.id}`);
  const ce = rc.context?.events || [];
  ck("a crew sees its own work order", ce.some((e) => e.kind === "wo_issued" && e.company === "Sam Plumbing"), JSON.stringify(ce));
  ck("and not another company's", !ce.some((e) => e.company === "Stranger Roofing"), JSON.stringify(ce));
  ck("and may propose, with its work order to answer through", rc.context?.canPropose === true && rc.context.woId === "wo1" && rc.context.viewerParty === "contractor");

  const [, rt] = await call(env, "t1", `/threads/${ta.thread.id}`);
  const te = rt.context?.events || [];
  ck("the tenant is told who is booked", te.some((e) => e.kind === "wo_booked" && e.company === "Sam Plumbing"), JSON.stringify(te));
  ck("and nothing about work orders", !te.some((e) => /^wo_(issued|accepted|declined|voided)$/.test(e.kind) || e.wo));
  ck("and not a company only offered the job", !te.some((e) => e.company === "Stranger Roofing"));
  ck("the tenant who has to be let in may propose", rt.context?.canPropose === true && rt.context.viewerParty === "tenant");

  const [, to] = await start(env, "own1", { kind: "owner", partyUserId: "own1", jobId: "j1", body: "Any news?" });
  const [, ro] = await call(env, "own1", `/threads/${to.thread.id}`);
  ck("an owner proposes nothing", ro.context?.canPropose === false && ro.context.viewerParty === null, JSON.stringify(ro.context && { canPropose: ro.context.canPropose, vp: ro.context.viewerParty }));
}

console.log("\n-- 082: a job made from a conversation --");
{
  const db = seed(); const env = envOf(db);
  const up = await worker.fetch(new Request("https://api.subsub.work/api/uploads/message-photo/fan.jpg", {
    method: "PUT", body: new Uint8Array([1, 2, 3]),
    headers: { "Content-Type": "image/jpeg", "X-User-Id": "t1", "X-Account-Id": "acc1" } }), env);
  const u = await up.json();
  const [, g] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "The bathroom fan rattles", photos: [{ key: u.key, name: "fan.jpg" }] });
  const job = (extra) => ({ title: "Bathroom fan", propertyId: "p1", trades: ["electrical"], address: "1 Main", ...extra });
  const [sj, rj] = await call(env, "admin", "/jobs", { method: "POST", body: JSON.stringify(job({
    fromThread: { id: g.thread.id, photos: [{ messageId: g.message.id, index: 0 }] } })) });
  ck("the office makes a job from it", sj === 201 && rj.fromThread?.linked === true, `${sj} ${JSON.stringify(rj.fromThread)}`);
  ck("and the photo goes onto the job", rj.fromThread?.photos === 1 && (rj.job?.photos || []).length === 1, JSON.stringify(rj.job?.photos));
  const [, rg] = await call(env, "t1", `/threads/${g.thread.id}`);
  ck("the conversation says so, from the record", (rg.context?.events || []).some((e) => e.kind === "job_linked" && e.jobId === rj.id), JSON.stringify(rg.context));
  const [, rg2] = await call(env, "admin", `/threads/${g.thread.id}`);
  ck("and still no message was written for it", rg2.messages?.length === 1);

  const [, other] = await start(env, "admin", { kind: "tenant", partyUserId: "t2", body: "Hello Olly" });
  const [s2, r2] = await call(env, "t1", "/jobs", { method: "POST", body: JSON.stringify(job({
    reportDetail: { problem: "Fan", words: "rattles" }, fromThread: { id: other.thread.id } })) });
  ck("a tenant cannot link a report to somebody else's conversation", s2 === 201 && r2.fromThread?.linked === false, JSON.stringify(r2.fromThread));
  const [s3, r3] = await call(env, "t1", "/jobs", { method: "POST", body: JSON.stringify(job({
    reportDetail: { problem: "Fan", words: "rattles" }, fromThread: { id: g.thread.id } })) });
  ck("but can link their own report to their own", s3 === 201 && r3.fromThread?.linked === true, JSON.stringify(r3.fromThread));
  const [, jt] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", jobId: "j1", body: "x",
    photos: [{ key: u.key, name: "fan.jpg" }] });
  const [, r4] = await call(env, "admin", "/jobs", { method: "POST", body: JSON.stringify(job({ fromThread: { id: jt.thread.id } })) });
  ck("a job thread is already about a job, so it links nothing", r4.fromThread?.linked === false);
  const [, r5] = await call(env, "admin", "/jobs", { method: "POST", body: JSON.stringify(job({
    fromThread: { id: g.thread.id, photos: [{ messageId: jt.message.id, index: 0 }] } })) });
  ck("a photo from outside the conversation is not carried", r5.fromThread?.linked === true && r5.fromThread.photos === 0, JSON.stringify(r5.fromThread));
  db.exec(`DROP TABLE thread_job_links`);
  const [s6, r6] = await call(env, "admin", "/jobs", { method: "POST", body: JSON.stringify(job({ fromThread: { id: g.thread.id } })) });
  ck("without 082 the job is still made, and the reply names the file", s6 === 201 && r6.fromThread?.linked === false
    && r6.fromThread.migration === "082_thread_job_links", `${s6} ${JSON.stringify(r6.fromThread)}`);
}

console.log("\n-- View as: an admin reads the seat's inbox, not their own --");
{
  const db = seed(); const env = envOf(db);
  const [, tt] = await start(env, "admin", { kind: "tenant", partyUserId: "t1" });
  await say(env, "admin", tt.thread.id, "About your sink");
  const [, ct] = await start(env, "admin", { kind: "crew", partyCompanyId: "cmp1" });
  await say(env, "admin", ct.thread.id, "Can you come Tuesday?");
  const own = (await call(env, "admin", "/threads"))[1].threads.map((x) => x.id);
  ck("the admin's own inbox has both", own.includes(tt.thread.id) && own.includes(ct.thread.id));
  const [, as] = await call(env, "admin", "/threads?asUser=sub1");
  const ids = as.threads.map((x) => x.id);
  ck("viewing as the contractor seat shows only their conversation", ids.length === 1 && ids[0] === ct.thread.id, JSON.stringify(ids));
  ck("read from their side", as.threads[0]?.side === "party" && as.threads[0]?.unread === 1, JSON.stringify(as.threads[0]));
  const [st, one] = await call(env, "admin", `/threads/${ct.thread.id}?asUser=sub1`);
  ck("opening it is a preview, with nothing to send from", st === 200 && one.preview === true && one.canPost === false, JSON.stringify({ st, p: one.preview, c: one.canPost }));
  ck("and it marks nothing read for them", !db.prepare(`SELECT 1 FROM message_reads WHERE user_id = 'sub1' AND read_at IS NOT NULL`).get());
  const [stT] = await call(env, "admin", `/threads/${tt.thread.id}?asUser=sub1`);
  ck("and their preview cannot open the tenant's conversation", stT === 404, String(stT));
  const pmView = (await call(env, "pm3", "/threads?asUser=t1"))[1].threads.map((x) => x.id).sort().join();
  const pmOwn = (await call(env, "pm3", "/threads"))[1].threads.map((x) => x.id).sort().join();
  ck("a project manager asking gets their own inbox, unchanged", pmView === pmOwn && !pmView.includes(tt.thread.id), `${pmView} / ${pmOwn}`);
  const far = (await call(env, "admin", "/threads?asUser=farad"))[1].threads.map((x) => x.id);
  ck("a user on another account is not a seat to preview: the admin's own inbox comes back",
    far.includes(tt.thread.id) && far.includes(ct.thread.id), JSON.stringify(far));
  const [ps] = await say(env, "admin", `${ct.thread.id}?asUser=sub1`, "x");
  ck("a send never goes as the previewed seat", db.prepare(`SELECT author_user_id FROM messages WHERE body = 'x'`).get()?.author_user_id !== "sub1", String(ps));
}

console.log("\n-- a database without 081 --");
{
  const db = seed(); db.exec(`DROP TABLE messages; DROP TABLE message_reads; DROP TABLE message_threads;`);
  const env = envOf(db);
  const [s, r] = await call(env, "admin", "/threads");
  ck("the inbox names the file to paste", s === 200 && r.migration === "081_messages", JSON.stringify(r));
  const [s2, r2] = await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "hi" });
  ck("and writing says so", s2 === 503 && r2.migration === "081_messages", `${s2} ${JSON.stringify(r2)}`);
}

console.log("\n-- CHECK.sql --");
{
  const db = seed(); const env = envOf(db);
  await start(env, "t1", { kind: "tenant", partyUserId: "t1", body: "hello" });
  ck("a clean database reads zero", runCheck(db).m081_inv_empty_message === 0 && runCheck(db).m081_inv_thread_party === 0);
  db.exec(`INSERT INTO messages(id,thread_id,author_side,body,photos,created_at)
    SELECT 'mbad', id, 'home', '  ', '[]', '2026-01-01T00:00:00.000Z' FROM message_threads LIMIT 1;
    INSERT INTO message_threads(id,thread_key,account_id,kind,party_user_id,party_company_id,created_at,last_at)
    VALUES ('tbad','k-bad','acc1','tenant','t1','cmp1','x','x');`);
  const r = runCheck(db);
  ck("an empty message is counted", r.m081_inv_empty_message === 1, JSON.stringify(r.m081_inv_empty_message));
  ck("a thread with two parties is counted", r.m081_inv_thread_party === 1, JSON.stringify(r.m081_inv_thread_party));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
