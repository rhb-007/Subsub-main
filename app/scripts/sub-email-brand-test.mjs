// An email a hiring account sends a subcontractor wears that account's name
// and logo, and the sender can be copied on it.
//
// Asked for as "any email that is sent to a subcontractor should have a check
// box that says also send a copy to contractor email" and "these emails to
// subcontractors should be branded as the contractor company name w/ logo".
//
//   node --no-warnings scripts/sub-email-brand-test.mjs

import { sendEmail, agreementSentEmail, docUploadedEmail, applyBrand, textToHtml } from "../worker/mail.js";
import { sendsToSub } from "../shared/copyme.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const ck = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "  ok  " : "FAIL  "}${n}${d ? "  -- " + d : ""}`); };

const sent = [];
globalThis.fetch = async (url, init) => {
  sent.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ id: `em_${sent.length}` }), { status: 200 });
};
const db = (logo) => ({ prepare: () => ({ bind: () => ({ first: async () => ({ name: "Outerhome Roofing", logo_key: logo }) }) }) });
const env = (logo = "acc_out/logo.png") => ({ RESEND_API_KEY: "k", MAIL_FROM: "notices@subsub.work", RESEND_API_BASE: "https://resend.test", DB: db(logo) });

console.log("\n-- an agreement email to a sub, in the account's name --");
{
  sent.length = 0;
  const mail = agreementSentEmail({ company: { company: "Bay Roofing", email: "rae@bay.test" }, contact: "Rae",
    account: { id: "acc_out", name: "Outerhome Roofing", subdomain: "outerhome" }, source: "subsub_standard" });
  const r = await sendEmail(env(), { to: "rae@bay.test", notice: mail.notice, subject: mail.subject, text: mail.text, html: mail.html });
  const m = sent[0];
  ck("it went", r.ok === true && sent.length === 1, JSON.stringify(r));
  ck("from the account, via SubSub", /^"Outerhome Roofing via SubSub" </.test(m.from), m.from);
  ck("with the account's logo in the header", m.html.includes("https://api.subsub.work/api/logo/acc_out"));
  ck("and the account's name under it", m.html.includes("Outerhome Roofing"));
  ck("and not SubSub's mark in the header", !m.html.includes("email-logo.png"));
  ck("SubSub is one line at the foot", /Sent with <a href="https:\/\/subsub.work"/.test(m.html));
  ck("the link goes straight to the Agreements section", m.text.includes("https://outerhome.subsub.work/?open=agreement"), m.text);
}

console.log("\n-- with no logo uploaded, the name is the header --");
{
  sent.length = 0;
  const mail = agreementSentEmail({ company: { company: "Bay Roofing" }, contact: "Rae",
    account: { id: "acc_out", name: "Outerhome Roofing", subdomain: "outerhome" } });
  await sendEmail(env(null), { to: "rae@bay.test", notice: mail.notice, subject: mail.subject, text: mail.text, html: mail.html });
  ck("no logo image, the name set large", !sent[0].html.includes("/api/logo/") && /font:700 22px[^>]*>Outerhome Roofing</.test(sent[0].html));
}

console.log("\n-- an email to the account itself keeps SubSub's header --");
{
  sent.length = 0;
  const mail = docUploadedEmail({ firstName: "Dana", companyName: "Bay Roofing", kind: "agreement", label: "Agreement", link: "https://x" });
  await sendEmail(env(), { to: "dana@out.test", notice: mail.notice, subject: mail.subject, text: mail.text, html: mail.html });
  ck("not branded as the account", sent[0].html.includes("email-logo.png") && !/via SubSub/.test(sent[0].from), sent[0].from);
}

console.log("\n-- also send a copy to me --");
{
  sent.length = 0;
  const mail = agreementSentEmail({ company: { company: "Bay Roofing" }, contact: "Rae",
    account: { id: "acc_out", name: "Outerhome Roofing", subdomain: "outerhome" } });
  const r = await sendEmail(env(), { to: "rae@bay.test", notice: mail.notice, subject: mail.subject, text: mail.text, html: mail.html, copyTo: "dana@out.test" });
  ck("two emails: theirs, then the copy", sent.length === 2 && sent[0].to[0] === "rae@bay.test" && sent[1].to[0] === "dana@out.test", JSON.stringify(sent.map((x) => x.to)));
  ck("the copy says it is a copy and who it went to", /^Copy: /.test(sent[1].subject) && sent[1].text.startsWith("This is a copy of the email sent to rae@bay.test."));
  ck("and is the same branded email", sent[1].html.includes("/api/logo/acc_out") && sent[1].text.includes(sent[0].text));
  ck("the result names where the copy went", r.copied === "dana@out.test");

  sent.length = 0;
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  const r2 = await sendEmail(env(), { to: "rae@bay.test", subject: "x", text: "y", html: textToHtml("y"), copyTo: "dana@out.test" });
  ck("no copy when theirs did not go", r2.ok === false && !r2.copied);
}

console.log("\n-- the request carries the box for every send to a sub --");
{
  for (const [p, m] of [["/subs/cmp/agreement", "POST"], ["/agreements/a/resend", "POST"], ["/notify/documents", "POST"],
    ["/invites", "POST"], ["/invites/i/resend", "POST"], ["/subs/c/invite", "POST"], ["/jobs/j/assign", "POST"],
    ["/crew-events", "POST"], ["/crew-events/e", "PATCH"], ["/crew-events/e/cancel", "POST"], ["/releases/r/waiver", "POST"],
    ["/waivers/w/resend", "POST"], ["/notify/auto-schedule", "POST"], ["/connect-requests", "POST"],
    ["/subs/c/application", "POST"], ["/passport/s/access", "POST"]]) ck(`${m} ${p}`, sendsToSub(p, m));
  ck("not a read", !sendsToSub("/invites", "GET"));
  ck("not some other write", !sendsToSub("/jobs/j", "PATCH") && !sendsToSub("/me", "PATCH"));
  const w = readFileSync(new URL("../worker/index.js", import.meta.url), "utf8");
  ck("the server reads the address off the session, never the body",
    /async function copyMeTo\(c\)[\s\S]{0,400}SELECT email FROM users WHERE id = \?[\s\S]{0,80}c\.get\("auth"\)\.userId/.test(w));
  ck("applyBrand leaves an email with no SubSub header alone", applyBrand("<p>x</p>", { name: "A" }) === "<p>x</p>");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
