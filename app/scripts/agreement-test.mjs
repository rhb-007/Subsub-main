// A subcontractor agreement is between TWO PARTIES.
//
// What this covers is the handful of properties that are easy to destroy by
// accident and that no screen can report:
//
//   IT HANGS OFF THE PAIR. `companies.contract` is one boolean on a row every
//   hiring account shares, so signing with one general contractor read as
//   signed with all of them. A form with both parties' names printed in it
//   makes that unmissable, and the fix has to hold on the ROSTER read, which
//   is the screen that draws the conclusion.
//
//   BOTH SIGNATURES, AND NEITHER SIDE MAY DO THE OTHER'S. A form signed by
//   one side is not a contract. The sub signs and the hiring account
//   countersigns, and nothing is in force until both.
//
//   AN AGREEMENT COUNTS ONLY ONCE ASKED FOR. Before this, every roster
//   counted one against every subcontractor, so a sub whose client never sent
//   an agreement sat permanently short of complete over a document only the
//   hiring account could produce.
//
//   THE HASH IS OF WHAT THEY WERE SHOWN. Recomputed from the stored parties
//   and terms, never carried over from issue and never taken from the
//   request: a caller who could name the hash could sign one document and
//   record another.
//
//   A TEMPLATE VERSION MISS IS LOUD. Rendering a different contract under a
//   heading saying it was signed is worse than rendering nothing, because the
//   wrong contract still reads like a contract.
//
//   node --no-warnings scripts/agreement-test.mjs

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { makeD1, freshDb } from "./lib/d1-sqlite.mjs";

let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };

const { default: worker } = await import("../worker/index.js");
const A = await import("../shared/agreement.js");
const { DOC_KINDS } = await import("../shared/docs.js");

const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");
const M052 = readFileSync(new URL("../worker/migrations/052_agreements.sql", import.meta.url), "utf8");

const GC = "acc_gc", SUB_ACC = "acc_sub";
const SUB_CO = "cmp_bay", OTHER_CO = "cmp_other";

const seed = () => {
  const db = freshDb({ base: SCHEMA, migrations: [M052] });
  db.exec(`
    INSERT INTO companies(id,company,mail_street,city,state,zip,license,insurance,bond,w9,doc_files) VALUES
      ('cmp_gc','Outerhome LLC','1 Pike St','Seattle','WA','98101','OUTERH*111',1,1,1,'{}'),
      ('${SUB_CO}','Bay Roofing Inc','9 Dock Rd','Tacoma','WA','98402','BAYRR*222',1,1,1,
       '{"insurance":"coi.pdf","bond":"bond.pdf","w9":"w9.pdf"}'),
      ('${OTHER_CO}','Other Co','2 Elm','Olympia','WA','98501',NULL,1,1,1,'{}');
    INSERT INTO accounts(id,name,subdomain,kind,plan,company_id) VALUES
      ('${GC}','Outerhome','outerhome','general_contractor','scale','cmp_gc'),
      ('${SUB_ACC}','Bay Roofing','bay','subcontractor','basic','${SUB_CO}'),
      ('acc_pm','Cascade Management','cascade','property_manager','scale',NULL);
    INSERT INTO engagements(id,account_id,company_id,status) VALUES
      ('en1','${GC}','${SUB_CO}','active'),
      ('en2','acc_pm','${SUB_CO}','active'),
      ('en3','${GC}','${OTHER_CO}','active');
    INSERT INTO users(id,name,email) VALUES
      ('u_gc','Dana Ruiz','dana@outerhome.test'),
      ('u_gcpm','Pat Lee','pat@outerhome.test'),
      ('u_sub','Rae Okafor','rae@bay.test'),
      ('u_pm','Jo Kim','jo@cascade.test');
    INSERT INTO memberships(id,user_id,account_id,role) VALUES
      ('m_gc','u_gc','${GC}','admin'),
      ('m_gcpm','u_gcpm','${GC}','pm'),
      ('m_sub','u_sub','${SUB_ACC}','admin'),
      ('m_pm','u_pm','acc_pm','admin');
  `);
  return db;
};

const ENV = (db) => ({ DB: makeD1(db) });

const call = async (env, path, { method = "GET", seat = { u: "u_gc", a: GC }, body, ip } = {}) => {
  const res = await worker.fetch(new Request(`https://api.subsub.work${path}`, {
    method,
    headers: { "X-User-Id": seat.u, "X-Account-Id": seat.a, "Content-Type": "application/json",
      ...(ip ? { "CF-Connecting-IP": ip } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const GC_SEAT = { u: "u_gc", a: GC };
const SUB_SEAT = { u: "u_sub", a: SUB_ACC };

// ---------------------------------------------------------------------------
console.log("-- the document is deterministic, which is what makes the hash mean anything --");
{
  const args = {
    parties: { hiring: { name: "Outerhome LLC", city: "Seattle", state: "WA" },
               sub: { name: "Bay Roofing Inc", city: "Tacoma", state: "WA" } },
    terms: A.validTerms({ governingState: "WA" }),
    issuedOn: "2026-09-30",
  };
  const a = A.canonicalText(A.renderAgreement(args));
  const b = A.canonicalText(A.renderAgreement(args));
  ck("the same inputs render the same bytes", a === b, `${a.length} vs ${b.length}`);
  ck("and different terms render different bytes",
    a !== A.canonicalText(A.renderAgreement({ ...args, terms: A.validTerms({ ...args.terms, paymentDays: 45 }) })));
  ck("and different parties do too",
    a !== A.canonicalText(A.renderAgreement({
      ...args, parties: { ...args.parties, sub: { name: "Somebody Else" } } })));

  // The canonical text is its own function rather than "whatever the screen
  // drew", so a layout change cannot invalidate every signature ever taken.
  const r = A.renderAgreement(args);
  ck("the canonical text carries the template version",
    A.canonicalText(r).includes(`${r.templateId} ${r.templateVersion}`));

  let threw = null;
  try { A.renderAgreement({ ...args, templateVersion: "0.0.1" }); } catch (e) { threw = e?.code; }
  ck("an unknown template version throws rather than drawing a DIFFERENT contract",
    threw === "unknown_template", String(threw));
}

console.log("\n-- it is SUBSUB'S form, with the company filled into it --");
{
  const mk = (kind) => A.renderAgreement({
    parties: { kind, hiring: { name: "Acme Management" }, sub: { name: "Bay Roofing Inc" } },
    terms: A.validTerms({ governingState: "WA" }), issuedOn: "2026-09-30" });

  const gc = mk("general_contractor");
  ck("the title says whose form it is, not whose company sent it",
    gc.title === "SubSub Standard Subcontractor Agreement", gc.title);
  ck("and the hiring company appears as a PARTY rather than in the title",
    !gc.title.includes("Acme") && gc.sections[0].paragraphs[0].includes("Acme Management"),
    gc.title);

  // A general contractor holds the prime contract, so the people they engage
  // work UNDER it. A property manager engages a plumber directly: nobody is
  // sub to anything, and a document calling them a subcontractor describes a
  // chain that does not exist. Same rule `hiresLabel` draws on the roster.
  const pm = mk("property_manager");
  ck("a property manager hires a Contractor, not a Subcontractor",
    pm.title === "SubSub Standard Contractor Agreement"
      && pm.partyTerms.hired === "Contractor" && pm.partyTerms.hiring === "Manager",
    `${pm.title} / ${JSON.stringify(pm.partyTerms)}`);
  ck("a building owner is the Owner", mk("building_owner").partyTerms.hiring === "Owner");
  ck("and a subcontractor passing work down is still a Contractor over a Subcontractor",
    mk("subcontractor").partyTerms.hired === "Subcontractor");
  // A contract rendering with a blank where a party name belongs is worse
  // than one using a slightly formal word.
  ck("an unknown kind gets a neutral pair rather than nothing",
    mk(null).partyTerms.hiring === "Hiring Party" && mk(null).partyTerms.hired === "Contractor");

  // The words are part of the document, so they change the bytes -- which is
  // what makes stamping the kind load-bearing rather than cosmetic.
  ck("the defined terms change the document, so the hash follows them",
    A.canonicalText(gc) !== A.canonicalText(pm));

  // A ${} inside a plain string is five literal characters, not an
  // interpolation. That shipped once in a heading here, and it is the same
  // class as a \\uXXXX escape in JSX text -- invisible in the source, obvious
  // to the reader, and caught by nothing that only checks the document
  // renders. Every kind, because only one heading was ever wrong.
  for (const kind of ["general_contractor", "property_manager", "building_owner",
                      "portfolio_manager", "subcontractor", null]) {
    const r = mk(kind);
    const stray = [r.title, ...r.sections.flatMap((x) => [x.heading, ...x.paragraphs])]
      .filter((t) => String(t).includes("${"));
    ck(`no unrendered interpolation anywhere for ${kind}`, stray.length === 0,
      stray[0] || "");
  }
  // And nothing may render an empty heading or paragraph, which is what a
  // body reading a field that moved would produce.
  const empties = gc.sections.filter((x) => !x.heading.trim() || x.paragraphs.some((p) => !p.trim()));
  ck("and no empty heading or paragraph", empties.length === 0, empties.map((x) => x.id).join(","));
}

console.log("\n-- terms are normalised on the way IN, never only on the way out --");
{
  const t = A.validTerms({ paymentDays: "45", retainageBps: 99999, warrantyMonths: -3,
                           workersComp: 0, governingState: "wa", nonsense: 1 });
  ck("a numeric string becomes a number", t.paymentDays === 45, JSON.stringify(t.paymentDays));
  ck("an out-of-range value is clamped rather than refused", t.retainageBps === 2000, String(t.retainageBps));
  ck("and clamped at the bottom too", t.warrantyMonths === 0, String(t.warrantyMonths));
  ck("a falsy boolean is a boolean", t.workersComp === false, String(t.workersComp));
  ck("a state is upper-cased", t.governingState === "WA", String(t.governingState));
  ck("and an unknown key is dropped rather than stored", !("nonsense" in t));
  ck("an absent field falls back to the default",
    A.validTerms({}).paymentDays === A.defaultTerms().paymentDays);
  // A per-subcontractor override sits on top of the account's own terms; most
  // accounts use one set for everybody, so this is usually a no-op.
  const m = A.mergeTerms({ paymentDays: 45 }, { retainageBps: 500 });
  ck("an override keeps the account's other terms", m.paymentDays === 45 && m.retainageBps === 500,
    JSON.stringify({ p: m.paymentDays, r: m.retainageBps }));
}

console.log("\n-- what counts against a subcontractor, and when --");
{
  ck("with no agreement the three the subcontractor owns are counted",
    JSON.stringify(A.kindsFor(null)) === JSON.stringify(["insurance", "bond", "w9"]),
    JSON.stringify(A.kindsFor(null)));
  ck("and an agreement is NOT, which is the whole point",
    !A.kindsFor(null).includes("contract"));
  ck("once one is issued it counts",
    A.kindsFor({ status: "sent" }).includes("contract"));
  ck("DOC_KINDS itself is untouched -- the hiring side's own list is unchanged",
    JSON.stringify(DOC_KINDS) === JSON.stringify(["insurance", "bond", "contract", "w9"]));

  ck("in force means BOTH signed", A.inForce({ status: "countersigned" })
    && !A.inForce({ status: "signed" }) && !A.inForce({ status: "sent" }));
  // A form the sub signed and nobody countersigned is an offer that was never
  // accepted, so it must not read as a document on file.
  ck("a signed-but-not-countersigned agreement is still outstanding",
    A.agreementDocShape({ status: "signed", source: "subsub_standard" })?.fileName === null);
  ck("and a countersigned one is on file",
    !!A.agreementDocShape({ status: "countersigned", source: "subsub_standard" })?.fileName);
  ck("an agreement does not expire, which docs.js reads as 'does not expire'",
    A.agreementDocShape({ status: "countersigned" }).expiresOn === null);

  // Drawn on both sides at once is how a two-party handshake stalls forever
  // with each side believing the other has it.
  for (const st of ["sent", "signed", "countersigned", "declined", "void"]) {
    const w = A.waitingOn({ status: st, source: "subsub_standard" });
    ck(`'${st}' waits on at most one side`, w === null || typeof w === "string", String(w));
  }
  ck("an uploaded agreement waits on an upload, not a signature",
    A.waitingOn({ status: "sent", source: "uploaded" }) === "sub_upload");
}

console.log("\n-- issuing --");
{
  const db = seed(); const env = ENV(db);

  const before = await call(env, `/api/subs/${SUB_CO}/agreement`);
  ck("before anything, there is no agreement and a preview of what would be sent",
    before.status === 200 && before.body.agreement === null && before.body.preview?.sections?.length > 0,
    `${before.status}`);
  ck("the preview names the two parties from their own records",
    JSON.stringify(before.body.parties?.hiring?.name) === '"Outerhome LLC"'
      && before.body.parties?.sub?.name === "Bay Roofing Inc",
    JSON.stringify(before.body.parties));

  const made = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  ck("issuing one puts it to the subcontractor", made.status === 200
    && made.body.agreement?.status === "sent", `${made.status} ${made.body.agreement?.status}`);
  ck("it waits on them to sign", made.body.agreement?.waitingOn === "sub_sign");
  ck("and is not in force", made.body.agreement?.inForce === false);

  const row = db.prepare(`SELECT * FROM agreements`).get();
  ck("the template version is stamped, not left to be read live later",
    !!row.template_id && !!row.template_version, `${row.template_id}@${row.template_version}`);
  ck("the parties are stamped, so renaming a company cannot change a signed document",
    JSON.parse(row.parties).sub.name === "Bay Roofing Inc");
  ck("the terms are stamped alongside them", !!JSON.parse(row.terms).paymentDays);
  ck("and the governing state comes off the hiring party rather than being guessed",
    row.governing_state === "WA", String(row.governing_state));
  ck("the account KIND is stamped with them, because the defined terms follow it",
    JSON.parse(row.parties).kind === "general_contractor",
    JSON.parse(row.parties).kind);
  ck("so the document calls them a Subcontractor",
    made.body.agreement?.document?.title === "SubSub Standard Subcontractor Agreement",
    made.body.agreement?.document?.title);
  // Changing kind afterwards must not change a document already issued.
  db.exec(`UPDATE accounts SET kind = 'property_manager' WHERE id = '${GC}'`);
  const after = await call(env, `/api/subs/${SUB_CO}/agreement`);
  ck("and re-kinding the account afterwards does not rewrite it",
    after.body.agreement?.document?.title === "SubSub Standard Subcontractor Agreement",
    after.body.agreement?.document?.title);

  // Refused rather than quietly replaced: a live agreement is a document the
  // other party may be reading right now.
  const again = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  ck("issuing a second one is refused rather than superseding the first",
    again.status === 409 && again.body.error === "already_issued",
    `${again.status} ${again.body.error}`);
  ck("and there is still exactly one",
    db.prepare(`SELECT COUNT(*) n FROM agreements`).get().n === 1);

  const notOurs = await call(env, `/api/subs/${OTHER_CO}/agreement`, {
    method: "POST", seat: { u: "u_pm", a: "acc_pm" }, body: {} });
  ck("a company this account does not engage answers not_found, never 403",
    notOurs.status === 404 && notOurs.body.error === "not_found",
    `${notOurs.status} ${notOurs.body.error}`);
}

console.log("\n-- terms set per contractor, a sent one replaced, defaults by choice --");
{
  const db = seed(); const env = ENV(db);
  const made = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST",
    body: { terms: { warrantyMonths: 24 }, hiringParty: { name: "Outerhome Roofing LLC", street: "", city: "" } } });
  ck("a send carries this contractor's terms", made.status === 200
    && JSON.parse(db.prepare(`SELECT terms FROM agreements`).get().terms).warrantyMonths === 24);
  const parties = JSON.parse(db.prepare(`SELECT parties FROM agreements`).get().parties);
  ck("and the company name typed for it, stamped on this agreement", parties.hiring.name === "Outerhome Roofing LLC", parties.hiring.name);
  ck("a blank field keeps the account's own value", parties.hiring.state === "WA", JSON.stringify(parties.hiring));
  ck("and the account's defaults did not move, because nobody asked",
    !db.prepare(`SELECT 1 FROM agreement_terms WHERE account_id = ?`).get(GC));

  const plain = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: { terms: { warrantyMonths: 30 } } });
  ck("a second send without replace is still refused", plain.status === 409 && plain.body.error === "already_issued");

  const rep = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST",
    body: { replace: true, terms: { warrantyMonths: 30 }, saveAsDefault: true } });
  ck("replace sends a new one while the first waits on them", rep.status === 200 && !!rep.body.replaced, `${rep.status} ${rep.body.error || ""}`);
  const rows = db.prepare(`SELECT status, terms FROM agreements ORDER BY rowid`).all();
  ck("the first is kept as superseded, not deleted",
    rows.length === 2 && rows[0].status === "superseded" && rows[1].status === "sent", JSON.stringify(rows.map((r) => r.status)));
  ck("the new one carries the new terms", JSON.parse(rows[1].terms).warrantyMonths === 30);
  const def = db.prepare(`SELECT terms FROM agreement_terms WHERE account_id = ?`).get(GC);
  ck("an admin's tick made them the defaults", rep.body.savedDefault === true && JSON.parse(def?.terms || "{}").warrantyMonths === 30);

  const pm = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", seat: { u: "u_gcpm", a: GC },
    body: { replace: true, terms: { warrantyMonths: 12 }, saveAsDefault: true } });
  ck("a project manager can replace it, but not change the defaults",
    pm.status === 200 && pm.body.savedDefault === "admin_only"
      && JSON.parse(db.prepare(`SELECT terms FROM agreement_terms WHERE account_id = ?`).get(GC).terms).warrantyMonths === 30,
    `${pm.status} ${pm.body.savedDefault}`);

  const live = db.prepare(`SELECT id FROM agreements WHERE status = 'sent'`).get().id;
  await call(env, `/api/my-agreements/${live}/sign`, { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  const late = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: { replace: true, terms: { warrantyMonths: 6 } } });
  ck("once they have signed it, it cannot be replaced", late.status === 409 && late.body.error === "already_issued",
    `${late.status} ${late.body.error}`);
}

console.log("\n-- signing, which takes both parties --");
{
  const db = seed(); const env = ENV(db);
  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  const id = db.prepare(`SELECT id FROM agreements`).get().id;


  const wrongName = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Somebody Else" } });
  ck("a typed name that is not the signer's is refused",
    wrongName.status === 400 && wrongName.body.error === "name_mismatch",
    `${wrongName.status} ${wrongName.body.error}`);

  // A TITLE IS PART OF THE SIGNATURE on SubSub's form, refused before
  // anything is written; and one too long for the line is refused too.
  const noTitle = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor" } });
  ck("signing with no title is refused by name",
    noTitle.status === 400 && noTitle.body.error === "title_required", `${noTitle.status} ${noTitle.body.error}`);
  const longTitle = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "x".repeat(81) } });
  ck("and a title past 80 characters is refused", longTitle.body.error === "title_too_long", longTitle.body.error);
  ck("and neither wrote anything",
    db.prepare(`SELECT status FROM agreements WHERE id = ?`).get(id).status === "sent"
      && !db.prepare(`SELECT 1 FROM agreement_signers WHERE agreement_id = ?`).get(id));

  const signed = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, ip: "203.0.113.7",
      // A hash the caller names is ignored. Signing one document and
      // recording another is the whole thing the hash exists to prevent.
      body: { typedName: "  rae   OKAFOR ", title: "Owner", docSha256: "deadbeef" } });
  ck("a name that matches apart from spacing and case is accepted", signed.status === 200,
    `${signed.status} ${signed.body.error || ""}`);
  ck("it is signed, and waiting on the hiring account",
    signed.body.agreement?.status === "signed"
      && signed.body.agreement?.waitingOn === "hiring_countersign");
  ck("and STILL not in force, because one signature is not a contract",
    signed.body.agreement?.inForce === false);

  const after = db.prepare(`SELECT * FROM agreements WHERE id = ?`).get(id);
  ck("the hash is not the one the caller named",
    after.doc_sha256 !== "deadbeef" && /^[0-9a-f]{64}$/.test(after.doc_sha256 || ""),
    String(after.doc_sha256).slice(0, 16));
  // Recomputed from the STORED parties and terms, which are the same inputs
  // the screen was rendered from -- so what is hashed is what they were shown.
  const expect = A.canonicalText(A.renderAgreement({
    templateId: after.template_id, templateVersion: after.template_version,
    parties: JSON.parse(after.parties), terms: JSON.parse(after.terms),
    issuedOn: String(after.issued_at).slice(0, 10),
  }));
  const { createHash } = await import("node:crypto");
  ck("and it is the hash of the document they were shown",
    after.doc_sha256 === createHash("sha256").update(expect).digest("hex"));
  ck("who signed is recorded, with their name and address",
    after.signed_by === "u_sub" && after.signed_by_name === "Rae Okafor"
      && after.signed_by_email === "rae@bay.test",
    `${after.signed_by_name} / ${after.signed_by_email}`);

  const twice = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  ck("signing twice is refused", twice.status === 409, `${twice.status} ${twice.body.error}`);

  // The two-party rule, from the other direction: the subcontractor may not
  // supply the hiring account's signature.
  const subCounters = await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  ck("the subcontractor cannot countersign on the hiring account's behalf",
    subCounters.status === 404 || subCounters.status === 403,
    `${subCounters.status} ${subCounters.body.error}`);

  const counter = await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", ip: "2001:db8::42", body: { typedName: "Dana Ruiz", title: "President" } });
  ck("the hiring account countersigns", counter.status === 200
    && counter.body.agreement?.status === "countersigned", `${counter.status}`);
  ck("and NOW it is in force", counter.body.agreement?.inForce === true);
  ck("with nobody waiting on anybody", counter.body.agreement?.waitingOn === null);
  // EACH SIGNATURE CARRIES THE ADDRESS IT WAS SIGNED FROM, read off the
  // connection and never the body, and the reply hands both to the screen.
  ck("the subcontractor's signing IP is on the agreement",
    counter.body.agreement?.signedIp === "203.0.113.7", counter.body.agreement?.signedIp);
  ck("and the hiring side's, IPv6 included",
    counter.body.agreement?.countersignedIp === "2001:db8::42", counter.body.agreement?.countersignedIp);

  const both = db.prepare(`SELECT * FROM agreements WHERE id = ?`).get(id);
  ck("both signatures are on the row -- the CHECK.sql invariant",
    !!both.signed_at && !!both.countersigned_at);
  ck("and the hiring signature names its own signer",
    both.countersigned_by === "u_gc" && both.countersigned_by_name === "Dana Ruiz");

  // EACH SIGNATURE CARRIES ITS TITLE AND THE ZONE ITS TIME IS STATED IN, and
  // the zone is the HIRING account's for both: Outerhome is in Washington.
  const rows = Object.fromEntries(db.prepare(`SELECT * FROM agreement_signers WHERE agreement_id = ?`).all(id).map((r) => [r.side, r]));
  ck("the subcontractor's title is recorded", rows.sub?.title === "Owner", JSON.stringify(rows.sub));
  ck("and the hiring signer's", rows.hiring?.title === "President", JSON.stringify(rows.hiring));
  ck("both times are stated in the hiring account's zone, worked out from its state",
    rows.sub?.time_zone === "America/Los_Angeles" && rows.hiring?.time_zone === "America/Los_Angeles",
    `${rows.sub?.time_zone} / ${rows.hiring?.time_zone}`);
  ck("the reply carries both, for the signature block",
    counter.body.agreement?.signers?.sub?.title === "Owner"
      && counter.body.agreement?.signers?.hiring?.timeZone === "America/Los_Angeles",
    JSON.stringify(counter.body.agreement?.signers));
  ck("and the account's zone as it is now, for a signature that predates the stamp",
    counter.body.agreement?.accountTimeZone === "America/Los_Angeles");
  const mine = await call(env, `/api/my-agreements`, { seat: SUB_SEAT });
  ck("the subcontractor's own list carries the signers too",
    (mine.body || []).find((x) => x.id === id)?.signers?.hiring?.title === "President");
}

console.log("\n-- the account's time zone --");
{
  const db = seed(); const env = ENV(db);
  const tz0 = await call(env, `/api/account/time-zone`);
  ck("with nothing chosen it is worked out from the state", tz0.body.timeZone === "America/Los_Angeles" && tz0.body.chosen === null,
    JSON.stringify(tz0.body));
  const bad = await call(env, `/api/account/time-zone`, { method: "PUT", body: { timeZone: "Europe/Paris" } });
  ck("a zone outside the list is refused", bad.status === 400 && bad.body.error === "bad_time_zone", `${bad.status}`);
  const pm = await call(env, `/api/account/time-zone`, { method: "PUT", seat: { u: "u_gcpm", a: GC }, body: { timeZone: "America/Denver" } });
  ck("a project manager cannot change it", pm.status === 403, `${pm.status}`);
  const put = await call(env, `/api/account/time-zone`, { method: "PUT", body: { timeZone: "America/Denver" } });
  ck("an admin sets it", put.status === 200 && put.body.timeZone === "America/Denver", JSON.stringify(put.body));
  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  const id = db.prepare(`SELECT id FROM agreements`).get().id;
  await call(env, `/api/my-agreements/${id}/sign`, { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  ck("and the next signature is stamped in the chosen zone, not the state's",
    db.prepare(`SELECT time_zone FROM agreement_signers WHERE agreement_id = ? AND side = 'sub'`).get(id)?.time_zone === "America/Denver");
  // STAMPED, NOT READ LIVE: changing the zone afterwards does not move it.
  await call(env, `/api/account/time-zone`, { method: "PUT", body: { timeZone: "America/New_York" } });
  ck("and changing the account's zone later leaves the signature where it was",
    db.prepare(`SELECT time_zone FROM agreement_signers WHERE agreement_id = ? AND side = 'sub'`).get(id)?.time_zone === "America/Denver");
  const clear = await call(env, `/api/account/time-zone`, { method: "PUT", body: { timeZone: "" } });
  ck("an empty value goes back to the state", clear.body.timeZone === "America/Los_Angeles" && clear.body.chosen === null, JSON.stringify(clear.body));
}

console.log("\n-- how a signature is dated --");
{
  const S = await import("../shared/signstamp.js");
  ck("D1's timestamp is read as UTC and stated in the zone, to the minute, with AM/PM and the zone's name",
    S.signedStamp("2026-12-12 23:45:00", "America/Los_Angeles") === "December 12, 2026 at 3:45 PM PST",
    S.signedStamp("2026-12-12 23:45:00", "America/Los_Angeles"));
  ck("the day it falls on is the zone's day, not UTC's",
    S.signedStamp("2026-12-13 03:05:00", "America/New_York") === "December 12, 2026 at 10:05 PM EST",
    S.signedStamp("2026-12-13 03:05:00", "America/New_York"));
  ck("daylight saving names itself", /PDT$/.test(S.signedStamp("2026-07-01 17:00:00", "America/Los_Angeles")));
  ck("no zone is stated in UTC and says so", /UTC$/.test(S.signedStamp("2026-12-12 23:45:00", null)));
  ck("every state has a zone", Object.keys(S.STATE_TZ).length === 51);
}

console.log("\n-- the PDF of a fully executed agreement --");
{
  const { agreementPdf } = await import("../src/lib/agreementpdf.js");
  const { PDFDocument } = await import("pdf-lib");
  const doc = A.renderAgreement({ templateId: A.STANDARD_AGREEMENT.id, templateVersion: A.STANDARD_AGREEMENT.version,
    parties: { hiring: { name: "Outerhome LLC", state: "WA" }, sub: { name: "Bay Roofing Inc" } }, terms: {}, issuedOn: "2026-12-12" });
  const bytes = await agreementPdf({ document: doc, agreement: {
    parties: { hiring: { name: "Outerhome LLC" }, sub: { name: "Bay Roofing Inc" } },
    countersignedByName: "Dana Ruiz", countersignedAt: "2026-12-12 23:45:00",
    signedByName: "Rae Okafor \u2264 \u2603", signedAt: "2026-12-13 01:02:00",
    signers: { hiring: { title: "President", timeZone: "America/Los_Angeles" }, sub: { title: "Owner", timeZone: "America/Los_Angeles" } },
    docSha256: "b".repeat(64) } });
  ck("it is a PDF", String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-");
  const back = await PDFDocument.load(bytes);
  ck("titled with the agreement's own title", back.getTitle() === doc.title, back.getTitle());
  ck("and runs to more than one page, the whole document", back.getPageCount() > 1, String(back.getPageCount()));
  ck("a character the standard fonts cannot draw does not fail it", bytes.length > 1000);
}

console.log("\n-- the hiring account may sign FIRST --");
{
  const db = seed(); const env = ENV(db);
  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  const id = db.prepare(`SELECT id FROM agreements`).get().id;

  const first = await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
  ck("the hiring account signs before the subcontractor", first.status === 200, `${first.status} ${first.body.error || ""}`);
  ck("it stays sent, still waiting on them to sign",
    first.body.agreement?.status === "sent" && first.body.agreement?.waitingOn === "sub_sign"
      && first.body.agreement?.inForce === false, JSON.stringify(first.body.agreement && { s: first.body.agreement.status, w: first.body.agreement.waitingOn }));
  ck("and their signature is recorded", !!first.body.agreement?.countersignedAt
    && first.body.agreement?.countersignedByName === "Dana Ruiz");
  ck("and the line says so", A.agreementStateText(first.body.agreement, { subName: "Bay Roofing", hiringName: "you" })
    === "You signed it. Waiting for Bay Roofing to sign.");

  const again = await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
  ck("signing twice is refused by name", again.status === 409 && again.body.error === "already_signed_by_you",
    `${again.status} ${again.body.error}`);

  const subSigns = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  ck("the subcontractor's signature puts it in force in one step",
    subSigns.status === 200 && subSigns.body.agreement?.status === "countersigned"
      && subSigns.body.agreement?.inForce === true && subSigns.body.agreement?.waitingOn === null,
    `${subSigns.status} ${subSigns.body.agreement?.status}`);
  const row = db.prepare(`SELECT * FROM agreements WHERE id = ?`).get(id);
  ck("with both signatures on the row", !!row.signed_at && !!row.countersigned_at);

  // Their own paper is not signed here first: there is no SubSub document.
  const db2 = seed(); const env2 = ENV(db2);
  await call(env2, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: { source: "uploaded" } });
  const up = db2.prepare(`SELECT id, source FROM agreements`).get();
  const upFirst = await call(env2, `/api/agreements/${up.id}/countersign`,
    { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
  ck("an uploaded agreement still waits on them", up.source !== "uploaded"
    || (upFirst.status === 409 && upFirst.body.error === "waiting_on_sub"), `${up.source} ${upFirst.status} ${upFirst.body.error}`);
}

console.log("\n-- the roster, which is where the old bug showed --");
{
  const db = seed(); const env = ENV(db);

  const clean = await call(env, "/api/subs");
  const bay = (clean.body || []).find((s) => s.id === SUB_CO);
  ck("with no agreement a fully-papered subcontractor is complete",
    bay?.docState === "current" && bay?.docAssignable === true,
    `${bay?.docState} assignable=${bay?.docAssignable}`);
  ck("and carries no agreement", bay?.agreement === null, JSON.stringify(bay?.agreement));

  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  const asked = await call(env, "/api/subs");
  const bay2 = (asked.body || []).find((s) => s.id === SUB_CO);
  ck("once asked for, an unsigned agreement is outstanding",
    bay2?.docState === "missing" && bay2?.docAssignable === false,
    `${bay2?.docState} assignable=${bay2?.docAssignable}`);
  ck("and the roster row says which side it is waiting on",
    bay2?.agreement?.waitingOn === "sub_sign", JSON.stringify(bay2?.agreement));

  const id = db.prepare(`SELECT id FROM agreements`).get().id;
  await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  const half = await call(env, "/api/subs");
  const bay3 = (half.body || []).find((s) => s.id === SUB_CO);
  ck("one signature does not make it on file",
    bay3?.docState === "missing", String(bay3?.docState));

  await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
  const done = await call(env, "/api/subs");
  const bay4 = (done.body || []).find((s) => s.id === SUB_CO);
  ck("and with both signatures it is", bay4?.docState === "current"
    && bay4?.docAssignable === true, `${bay4?.docState}`);

  // THE ORIGINAL BUG. One company row, two hiring accounts: an agreement with
  // Outerhome must say nothing at all on Cascade Management's roster.
  const other = await call(env, "/api/subs", { seat: { u: "u_pm", a: "acc_pm" } });
  const bayThere = (other.body || []).find((s) => s.id === SUB_CO);
  ck("another account's roster does not see this agreement",
    bayThere?.agreement === null, JSON.stringify(bayThere?.agreement));
  ck("and is not told the subcontractor has one on file with them",
    bayThere?.docState === "current" && bayThere?.docAssignable === true,
    `${bayThere?.docState}`);
}

console.log("\n-- the subcontractor's own list, across every client --");
{
  const db = seed(); const env = ENV(db);
  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  await call(env, `/api/subs/${SUB_CO}/agreement`,
    { method: "POST", seat: { u: "u_pm", a: "acc_pm" }, body: {} });

  const mine = await call(env, "/api/my-agreements", { seat: SUB_SEAT });
  ck("a subcontractor sees every client's agreement in one list",
    mine.status === 200 && mine.body.length === 2, `${mine.status} ${mine.body.length}`);
  // WHO IS THIS FOR is the whole question when the answer is a different
  // company every row.
  ck("each row names the account it is with",
    mine.body.every((r) => !!r.accountName)
      && mine.body.map((r) => r.accountName).sort().join(",") === "Cascade Management,Outerhome",
    JSON.stringify(mine.body.map((r) => r.accountName)));
  ck("and carries the document itself, not a reference to one",
    mine.body.every((r) => r.document?.sections?.length > 0));
  // The signing IP IS shown now, under each signature, at the owner's word.
  // What still never leaves is the raw row: the screen reads agreementToJs.
  ck("the raw agreement row is never sent to a browser",
    !JSON.stringify(mine.body).includes("signed_ip") && !JSON.stringify(mine.body).includes("signed_by_email"));

  // SCOPED BY `company_id = mine`, read off the seat and never the URL. Seeded
  // directly, because the only way to prove the WHERE clause is to put a row
  // in that it must not return.
  db.exec(`INSERT INTO agreements(id,account_id,company_id,status)
           VALUES ('a_other','${GC}','${OTHER_CO}','sent')`);
  const again = await call(env, "/api/my-agreements", { seat: SUB_SEAT });
  ck("another company's agreement on the same account is not in this list",
    again.body.length === 2 && !again.body.some((r) => r.companyId === OTHER_CO),
    `${again.body.length} rows`);

  // A property manager has no company row by design, so there is nothing for
  // them to be a party to -- and they are told that rather than getting an
  // empty list, which would read as "nobody has sent you one".
  const noCompany = await call(env, "/api/my-agreements", { seat: { u: "u_pm", a: "acc_pm" } });
  ck("an account that cannot be hired is told why, not handed an empty list",
    noCompany.status === 403 && noCompany.body.error === "not_hireable",
    `${noCompany.status} ${noCompany.body.error}`);
}

console.log("\n-- standing terms --");
{
  const db = seed(); const env = ENV(db);
  const got = await call(env, "/api/agreement-terms");
  ck("an account that has never answered gets the defaults",
    got.status === 200 && got.body.terms.paymentDays === A.defaultTerms().paymentDays,
    `${got.status}`);
  ck("and is not requiring one of anybody", got.body.requireByDefault === false);
  // Null until somebody qualified has actually read it. An unreviewed
  // template naming a real firm and a real date reads exactly like a
  // reviewed one, which is why this is not something anybody gets for free.
  ck("the template says whether it has been reviewed, and says no",
    got.body.template.reviewed === null, JSON.stringify(got.body.template.reviewed));

  const set = await call(env, "/api/agreement-terms", { method: "PATCH",
    body: { terms: { paymentDays: "21", retainageBps: 500 },
            hiringParty: { name: "Outerhome LLC", street: "1 Pike St", city: "Seattle", state: "wa" } } });
  ck("terms are saved normalised", set.status === 200 && set.body.terms.paymentDays === 21,
    JSON.stringify(set.body.terms?.paymentDays));
  ck("and the state on the hiring party with them", set.body.hiringParty.state === "WA");
  // The assertion has to read the COLUMN: the read path normalises too, so
  // checking the route's own answer would report a clean shape over a stored
  // one that is not.
  const stored = JSON.parse(db.prepare(`SELECT terms FROM agreement_terms`).get().terms);
  ck("stored as a number, not as the string it arrived as", stored.paymentDays === 21,
    JSON.stringify(stored.paymentDays));

  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST",
    body: { terms: { paymentDays: 45 } } });
  const t = JSON.parse(db.prepare(`SELECT terms FROM agreements`).get().terms);
  ck("a per-subcontractor override sits on top of the account's own terms",
    t.paymentDays === 45 && t.retainageBps === 500,
    JSON.stringify({ p: t.paymentDays, r: t.retainageBps }));

  const pm = await call(env, "/api/agreement-terms", { method: "PATCH",
    seat: { u: "u_gcpm", a: GC }, body: { terms: { paymentDays: 90 } } });
  ck("a project manager cannot rewrite the account's standard terms",
    pm.status === 403, `${pm.status}`);
}

console.log("\n-- an uploaded agreement is the other way to satisfy the same thing --");
{
  const db = seed(); const env = ENV(db);
  const made = await call(env, `/api/subs/${SUB_CO}/agreement`,
    { method: "POST", body: { source: "uploaded" } });
  ck("it can be issued", made.status === 200 && made.body.agreement?.source === "uploaded");
  ck("and waits on an upload rather than a signature",
    made.body.agreement?.waitingOn === "sub_upload");
  ck("there is no document to render, because SubSub did not write it",
    made.body.agreement?.document === null, JSON.stringify(made.body.agreement?.document));

  const id = db.prepare(`SELECT id FROM agreements`).get().id;
  const sign = await call(env, `/api/my-agreements/${id}/sign`,
    { method: "POST", seat: SUB_SEAT, body: { typedName: "Rae Okafor", title: "Owner" } });
  ck("and it cannot be signed in the app, because there is nothing here to sign",
    sign.status === 409 && sign.body.error === "upload_instead",
    `${sign.status} ${sign.body.error}`);

  // WITHOUT THIS IT WAS A DEAD END. The screen told them to upload their
  // signed copy and nothing anywhere moved when they did, so an uploaded
  // agreement sat at `sent` for ever.
  ck("before uploading, it waits on them",
    (await call(env, "/api/subs")).body.find((s) => s.id === SUB_CO)?.agreement?.waitingOn
      === "sub_upload");
  const up = await call(env, `/api/subs/${SUB_CO}/documents/contract`,
    { method: "POST", seat: SUB_SEAT, body: { fileKey: "k/1", fileName: "signed-subcontract.pdf" } });
  ck("uploading the signed copy is accepted", up.status === 200, `${up.status}`);
  const moved = db.prepare(`SELECT * FROM agreements WHERE id = ?`).get(id);
  ck("and it advances the agreement rather than going nowhere",
    moved.status === "signed", String(moved.status));
  ck("recording which file was signed", moved.file_name === "signed-subcontract.pdf",
    String(moved.file_name));
  ck("but NOT to in force -- the hiring account still has to say it is theirs",
    moved.status !== "countersigned");

  // Which is the only way an uploaded agreement ever reaches in force, so the
  // hiring account must be able to countersign one.
  const cs = await call(env, `/api/agreements/${id}/countersign`,
    { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
  ck("the hiring account confirms the paper they got back", cs.status === 200
    && cs.body.agreement?.inForce === true, `${cs.status}`);
  ck("and only then does it count as on file",
    (await call(env, "/api/subs")).body.find((s) => s.id === SUB_CO)?.docState === "current");
}

console.log("\n-- a copy both parties already signed: recorded, not sent, and only ours moves --");
{
  const db = seed();
  db.exec(`UPDATE companies SET email='rae@bay.test' WHERE id='${SUB_CO}'`);
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/emails")) { sent.push(JSON.parse(init.body)); return new Response('{"id":"em"}', { status: 200 }); }
    return realFetch(url, init);
  };
  const env = { ...ENV(db), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <no-reply@subsub.work>" };
  try {
    // Cascade has its own uploaded agreement out to the same company.
    const theirs = await call(env, `/api/subs/${SUB_CO}/agreement`,
      { method: "POST", seat: { u: "u_pm", a: "acc_pm" }, body: { source: "uploaded" } });
    ck("another account's own-paper agreement is out", theirs.status === 200, `${theirs.status}`);
    const before = sent.length;
    const ours = await call(env, `/api/subs/${SUB_CO}/agreement`,
      { method: "POST", body: { source: "uploaded", signedCopy: true } });
    ck("a signed copy is recorded", ours.status === 200 && ours.body.agreement?.source === "uploaded", `${ours.status}`);
    ck("and nobody is emailed to sign paper already signed", sent.length === before && ours.body.emailed === false,
      `${sent.length - before} ${ours.body.emailed}`);
    const up = await call(env, `/api/subs/${SUB_CO}/documents/contract`,
      { method: "POST", body: { fileKey: "acc_gc/contract/1-signed.pdf", fileName: "signed.pdf" } });
    ck("the hiring account uploads the signed copy", up.status === 200, `${up.status}`);
    const mine = db.prepare(`SELECT status FROM agreements WHERE id = ?`).get(ours.body.agreement.id);
    ck("which advances our agreement", mine.status === "signed", mine.status);
    const other = db.prepare(`SELECT status FROM agreements WHERE account_id = 'acc_pm'`).get();
    ck("and leaves Cascade's alone, since that paper was never shown to them",
      other.status === "sent", other.status);
    const cs = await call(env, `/api/agreements/${ours.body.agreement.id}/countersign`,
      { method: "POST", body: { typedName: "Dana Ruiz", title: "President" } });
    ck("confirming it puts it in force", cs.status === 200 && cs.body.agreement?.inForce === true, `${cs.status}`);
  } finally { globalThis.fetch = realFetch; }
}

console.log("\n-- one issued before agreements were emailed gets a first email, not a reminder --");
{
  const db = seed();
  db.exec(`UPDATE companies SET email='rae@bay.test' WHERE id='${SUB_CO}'`);
  db.exec(`INSERT INTO agreements(id,account_id,company_id,source,status,issued_by,terms,parties)
           VALUES ('a_old','${GC}','${SUB_CO}','uploaded','sent','u_gc','{}','{}')`);
  // The issue event as it was written then: no emailed key at all.
  db.exec(`INSERT INTO events(account_id,actor_id,kind,subject_id,payload,created_at)
           VALUES ('${GC}','u_gc','agreement_issued','a_old','{"companyId":"${SUB_CO}","source":"uploaded"}','2026-10-09 10:00:00')`);
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/emails")) { sent.push(JSON.parse(init.body)); return new Response('{"id":"em"}', { status: 200 }); }
    return realFetch(url, init);
  };
  const env = { ...ENV(db), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <no-reply@subsub.work>" };
  try {
    const g = await call(env, `/api/subs/${SUB_CO}/agreement`);
    const s0 = g.body.agreement?.sends?.[0];
    ck("the old send reads as never tried, not as a failed email", s0 && s0.emailed === false && s0.emailTried === false,
      JSON.stringify(s0));
    const re = await call(env, `/api/agreements/a_old/resend`, { method: "POST" });
    ck("pressing it emails them", re.status === 200 && sent.length === 1, `${re.status} ${sent.length}`);
    ck("as the first email, not a reminder", !/Reminder/.test(sent[0]?.subject || "") && !/reminder/i.test(sent[0]?.text || ""),
      sent[0]?.subject);
    ck("and the record says so", re.body.agreement?.sends?.[1]?.firstEmail === true, JSON.stringify(re.body.agreement?.sends));
    const re2 = await call(env, `/api/agreements/a_old/resend`, { method: "POST" });
    ck("the next one is a reminder", re2.status === 200 && /Reminder/.test(sent[1]?.subject || ""), sent[1]?.subject);
  } finally { globalThis.fetch = realFetch; }
}

console.log("\n-- declining, and withdrawing --");
{
  const db = seed(); const env = ENV(db);
  await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  const id = db.prepare(`SELECT id FROM agreements`).get().id;
  const no = await call(env, `/api/my-agreements/${id}/decline`,
    { method: "POST", seat: SUB_SEAT, body: { note: "Our insurer will not agree to clause 5." } });
  ck("a subcontractor may decline", no.status === 200, `${no.status}`);
  ck("and it stops counting against them",
    (await call(env, "/api/subs")).body.find((s) => s.id === SUB_CO)?.docState === "current");
  // The partial index is PARTIAL so that a declined one does not leave the
  // relationship unable to have another -- the ux_wo_transfer_live shape.
  const second = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
  ck("and another can be issued afterwards", second.status === 200, `${second.status}`);
  ck("the declined one is kept, not deleted",
    db.prepare(`SELECT COUNT(*) n FROM agreements WHERE status='declined'`).get().n === 1);

  const id2 = db.prepare(`SELECT id FROM agreements WHERE status='sent'`).get().id;
  const v = await call(env, `/api/agreements/${id2}/void`, { method: "POST" });
  ck("the hiring account may withdraw one", v.status === 200, `${v.status}`);
  ck("withdrawing keeps the record rather than deleting it",
    db.prepare(`SELECT COUNT(*) n FROM agreements WHERE status='void'`).get().n === 1);
}

console.log("\n-- the live index, which is what holds when two arrive at once --");
{
  const db = seed();
  db.exec(`INSERT INTO agreements(id,account_id,company_id,status) VALUES ('a1','${GC}','${SUB_CO}','sent')`);
  let threw = null;
  try {
    db.exec(`INSERT INTO agreements(id,account_id,company_id,status) VALUES ('a2','${GC}','${SUB_CO}','sent')`);
  } catch (e) { threw = String(e.message || e); }
  // Asserted DIRECTLY. The route's own pre-check catches the sequential case,
  // so without this the half that matters under load could go with nothing
  // noticing -- and `freshDb` applies schema.sql AND the migration, so the
  // index has two sources and both have to carry it.
  ck("two live agreements for one pair are refused by the database itself",
    /UNIQUE|constraint/i.test(threw || ""), String(threw).slice(0, 60));
  db.exec(`UPDATE agreements SET status='declined' WHERE id='a1'`);
  db.exec(`INSERT INTO agreements(id,account_id,company_id,status) VALUES ('a3','${GC}','${SUB_CO}','sent')`);
  ck("but a finished one does not block the next",
    db.prepare(`SELECT COUNT(*) n FROM agreements`).get().n === 2);
}

console.log("\n-- and a database without 052 --");
{
  const db = freshDb({ base: SCHEMA, migrations: [] });
  db.exec(`
    INSERT INTO accounts(id,name,subdomain,kind,plan) VALUES ('${GC}','Outerhome','outerhome','general_contractor','scale');
    INSERT INTO companies(id,company) VALUES ('${SUB_CO}','Bay Roofing Inc');
    INSERT INTO engagements(id,account_id,company_id,status) VALUES ('en1','${GC}','${SUB_CO}','active');
    INSERT INTO users(id,name,email) VALUES ('u_gc','Dana Ruiz','dana@outerhome.test');
    INSERT INTO memberships(id,user_id,account_id,role) VALUES ('m_gc','u_gc','${GC}','admin');
    DROP TABLE IF EXISTS agreements;
    DROP TABLE IF EXISTS agreement_terms;
  `);
  const env = ENV(db);
  const r = await call(env, `/api/subs/${SUB_CO}/agreement`);
  ck("is told which migration, not 500",
    r.status === 503 && r.body.migration === "052_agreements",
    `${r.status} ${r.body.migration || r.body.error}`);
  // The roster must keep working on a database that has not run this yet.
  // Reporting a whole roster as broken because one table is missing is worse
  // than the gap it reports.
  const roster = await call(env, "/api/subs");
  ck("and the roster still loads, rather than the whole screen going",
    roster.status === 200, `${roster.status}`);
}

console.log("\n-- the warranty clause, and the terms behind it --");
{
  const parties = {
    kind: "general_contractor",
    hiring: { name: "Outerhome LLC", street: "1 Pike St", city: "Seattle", state: "WA", zip: "98101" },
    sub: { name: "Bay Roofing Inc", street: "4 Dock Rd", city: "Tacoma", state: "WA", zip: "98402" },
  };
  const s9 = (terms) => A.renderAgreement({ parties, terms, issuedOn: "2026-01-15" })
    .sections.find((x) => x.id === "warranty").paragraphs.join(" ");

  const def = A.defaultTerms();
  ck("the warranty runs three years by default", def.warrantyMonths === 36, String(def.warrantyMonths));
  // Quoted in years by everybody who sells one, so "36 months" is a number
  // somebody has to convert in their head on a document they are signing.
  ck("and reads as years rather than months", /runs for 3 years from the date/.test(s9(def)), s9(def));
  ck("a whole year is singular", /runs for 1 year from/.test(s9({ ...def, warrantyMonths: 12 })));
  ck("and a part year stays in months",
    /runs for 18 months from/.test(s9({ ...def, warrantyMonths: 18 })));

  // TWO OBLIGATIONS, NOT ONE. "Within a reasonable time" alone cannot
  // distinguish a subcontractor coming on Thursday from one who is never
  // coming, and by the time it can, the leak has run for a fortnight.
  ck("a defect notice has to be answered within the response time",
    /acknowledge the notice within 48 business hours/.test(s9(def)), s9(def));
  ck("and the repair itself still gets a reasonable time",
    /correct the defect at its own expense within a reasonable time/.test(s9(def)));
  ck("the response time is the account's to change",
    /within 12 business hours/.test(s9({ ...def, warrantyResponseHours: 12 })));
  ck("and reads singular at one", /within 1 business hour of/.test(s9({ ...def, warrantyResponseHours: 1 })));
  // BUSINESS HOURS ARE DEFINED IN THE DOCUMENT. 48 clock hours from a Friday
  // afternoon is a Sunday, so the operative number has to say what it counts.
  ck("and what a business hour is, is said rather than assumed",
    /not a Saturday, a Sunday or a public holiday/.test(s9(def)), s9(def));

  ck("both are validated like every other term",
    A.validTerms({ warrantyMonths: "24", warrantyResponseHours: "8" }).warrantyMonths === 24
      && A.validTerms({ warrantyResponseHours: "8" }).warrantyResponseHours === 8);
  ck("and clamped rather than refused, because a term nobody can save is a form nobody finishes",
    A.validTerms({ warrantyResponseHours: 0 }).warrantyResponseHours === 1
      && A.validTerms({ warrantyMonths: 9999 }).warrantyMonths === 120);
}

console.log("\n-- and 1.0.0 still renders 1.0.0 --");
{
  // THE ONE ASSERTION THAT MAKES A VERSION BUMP SAFE. A stored agreement names
  // the version it was rendered from and carries a hash of that text, so a
  // superseded template has to keep producing the same bytes for as long as a
  // document signed under it matters. The failure it guards is the one nobody
  // catches by looking: the WRONG CONTRACT STILL READS LIKE A CONTRACT, under
  // a heading saying it was signed.
  //
  // Hard-coded rather than compared against a re-render, because a re-render
  // of the same file agrees with itself whatever the file says. This catches a
  // stray edit, a shared helper changing under it -- `plural` learning about
  // years would have rewritten this section -- and a dependency moving.
  const V1 = "e01d263589a56c747a7814b563a14d2addd59fb5ebcdc5dcea896d702a689d21";
  const parties = {
    kind: "general_contractor",
    hiring: { name: "Outerhome LLC", street: "1 Pike St", city: "Seattle", state: "WA", zip: "98101", license: "OUTERH*781QA" },
    sub: { name: "Bay Roofing Inc", street: "4 Dock Rd", city: "Tacoma", state: "WA", zip: "98402", license: "BAYROO*112KK" },
  };
  // The terms as they stood when 1.0.0 was current. Written out rather than
  // taken from `defaultTerms()`, which has moved since and will move again.
  const terms = {
    cglPerOccurrenceCents: 100000000, cglAggregateCents: 200000000,
    autoLiabilityCents: 100000000, umbrellaCents: 0, workersComp: true,
    additionalInsured: true, primaryNonContributory: true, waiverOfSubrogation: true,
    paymentDays: 30, retainageBps: 0, warrantyMonths: 12,
    noticeDays: 7, cureDays: 3, recordsYears: 4, governingState: "WA",
  };
  // CAUGHT, BECAUSE THE SUBJECT CAN VANISH. Dropping 1.0.0 from `TEMPLATES` is
  // exactly the mistake this block exists to catch, and `renderAgreement`
  // answers it by throwing -- which at the top level of a script kills the run
  // and takes every assertion after it with it. One real failure reported as
  // silence. Same lesson the front-door card's test records about reading
  // through `link?.`: a test that cannot survive its own subject reports least
  // when it matters most.
  let text = null, renderErr = null;
  try {
    text = A.canonicalText(A.renderAgreement({ templateId: "subsub-standard-subcontract",
      templateVersion: "1.0.0", parties, terms, issuedOn: "2026-01-15" }));
  } catch (e) { renderErr = e.code || String(e); }
  ck("1.0.0 is still in TEMPLATES and still renders", text !== null, String(renderErr));
  const got = text === null ? null : createHash("sha256").update(text, "utf8").digest("hex");
  ck("the frozen 1.0.0 hashes to exactly what it always did", got === V1, String(got));
  ck("and still carries its own warranty wording, not 1.1.0's",
    text !== null && /runs for 12 months/.test(text) && !/business hour/.test(text));

  // The current version is a different document and must not answer to the
  // old key, or the freeze buys nothing.
  ck("1.1.0 is a different document", text !== null && A.canonicalText(
    A.renderAgreement({ templateVersion: "1.1.0", parties, terms, issuedOn: "2026-01-15" })) !== text);

  // 1.1.0 IS FROZEN TOO, since 1.2.0 put the text into American English.
  // Its British spellings are what was signed, so they must not move.
  const V11 = "7b038b6a0dbeb88ba969ed87e88ea2cee547de3728f2572c347c05333641117d";
  const terms11 = { ...terms, warrantyMonths: 36, warrantyResponseHours: 48 };
  let t11 = null, e11 = null;
  try {
    t11 = A.canonicalText(A.renderAgreement({ templateId: "subsub-standard-subcontract",
      templateVersion: "1.1.0", parties, terms: terms11, issuedOn: "2026-01-15" }));
  } catch (e) { e11 = e.code || String(e); }
  ck("1.1.0 is still in TEMPLATES and still renders", t11 !== null, String(e11));
  ck("the frozen 1.1.0 hashes to exactly what it always did",
    t11 !== null && createHash("sha256").update(t11, "utf8").digest("hex") === V11,
    t11 === null ? "" : createHash("sha256").update(t11, "utf8").digest("hex"));
  const cur = A.canonicalText(A.renderAgreement({ templateVersion: A.STANDARD_AGREEMENT?.version || "1.2.0",
    parties, terms: terms11, issuedOn: "2026-01-15" }));
  ck("the current agreement is in American English",
    !/\b(licence|authoris|authorised|favour|colour|cancelled|cheque|labour)/i.test(cur),
    (cur.match(/\b(licence|authoris\w*|favour|colour|cancelled|cheque|labour)/i) || [])[0]);
  ck("and still says license no.", /license no\./.test(cur));

  // LOUD, NOT A FALLBACK. A version that is not here has to throw rather than
  // render whatever is current under a heading saying it was signed.
  let threw = null;
  try { A.renderAgreement({ templateVersion: "0.9.0", parties, terms, issuedOn: "2026-01-15" }); }
  catch (e) { threw = e.code; }
  ck("and an unknown version throws rather than falling back", threw === "unknown_template", String(threw));
}

console.log("\n-- it is emailed when sent, can be resent, and the card can say when --");
{
  const db = seed();
  db.exec(`UPDATE companies SET email='rae@bay.test', contact='Rae Okafor' WHERE id='${SUB_CO}'`);
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/emails")) {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: `em_${sent.length}` }), { status: 200 });
    }
    return realFetch(url, init);
  };
  const env = { ...ENV(db), RESEND_API_KEY: "re_test", MAIL_FROM: "SubSub <no-reply@subsub.work>" };
  try {
    const iss = await call(env, `/api/subs/${SUB_CO}/agreement`, { method: "POST", body: {} });
    ck("issuing emails the subcontractor", iss.status === 200 && iss.body.emailed === true && sent.length === 1,
      `${iss.status} ${JSON.stringify(iss.body.emailed)} ${sent.length}`);
    ck("to the address on their company record", sent[0]?.to?.[0] === "rae@bay.test", JSON.stringify(sent[0]?.to));
    ck("and the reply says where it went", iss.body.to === "rae@bay.test");
    const id = iss.body.agreement?.id;
    ck("the issue is the first send on the record, emailed",
      iss.body.agreement?.sends?.length === 1 && iss.body.agreement.sends[0].kind === "issued"
        && iss.body.agreement.sends[0].emailed === true && iss.body.agreement.sends[0].by === "Dana Ruiz",
      JSON.stringify(iss.body.agreement?.sends));

    const re = await call(env, `/api/agreements/${id}/resend`, { method: "POST" });
    ck("resending emails them again", re.status === 200 && sent.length === 2, `${re.status} ${sent.length}`);
    ck("as a reminder naming when it first went",
      /Reminder/.test(sent[1]?.subject || "") && /first sent on/.test(sent[1]?.text || ""), sent[1]?.subject);
    ck("and the record now has two sends, issue first",
      re.body.agreement?.sends?.map((x) => x.kind).join(",") === "issued,resent",
      JSON.stringify(re.body.agreement?.sends));
    const g = await call(env, `/api/subs/${SUB_CO}/agreement`);
    ck("the card's read carries the sends too", g.body.agreement?.sends?.length === 2);
    ck("and the issue date", !!g.body.agreement?.issuedAt);
    ck("resending does not change the document",
      db.prepare(`SELECT COUNT(*) n FROM agreements`).get().n === 1
        && db.prepare(`SELECT status FROM agreements WHERE id=?`).get(id).status === "sent");

    const other = await call(env, `/api/agreements/${id}/resend`, { method: "POST", seat: { u: "u_pm", a: "acc_pm" } });
    ck("another account cannot resend it", other.status === 404, `${other.status}`);

    await call(env, `/api/my-agreements/${id}/sign`, { method: "POST", seat: SUB_SEAT,
      body: { typedName: "Rae Okafor", title: "Owner" } });
    const after = await call(env, `/api/agreements/${id}/resend`, { method: "POST" });
    ck("once they have signed it there is nothing to remind them about",
      after.status === 409 && after.body.error === "not_waiting_on_them", `${after.status} ${after.body.error}`);

    // No address: issuing still works and says nobody was emailed.
    db.exec(`UPDATE companies SET email=NULL WHERE id='${OTHER_CO}'`);
    const n0 = sent.length;
    const iss2 = await call(env, `/api/subs/${OTHER_CO}/agreement`, { method: "POST", body: {} });
    ck("with no email on file it is still issued, and says nobody was emailed",
      iss2.status === 200 && iss2.body.emailed === false && sent.length === n0
        && iss2.body.agreement?.sends?.[0]?.emailed === false, `${iss2.status} ${iss2.body.emailed}`);
    const re2 = await call(env, `/api/agreements/${iss2.body.agreement.id}/resend`, { method: "POST" });
    ck("and resending names the missing address", re2.status === 400 && re2.body.error === "no_email_on_file",
      `${re2.status} ${re2.body.error}`);

    // The last one, after a decline, so the card does not start blank.
    await call(env, `/api/my-agreements/${iss2.body.agreement.id}/void`, { method: "POST" });
    await call(env, `/api/agreements/${iss2.body.agreement.id}/void`, { method: "POST" });
    const g2 = await call(env, `/api/subs/${OTHER_CO}/agreement`);
    ck("with none live, the read names the last one and what happened to it",
      !g2.body.agreement && g2.body.previous?.status === "void" && !!g2.body.previous?.issuedAt,
      JSON.stringify(g2.body.previous && { s: g2.body.previous.status }));
  } finally { globalThis.fetch = realFetch; }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
