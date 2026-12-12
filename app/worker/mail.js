// ---------------------------------------------------------------------------
// Outbound email (Resend)
// ---------------------------------------------------------------------------
// The server composes every message, not the browser. The alternative — the
// client posting a body for the server to relay — would let any signed-in user
// send arbitrary text from your sending domain, which is a spam vector and a
// phishing one. It also keeps the admin's on-screen preview honest: the
// preview endpoint and the send endpoint build from the same function, so what
// was reviewed is what goes out.
//
// The platform has no inbox. Everything here is a one-way system notification
// that points the recipient back into their portal, and says so.

import { footerText, footerSms } from "../shared/claim.js";
import { SUB_CASH_CENTS } from "../shared/referral.js";
import { INSURANCE_LINES, BOND_MIN, problemsIn,
  outcomeWords } from "../shared/doccheck.js";
// The kinds and their words come from shared/docs.js, which is the one list, for
// the same reason the checklist below does: an email naming a document by a word
// no screen uses is an email about a row the reader cannot find. Re-exported
// because this file's own exports were the copy.
// Imported and then re-exported, NOT `export ... from`: that re-exports
// without binding either name in this file, so `missingDocs` below throws on
// `DOC_KINDS` -- a module that loads fine and fails on the first email sent.
import { DOC_KINDS, DOC_LABELS, PAY_ONLY_KINDS } from "../shared/docs.js";
import { requiredDocsFor } from "../shared/engaged.js";
import { REPLY_MARKER } from "../shared/messaging.js";
import { hiresLabelFor } from "../shared/hires.js";
import { noticeVars, noticeByKey, renderNotice, NOTICE_SUBJECT_MAX } from "../shared/notices.js";
import { SMS_INCLUDED_SCALE } from "../shared/smsquota.js";
export { DOC_KINDS, DOC_LABELS };
// The schedule and the checklist come from shared/doccheck.js, which is the one
// list. They were copied here, and agreed with the app by luck -- which stopped
// being survivable the moment `docFindingsEmail` had to name the specific line a
// reviewer marked wrong: two lists means an email naming a line the screen never
// asked about.

// The one line under a notification, short. Every email carried two
// sentences about an unmonitored address; one clause says it.
export const NOREPLY = "Replies to this address aren't read.";

const money = (n) => "$" + Number(n).toLocaleString("en-US");

// Dates reach these templates in two shapes: a plain YYYY-MM-DD from jobs, and
// a full ISO timestamp from respond_by. Neither belongs in front of a customer
// as-is. Anything unparseable is passed through rather than swallowed.
function niceDate(v, withTime = false) {
  if (!v) return "";
  const iso = String(v);
  const d = new Date(iso.length === 10 ? iso + "T12:00:00Z" : iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString("en-US",
    { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (!withTime) return date;
  const time = d.toLocaleTimeString("en-US",
    { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return `${date} at ${time} UTC`;
}
export const portalUrl = (subdomain) => `${subdomain || "app"}.subsub.work`;
const docsLink = (subdomain) => `https://${portalUrl(subdomain)}/documents`;

// Which documents are not usable: absent, unreviewed, or rejected. Mirrors the
// app's own rule — a file on its own is not compliance, a human verdict is.
// Narrowed by the engagement: a handyman is asked for the W-9 alone.
export function missingDocs(company, docReview, engagedAs = null) {
  return requiredDocsFor(engagedAs, DOC_KINDS).filter((k) => {
    if (!company[k]) return true;
    return (docReview?.[k]?.status) !== "verified";
  });
}

// ---- Templates ------------------------------------------------------------

function docRequestEmailRaw({ company, contact, docReview, job, trade, account, engagedAs = null, loginLink = null }) {
  const missing = missingDocs(company, docReview, engagedAs);
  const who = account?.name || "our team";
  // With no SubSub login yet, the way in is their invite link: choose a
  // password, then upload. "pending" is the preview's word for a link that is
  // minted on send.
  const firstLogin = !!loginLink;
  const link = firstLogin && loginLink !== "pending" ? loginLink
    : firstLogin ? "(your personal sign-up link)" : docsLink(account?.subdomain);
  // Only the W-9 left is a payment question, not a work one.
  const payOnly = missing.length > 0 && missing.every((k) => PAY_ONLY_KINDS.includes(k));
  const lead = payOnly
    ? `${who} needs this on file before they can pay you:`
    : job
    ? `You're matched to ${job.title || "a job"}${trade ? ` (${trade})` : ""}${job.date ? `, starting ${niceDate(job.date)}` : ""}. ${who} can send the work order once these are on file:`
    : `${who} can send you work once these are on file:`;
  // Only the limits a carrier needs to see, on one line each; the rest of the
  // checklist is on the upload screen.
  const ins = missing.includes("insurance")
    ? `\nInsurance minimums: ${INSURANCE_LINES.filter((l) => !l.optional).map((l) => `${l.label} ${money(l.min)}`).join(", ")}. Name ${who} as additional insured.`
    : "";
  const bond = missing.includes("bond") ? `\nBond: ${money(BOND_MIN)} minimum.` : "";
  const text = `Hi ${contact || company.company},

${lead}

${missing.map((k) => `  - ${DOC_LABELS[k]}`).join("\n")}
${ins}${bond}

${firstLogin
  ? `You don't have a SubSub login yet. Choose your password here, then upload them (a phone photo is fine):
  ${link}`
  : `Upload them here (a phone photo is fine):
  ${link}

Sign in as ${company.email || "the email on your account"}.`}

-- ${who}

${NOREPLY}`;
  return {
    subject: payOnly
      ? `Action needed: upload your ${DOC_LABELS[missing[0]]} so ${who} can pay you`
      : job
      ? `Action needed: upload documents for ${job.title || "a job"}`
      : "Action needed: upload your compliance documents",
    text,
    html: textToHtml(text, firstLogin && loginLink === "pending" ? null : link),
    missing,
    link,
  };
}

// A document that is nearly right, and what is wrong with it.
//
// This is the mail the review screen could not send. A reviewer who found the
// hiring account missing from the additional insured schedule had one move --
// reject the certificate -- and what went out was `docRequestEmail`, the
// generic "upload your compliance documents" notice, about a document the
// subcontractor had already uploaded. So the commonest correctable problem in
// construction compliance was reported as though nothing had arrived.
//
// Three things about it are decisions rather than layout.
//
// IT SAYS WHAT WAS RIGHT AS WELL AS WHAT WAS NOT. A list of four faults with no
// mention of the eight lines that were fine reads as "start again", and the
// commonest answer to that is a phone call asking what is actually wanted.
//
// EACH FAULT CARRIES ITS OWN INSTRUCTION. "Ask your agent to add Outerhome as
// an additional insured" is something somebody forwards to their broker in one
// go. The same sentence inside a paragraph about three other things is a
// paragraph that gets re-read and half-actioned.
//
// AND IT DOES NOT SAY "REJECTED" WHERE THERE ARE FINDINGS. The verdict stored
// is still `rejected` -- see shared/doccheck.js for why there is no fourth
// status -- but a subcontractor reading "your certificate of insurance was
// rejected" goes looking for a new policy, and what is wanted is an endorsement.
// The words follow the findings.
function docFindingsEmailRaw({ company, contact, account, kind, review, note }) {
  const who = account?.name || "our team";
  const name = DOC_LABELS[kind] || "your document";
  const inline = (DOC_LABELS[kind] || "document").toLowerCase();
  const problems = problemsIn(review, kind, who);
  const words = outcomeWords(review, kind, who);
  const link = docsLink(account?.subdomain);
  const n = problems.length;
  const list = n
    ? problems.map((p, i) => `  ${i + 1}. ${p.label}: ${p.fix || "please correct this."}`).join("\n")
    : `  ${note || "See the note in SubSub."}`;
  const text = `Hi ${contact || company.company},

${who} checked your ${inline}. ${n === 1 ? "One thing needs" : n ? `${n} things need` : "Something needs"} fixing. Everything else on it is fine, so you don't need to start again.

${list}
${note && n ? `\nNote from ${who}: ${note}\n` : ""}
Upload the corrected copy here:
  ${link}

-- ${who}

${NOREPLY}`;
  return {
    subject: n ? `${name}: ${words.headline}` : `${name}: needs correcting`,
    text,
    html: textToHtml(text, link),
    problems,
    kind,
    link,
  };
}

// Asking a subcontractor to turn auto-schedule on.
//
// The account cannot do this for them (shared/autoschedule.js says why), so
// this is the whole mechanism: a mail that explains what they would be
// agreeing to and points at the switch in their own account. It is written
// to be declinable. Overstating it -- "enable this to get more work" --
// would buy a yes from somebody who had not understood that jobs land
// already accepted, and the first surprise booking would cost more trust
// than the feature is worth.
function autoScheduleRequestEmailRaw({ company, contact, account, note }) {
  const who = account?.name || "our team";
  // The link lands ON the switch (Job Settings, Availability tab, rung).
  const autoLink = `https://${portalUrl(account?.subdomain)}/?open=auto-schedule`;
  const text = `Hi ${contact || company.company},

${who} asked if you'd turn on auto-schedule for their jobs.${note ? `\n\nTheir note: ${note}` : ""}

With it on, jobs from ${who} go straight onto your calendar already accepted, on days you've marked free, with no accept or decline step. It's only for ${who} and you can turn it off any time. They can't turn it on for you: do nothing and nothing changes.

Turn it on here (Menu > Job Settings > Availability > Auto-schedule):
  ${autoLink}

-- ${who}

${NOREPLY}`;
  return {
    subject: `${who}: would you like jobs booked automatically?`,
    text,
    html: textToHtml(text, autoLink),
  };
}

// A subcontractor agreement is waiting on them.
//
// Issuing one used to email nobody: the agreement sat in their portal and the
// only way they found it was opening the app for some other reason. Sent when
// it is issued and again when the hiring account presses Resend, so the card
// can say when it went and how many times.
function agreementSentEmailRaw({ company, contact, account, source = "subsub_standard", resend = false, issuedOn = null }) {
  const who = account?.name || "our team";
  // Straight to the Agreements section, where Read and sign is.
  const link = `https://${portalUrl(account?.subdomain)}/?open=agreement`;
  const own = source === "uploaded";
  const lead = own
    ? `${who} needs their subcontractor agreement signed. They'll send you their own form; sign it and upload the signed copy.`
    : `${who} sent you a subcontractor agreement to read and sign.`;
  const again = resend && issuedOn ? `\n\nThis is a reminder. It was first sent on ${niceDate(issuedOn)}.` : "";
  const text = `Hi ${contact || company.company},

${lead}${again}

${own ? "Upload it" : "Read and sign it"} here:
  ${link}

Sign in as ${company.email || "the email on your account"}.

-- ${who}

${NOREPLY}`;
  return {
    subject: resend
      ? `Reminder: ${who} is waiting on your signed agreement`
      : `${who} sent you a subcontractor agreement to sign`,
    text,
    html: textToHtml(text, link),
  };
}

// 119. An internal event: invited, changed, canceled, or taken off it.
function crewEventEmailRaw({ firstName = "", company = "", account, title, kindLabel = "", when, location = null,
  notes = null, link = null, change = "new" }) {
  const who = account?.name || "our team";
  const lead = change === "canceled" ? `${who} canceled ${title}.`
    : change === "changed" ? `${who} changed the details for ${title}.`
    : change === "uninvited" ? `${who} took ${company || "your company"} off the list for ${title}, so you don't need to go.`
    : `${who} invited ${company || "you"} to ${title}${kindLabel && kindLabel !== title ? ` (${kindLabel.toLowerCase()})` : ""}.`;
  const details = change === "uninvited" ? "" : [`When: ${when}`, location ? `Where: ${location}` : null,
    notes && change !== "canceled" ? `\n${notes}` : null].filter(Boolean).join("\n");
  const ask = change === "new" || change === "changed"
    ? (link ? `\n\nLet them know if you can make it:\n  ${link}` : "\n\nReply to them to say if you can make it.")
    : "";
  const text = `Hi ${firstName || company || "there"},

${lead}${details ? `\n\n${details}` : ""}${ask}

-- ${who}

${NOREPLY}`;
  return {
    subject: change === "canceled" ? `Canceled: ${title}`
      : change === "changed" ? `Updated: ${title}`
      : change === "uninvited" ? `No longer needed: ${title}`
      : `${who} invited you: ${title}`,
    text,
    html: textToHtml(text, link),
  };
}

// A certificate is running out, or has.
//
// Sent to the SUBCONTRACTOR, because they are the only party who can fix it.
// The tone changes with how close it is: thirty days out is a reminder, three
// days is a request, and past the date with work already booked is the one
// that says so plainly -- their job is not cancelled, and that is exactly why
// somebody has to act rather than assume it was handled.
//
// `daysOut` is the milestone this was sent at: 30, 14, 3, 0, or -1 for
// "lapsed, and there is booked work over it".
function docExpiryEmailRaw({ company, contact, kind, expiresOn, daysOut, account, jobs = [] }) {
  const who = account?.name || "our team";
  const name = { insurance: "insurance certificate", bond: "bond",
    contract: "signed contract", w9: "W-9" }[kind] || kind;
  const lapsed = daysOut !== null && daysOut < 0;
  const urgent = daysOut === -1;
  const link = `https://${portalUrl(account?.subdomain)}/documents`;
  const lead = urgent
    ? `Your ${name} expired on ${expiresOn}, and you have work booked with ${who} after that date.`
    : lapsed || daysOut === 0
      ? `Your ${name} expires today (${expiresOn}).`
      : `Your ${name} expires on ${expiresOn}, ${daysOut} day${daysOut === 1 ? "" : "s"} from now.`;
  const booked = urgent && jobs.length
    ? `\n\nBooked work (not canceled, but not covered):\n${jobs.map((j) => `  - ${j.date || "date not set"}: ${j.title || "Job"}`).join("\n")}`
    : "";
  const text = `Hi ${contact || company.company},

${lead}${booked}

Without current cover, ${who} can't send new work orders. Upload the renewal here (a photo or PDF is fine):
  ${link}

-- ${who}

${NOREPLY}`;
  return {
    subject: urgent
      ? `Action needed: your ${name} has expired and you have work booked`
      : lapsed || daysOut === 0
        ? `Your ${name} expires today`
        : `Your ${name} expires in ${daysOut} days`,
    text,
    html: textToHtml(text, link),
  };
}

// A broadcast landing on an opted-in contractor.
//
// This is a stranger's emergency, so it says what the work is, roughly where,
// what it pays and how long they have -- and nothing that would let anybody
// treat it as a lead list. It names the account, because a contractor being
// asked to drive somewhere on a Sunday is entitled to know who is asking.
//
// The street address is NOT here. Until they are picked they need the area, not
// the door; the account has not chosen to hand them a property.
function overflowPostEmailRaw({ company, contact, account, job, trade, severity, split, expiresAt, scope }) {
  const who = account?.name || "A SubSub account";
  const urgent = severity === "911" || severity === "urgent";
  const where = [job?.area, job?.zip].filter(Boolean).join(" ");
  const link = `https://${portalUrl(account?.subdomain)}`;
  const pay = split?.gross
    ? `Up to ${money(split.gross / 100)}${split.fee ? ` (you clear ${money(split.net / 100)} after SubSub's ${money(split.fee / 100)} fee)` : ""}`
    : "Not stated; quote them";
  const text = `Hi ${contact || company.company},

${who} needs ${trade} help${urgent ? " urgently" : ""}. You're getting this because you opted in to overflow work.

  Trade: ${trade}${where ? `\n  Area: ${where}` : ""}${job?.date ? `\n  Date: ${niceDate(job.date)}` : ""}${scope ? `\n  Scope: ${String(scope).slice(0, 200)}` : ""}
  Pay: ${pay}
  Closes: ${niceDate(expiresAt, true)}

Answer with when you could go and your price. It's not a commitment until ${who} picks you and sends a work order. Not for you? Ignore this.
  ${link}

-- SubSub

${NOREPLY}`;
  return {
    subject: urgent
      ? `${trade} needed${where ? ` in ${where}` : ""} — ${who}`
      : `Overflow work: ${trade}${where ? ` in ${where}` : ""}`,
    text,
    html: textToHtml(text, link),
  };
}

// 074. EVERY WORK ORDER SAYS HOW IT WAS SENT, AND CARRIES THE CLAIM LINK.
// `claimLink` is null on a database without 074, and the footer still says
// "Sent via SubSub" -- the line is the attribution, the link is the way in.
// There is no parameter that leaves the footer off, on purpose: no plan
// removes it.
function workOrderIssuedEmailRaw({ company, contact, job, trade, woNumber, account, respondBy,
  claimLink = null }) {
  const who = account?.name || "our team";
  const text = `Hi ${contact || company.company},

${who} has issued you a work order.

  ${woNumber}
  ${job?.title || "Job"}
  Trade: ${trade || "—"}${job?.address ? `
  Where: ${[job.address, job.area, job.zip].filter(Boolean).join(", ")}` : ""}${job?.date ? `
  Starts: ${niceDate(job.date)}` : ""}${respondBy ? `
  Respond by: ${niceDate(respondBy, true)}` : ""}

Open it in your portal to accept or decline:
  https://${portalUrl(account?.subdomain)}

— ${who}

${NOREPLY}

${footerText(claimLink)}`;
  return {
    subject: `${woNumber} — ${job?.title || "new work order"}`,
    text,
    html: linkAlso(textToHtml(text, `https://${portalUrl(account?.subdomain)}`), claimLink),
  };
}

// A second link in a message textToHtml only linked one of. Escaped the same
// way, so the claim URL it finds is the one the text printed.
export function linkAlso(html, link) {
  if (!link) return html;
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return html.replace(esc(link), `<a href="${esc(link)}" style="color:#1B4835">${esc(link)}</a>`);
}

// What to add to an account so a hiring side can give you work. One list,
// read by the application emails and the subcontractor welcome.
export const WHAT_TO_ADD = `- Certificate of insurance
- Surety bond
- W-9
- Your contractor license number
- Your trades and the area you cover`;

// The applicant's confirmation. It names how to sign in and what to add,
// because the next move is theirs: a hiring side reviewing an application
// reads the documents on it. `pending` (102) says it is waiting on a yes.
function applicationReceivedEmailRaw({ companyName, contact, account, pending = false, signInLink = null }) {
  const who = account?.name || "the team";
  const status = pending
    ? `${who} has your application for ${companyName}. They'll review it and let you know whether they accept it.`
    : `Thanks. ${who} has your application for ${companyName}.`;
  const signIn = signInLink
    ? `Sign in here to add your details:\n${signInLink}\nNo password yet? Use the other email we sent to choose one.`
    : `Sign in to add your details.`;
  const text = `Hi ${contact || companyName},

${status}

${signIn}

Then add:
${WHAT_TO_ADD}

Having these on file is the fastest way to be accepted and get work.

-- ${who}

${NOREPLY}`;
  return { subject: `We received your application to ${who}`, text,
    html: linkAlso(textToHtml(text, null), signInLink) };
}

// 102. The applicant hears the decision either way. A decline is said kindly
// and gives no reason, because the account gave none.
function applicationDecidedEmailRaw({ contact, companyName, account, accepted, signInLink, homeLink = null }) {
  const who = account?.name || "the team";
  // The first name, because this is the one email that has to be personal.
  const first = String(contact || "").trim().split(/\s+/)[0] || companyName || "there";
  const noun = hiresLabelFor(account?.kind);
  const text = accepted
    ? `Hi ${contact || companyName},

Good news: ${who} accepted ${companyName}'s application. You're on their roster and can be sent work.

Sign in here:
${signInLink}

If you haven't yet, add:
${WHAT_TO_ADD}

-- ${who}

${NOREPLY}`
    : `Hi ${first},

${who} isn't able to accept your ${noun} application at this time.
${homeLink ? `
You still have a free SubSub account. With it you can:
- Keep your compliance pack current, with expiry reminders
- Send it to any GC in seconds, as a live link
- Share your Passport so GCs can add you to their roster
- Invite the GCs you work with

Sign in here:
${homeLink}

-- The SubSub team` : `
-- ${who}`}

${NOREPLY}`;
  const subject = accepted ? `${who} accepted your application` : `Your ${noun} application to ${who}`;
  const link = accepted ? signInLink : homeLink;
  return { subject, text, html: link ? linkAlso(textToHtml(text, null), link) : textToHtml(text, null) };
}

// TOLD WHEN SOMEBODY JOINS YOUR ROSTER ON THEIR OWN. An application through
// the public form, an invite accepted, or SubSub support adding them: each
// writes an engagement with nobody on this account pressing anything, so the
// dashboard row alone was the first anybody heard of it. Sent to the
// account's admins and project managers, by their own email setting.
function rosterJoinedEmailRaw({ firstName, account, companyName, contact, via, kind, link, pending = false }) {
  const noun = hiresLabelFor(kind);
  const who = companyName || "A company";
  const how = via === "invite" ? `accepted your invitation and joined your ${noun} roster`
    : via === "staff" ? `was added to your ${noun} roster by SubSub support`
    : via === "connect" ? `accepted your request to connect and is on your ${noun} roster`
    : via === "claim" ? `set up a SubSub login from a work order you sent`
    : `applied to join your ${noun} roster`;
  const text = `Hi ${firstName || "there"},

${who}${contact && contact !== companyName ? ` (${contact})` : ""} ${how}.

${pending
    ? `They are not on your roster until you accept. Open their application to accept or decline it, and send them the SubSub Standard Subcontractor Agreement:`
    : `Open their card to check their details and documents before giving them work:`}
${link}

${NOREPLY}`;
  const subject = via === "invite" ? `${who} joined your roster`
    : via === "staff" ? `${who} was added to your roster`
    : via === "connect" ? `${who} accepted your request to connect`
    : via === "claim" ? `${who} is now on SubSub`
    : pending ? `${who} applied to join your roster: accept or decline`
    : `${who} applied to join your roster`;
  return { subject, text, html: linkAlso(textToHtml(text, null), link) };
}

// A homeowner's estimate, booked by the account's call center. In the
// account's voice, because the homeowner called THEM; SubSub is not a party
// they have heard of. It names what was booked and who is coming, and asks
// for every decision maker to be there, which is why the call asked.
function appointmentBookedEmailRaw({ firstName, account, services = [], when, address, repName, second = false }) {
  const what = services.length ? services.join(", ").toLowerCase() : "your project";
  const text = `Hi ${firstName || "there"},

Thanks for calling ${account?.name || "us"}. Your free estimate for ${what} is booked:

${when}
${address || ""}

${repName ? `${repName} will come out to see the home` : "One of our team will come out to see the home"} and go over options and pricing with you.${second ? " Please make sure everyone who will decide on the project can be there." : ""}

Need to change the time? Just call us back.

The ${account?.name || "team"} team`;
  return { subject: `Your estimate is booked: ${when}`, text, html: textToHtml(text, null) };
}

// 106. CRM / SALES. The sales manager an estimate was booked for, the person
// a follow-up was handed to, the follow-ups due today, and the homeowner the
// day before their estimate -- the last only when they agreed to email.
function appointmentAssignedEmailRaw({ firstName, bookedBy, who, services = [], when, address, link, reassigned = false }) {
  const what = services.length ? services.join(", ").toLowerCase() : "an estimate";
  const text = `Hi ${firstName || "there"},

${bookedBy || "Your team"} ${reassigned ? "moved an estimate to you" : "booked an estimate for you"}: ${who || "a homeowner"}, ${what}.

${when}
${address || ""}

Open it for the call notes and what they're looking for:
${link}

${NOREPLY}`;
  return { subject: `${reassigned ? "Moved to you" : "New estimate"}: ${who || "homeowner"}, ${when}`, text, html: textToHtml(text, null) };
}

function followUpAssignedEmailRaw({ firstName, assignedBy, who, what, due, channel, link }) {
  const text = `Hi ${firstName || "there"},

${assignedBy || "Your team"} gave you a follow-up with ${who || "a homeowner"}${channel ? ` (${String(channel).toLowerCase()})` : ""}, due ${due}:

${what}

${link}

${NOREPLY}`;
  return { subject: `Follow-up for you: ${who || "homeowner"}, due ${due}`, text, html: textToHtml(text, null) };
}

function followUpDueEmailRaw({ firstName, items = [], link }) {
  const lines = items.slice(0, 10).map((i) => `- ${i.who}: ${i.what}${i.overdue ? ` (overdue, was due ${i.due})` : ""}`).join("\n");
  const more = items.length > 10 ? `\nand ${items.length - 10} more` : "";
  const text = `Hi ${firstName || "there"},

${items.length === 1 ? "You have a follow-up due today:" : `You have ${items.length} follow-ups due:`}

${lines}${more}

${link}

${NOREPLY}`;
  return { subject: items.length === 1 ? `Follow-up due: ${items[0]?.who || "homeowner"}` : `${items.length} follow-ups due`,
    text, html: textToHtml(text, null) };
}

function appointmentReminderEmailRaw({ firstName, account, services = [], when, address, repName }) {
  const what = services.length ? services.join(", ").toLowerCase() : "your project";
  const text = `Hi ${firstName || "there"},

A reminder that your free estimate for ${what} is tomorrow:

${when}
${address || ""}

${repName ? `${repName} will` : "One of our team will"} see the home and go over options with you. Need a different time? Just call us.

The ${account?.name || "team"} team`;
  return { subject: `Reminder: your estimate is ${when}`, text, html: textToHtml(text, null) };
}

// TOLD WHEN A COMPANY ON YOUR ROSTER ADDS TO ITS COMPLIANCE PACK: a
// certificate, a bond, a W-9, a license number, or your agreement signed.
// A signed agreement is not in force until this account countersigns it,
// so that one says so and asks for it.
function docUploadedEmailRaw({ firstName, companyName, kind, label, link, licenseNumber = null, inForce = false }) {
  const who = companyName || "A company on your roster";
  const what = kind === "agreement" ? "signed your subcontractor agreement"
    : kind === "license" ? `added their license number${licenseNumber ? ` (${licenseNumber})` : ""}`
    : `uploaded their ${kind === "w9" ? "IRS Form W-9" : String(label || "document").toLowerCase()}`;
  // Signed by you first, their signature completes it: nothing left to ask.
  const ask = kind === "agreement" && inForce
    ? "You had already signed it, so it is now in force. Open their card to read it:"
    : kind === "agreement"
    ? "It is not in force until you countersign it. Open their card to read it and countersign:"
    : kind === "license" ? "Open their card to see what the state register says:"
    : "Open their card to review it:";
  const text = `Hi ${firstName || "there"},

${who} ${what}.

${ask}
${link}

${NOREPLY}`;
  const subject = kind === "agreement" && inForce ? `${who} signed your agreement: it's in force`
    : kind === "agreement" ? `${who} signed your agreement: countersign it`
    : kind === "license" ? `${who} added their license number`
    : `${who} uploaded their ${kind === "w9" ? "IRS Form W-9" : String(label || "document").toLowerCase()}`;
  return { subject, text, html: linkAlso(textToHtml(text, null), link) };
}

// What somebody who signed up on the marketing site is sent, from us.
//
// Signing up sent nothing of SubSub's own. The only mail was Supabase's
// confirmation, from its own sender, which SubSub cannot see and which lands
// in Junk on an iCloud address as often as not -- so a new customer could
// finish the form, hear nothing, and have no way to find out why, while the
// console said "Nothing has been sent to this account yet". This one goes
// through our own domain, is logged like every other mail, and says how to
// get in, including what to do when the confirmation does not arrive.
//
// The way in follows what signup actually did, because the form no longer
// takes a password: with confirmation on it is the confirmation link; with it
// off, the password is one nobody was told, so it is "Forgot password?". A
// sentence telling somebody to "sign in with your password" over an account
// whose password nobody knows is the dead end this exists to remove.
// Sentences are not hard-wrapped here: the HTML keeps every newline, so a
// wrap at 80 columns breaks a sentence in half in every mail client.
function welcomeEmailRaw({ firstName, companyName, email, planName, needsConfirmation, hasPassword, viaGoogle, kind = null }) {
  const app = "https://app.subsub.work";
  const steps = viaGoogle
    ? `To sign in, go to ${app} and press "Continue with Google" with ${email}.`
    : needsConfirmation
    ? `To sign in, open the "Confirm your signup" email (it may come from "Supabase Auth"; check Junk), press the link and choose a password.

No email after ten minutes? Go to ${app}, press "Forgot password?" and enter ${email}.`
    : hasPassword
      ? `Sign in any time at ${app} with ${email}.`
      : `To sign in, go to ${app}, press "Forgot password?" and enter ${email} to choose a password.`;
  const text = `Hi ${firstName || "there"},

${kind === "subcontractor"
    ? `Welcome to SubSub. ${companyName} is set up, free.`
    : `Welcome to SubSub. ${companyName} is set up on ${planName}${planName === "Basic" ? " (free, no card)" : ""}.`}

${steps}
${kind === "subcontractor" ? `
Once you're in, add these so the people you work for can hire you:
${WHAT_TO_ADD}
` : ""}
-- The SubSub team

${NOREPLY}`;
  return { subject: `Welcome to SubSub: ${companyName} is set up`, text, html: textToHtml(text, app) };
}

// A note from the founder to a new Basic account, sent with the welcome.
//
// Only to an account that HIRES and chose Basic. Scale has already decided.
// A subcontractor account is free forever and is never shown an upgrade,
// which is the rule the signup form's free line follows; a Scale pitch to
// somebody who will never pay for one is the upsell that rule refuses.
//
// It is from Richard by name and replies reach him, because the whole point
// is a person to talk to. The demo link is SubSub's own booking page, which
// reads Richard's real Cal calendar and keeps the booking under SubSub's name.
// The photo and the handwritten signature are PNGs on subsub.work; with no
// photo set the signature falls back to initials, never a broken image.
export const FOUNDER = {
  name: "Richard Braun",
  title: "Founder & CEO, SubSub",
  email: "rb@subsub.work",
  photo: "https://subsub.work/richard-braun.png",
  signature: "https://subsub.work/richard-braun-signature.png",
  demoUrl: "https://subsub.work/book-a-demo.html?utm_source=email&utm_campaign=founder_intro",
};

// Shared by both versions of the founder's note: one look, one signature.
const FX = "font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif";
const fEsc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fP = (v) => `<p style="margin:0 0 14px;${FX};font-size:15px;line-height:1.6;color:#12211C">${v}</p>`;
const fH = (v) => `<p style="margin:6px 0 8px;${FX};font-size:15px;font-weight:700;color:#103528">${v}</p>`;
const fList = (items, tag = "ul") => `<${tag} style="margin:0 0 18px;padding-left:22px;${FX};font-size:15px;line-height:1.55;color:#12211C">`
  + items.map((l) => `<li style="margin:0 0 6px">${fEsc(l)}</li>`).join("") + `</${tag}>`;
const fButton = (label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px"><tr><td bgcolor="#E39B32" style="background:#E39B32;border-radius:8px">`
  + `<a href="${fEsc(FOUNDER.demoUrl)}" style="display:inline-block;padding:13px 22px;${FX};font-size:15px;font-weight:700;color:#103528;text-decoration:none">${fEsc(label)}</a></td></tr></table>`;
const FOOT = "You're getting this one note because you signed up for SubSub.";
function founderSignatureText() {
  return `${FOUNDER.name}\n${FOUNDER.title}\n${FOUNDER.email}\n\n${FOOT}`;
}
function founderHtml(inner) {
  const avatar = FOUNDER.photo
    ? `<img src="${fEsc(FOUNDER.photo)}" width="64" height="64" alt="${fEsc(FOUNDER.name)}" style="display:block;width:64px;height:64px;border-radius:32px;border:0">`
    : `<div style="width:64px;height:64px;border-radius:32px;background:#103528;color:#E39B32;${FX};font-size:22px;font-weight:700;line-height:64px;text-align:center">RB</div>`;
  const sig = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px;border-top:1px solid #DDE4E0"><tr>`
    + `<td style="padding:16px 14px 0 0;vertical-align:top">${avatar}</td>`
    + `<td style="padding-top:16px;vertical-align:top;${FX};font-size:14px;line-height:1.5;color:#12211C">`
    + (FOUNDER.signature ? `<img src="${fEsc(FOUNDER.signature)}" width="150" height="76" alt="" style="display:block;border:0;margin:-6px 0 2px -4px">` : "")
    + `<div style="font-size:16px;font-weight:700">${fEsc(FOUNDER.name)}</div>`
    + `<div style="color:#5D6F67">${fEsc(FOUNDER.title)}</div>`
    + `<div><a href="mailto:${fEsc(FOUNDER.email)}" style="color:#1B4835">${fEsc(FOUNDER.email)}</a> · <a href="https://subsub.work" style="color:#1B4835">subsub.work</a></div>`
    + `</td></tr></table>`
    + `<p style="margin:18px 0 0;${FX};font-size:12px;line-height:1.5;color:#5D6F67">${FOOT}</p>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;border-collapse:collapse">`
    + `<tr><td bgcolor="#103528" style="background:#103528;padding:18px 24px;border-radius:10px 10px 0 0">`
    + `<img src="${EMAIL_LOGO_URL}" width="176" height="40" alt="SubSub" style="display:block;border:0;color:#FFFFFF;font:700 22px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">`
    + `</td></tr><tr><td style="padding:24px;border:1px solid #DDE4E0;border-top:0;border-radius:0 0 10px 10px">${inner}${sig}</td></tr></table>`;
}
const founderSubject = (firstName) => `${firstName ? `${firstName}, a` : "A"} quick hello from SubSub's founder`;
const founderEnvelope = () => ({ replyTo: FOUNDER.email, fromName: `${FOUNDER.name} at SubSub` });

function founderIntroEmailRaw({ firstName, companyName, kind }) {
  if (kind === "subcontractor") return founderSubEmail({ firstName, companyName });
  const sub = hiresLabelFor(kind);          // "subcontractor" or "contractor"
  const subs = `${sub}s`;
  const texts = SMS_INCLUDED_SCALE.toLocaleString("en-US");
  const scale = [
    `Unlimited ${subs}, users and jobs (Basic covers 3 ${subs}, 1 user and 5 jobs a month)`,
    `Your logo, your own address and a recruiting QR code`,
    `Lien waivers, jobs from your CRM and ${texts} texts a month`,
  ];
  const company = companyName || "your company";
  const text = `Hi ${firstName || "there"},

I'm ${FOUNDER.name}, founder of SubSub. Thanks for setting up ${company}. I'd like to show you around myself: 30 minutes on your own ${subs} and paperwork.

${FOUNDER.demoUrl}

When you need more, Scale starts at $99 a month and adds:
${scale.map((l) => `  - ${l}`).join("\n")}

Questions? Just reply.

${founderSignatureText()}`;
  const inner = fP(`Hi ${fEsc(firstName || "there")},`)
    + fP(`I'm ${fEsc(FOUNDER.name)}, founder of SubSub. Thanks for setting up ${fEsc(company)}. I'd like to show you around myself: 30 minutes on your own ${fEsc(subs)} and paperwork.`)
    + fButton("Pick a time with me")
    + fH("When you need more, Scale starts at $99 a month and adds") + fList(scale)
    + fP("Questions? Just reply.");
  return { subject: founderSubject(firstName), text, html: founderHtml(inner), ...founderEnvelope() };
}

// The subcontractor's version. Same sender and signature, a different letter:
// they are free for good, so it names no plan, no price and no count -- the
// rule the signup form's free line follows -- and asks rather than sells.
// Three questions, numbered so a reply can answer "1. ..." on a phone.
//
// The one figure in it is the referral reward, read off SUB_CASH_CENTS so it
// cannot promise what the ledger does not pay, and earned when the account
// they bring STARTS PAYING, never when it signs up -- the reward is written
// at that account's first paid invoice.
function founderSubEmailRaw({ firstName, companyName }) {
  const company = companyName || "your company";
  const cash = `$${Math.round(SUB_CASH_CENTS / 100)}`;
  const asks = [
    "Where did you hear about SubSub?",
    "What made you sign up?",
    "What does a successful partnership with a GC or property manager look like to you?",
  ];
  const refer = `Send a GC, property manager or portfolio manager your link from + Add a GC in the menu. You get ${cash} for each one that starts paying.`;
  const text = `Hi ${firstName || "there"},

I'm ${FOUNDER.name}, founder of SubSub. Thanks for setting up ${company}. SubSub is free for you, for good.

Just reply with a line on any of these:
${asks.map((q, i) => `  ${i + 1}. ${q}`).join("\n")}

Earn ${cash} per referral: ${refer}

Rather talk? ${FOUNDER.demoUrl}

${founderSignatureText()}`;
  const inner = fP(`Hi ${fEsc(firstName || "there")},`)
    + fP(`I'm ${fEsc(FOUNDER.name)}, founder of SubSub. Thanks for setting up ${fEsc(company)}. SubSub is free for you, for good.`)
    + fP("<b>Just reply</b> with a line on any of these:")
    + fList(asks, "ol")
    + fP(`<b>Earn ${fEsc(cash)} per referral.</b> ${fEsc(refer)}`)
    + fButton("Rather talk? Pick a time");
  return { subject: founderSubject(firstName), text, html: founderHtml(inner), ...founderEnvelope() };
}

// A demo booked on book-a-demo.html, in SubSub's own voice and from SubSub's
// own address. Cal sends its confirmation as Cal, under Cal's logo; this is
// the one the person should read, so it says the time in their own zone, the
// link to join, and how to move it. The calendar invite itself comes from the
// host's Google Calendar, which is already SubSub's address.
function demoBookedEmailRaw({ name, start, end, timeZone, meetingUrl }) {
  const tz = timeZone || "America/Los_Angeles";
  const at = new Date(start);
  let when;
  try {
    const day = at.toLocaleDateString("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const t = (d) => d.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
    const zone = at.toLocaleTimeString("en-US", { timeZone: tz, timeZoneName: "short" }).split(" ").pop();
    const fin = end ? new Date(end) : new Date(at.getTime() + 30 * 60_000);
    when = `${day}, ${t(at)} to ${t(fin)} ${zone}`;
  } catch {
    when = at.toUTCString();
  }
  const first = String(name || "").trim().split(/\s+/)[0] || "there";
  const join = meetingUrl
    ? `Join on Google Meet: ${meetingUrl}`
    : "The Google Meet link is in the calendar invite.";
  const text = `Hi ${first},

Your SubSub demo is booked.

When: ${when}

${join}

Need another time? Reply to the calendar invite or pick one at https://subsub.work/book-a-demo.html

-- The SubSub team`;
  return { subject: `Your SubSub demo: ${when}`, text, html: textToHtml(text, meetingUrl || "https://subsub.work") };
}

// What a tenant is sent when their building manager sets them up.
//
// It has one job, and it is not to explain a product: somebody who has just
// been told they can report a leak online needs to know who it is from, what
// it is for, and where to click. Everything else can wait until they are in.
// Inviting a subcontractor to join an account.
//
// This used to be a link the account copied out of SubSub and pasted into
// their own email, which put the one step that matters -- the message
// actually arriving -- outside the product, and left the contractor to
// discover a password screen they were never told about. SubSub sends it
// now, and the link lands on a form that takes their profile and their
// password together.
//
// Written to be read by somebody who has never heard of SubSub and has been
// asked for paperwork by a general contractor they do know. So it leads with
// who is asking, says what is wanted, and says what it is for.
//
// `known` says the invite was raised from a contractor already ON the roster:
// the account typed their company, their contact and their trades in, so the
// link opens a password box and nothing else. Promising "a few minutes: your
// company details, the trades you cover" to that person describes a form they
// will never see, and is why an invite that only wanted a password read like
// a fresh application and went unopened. One predicate decides which wording
// runs and which screen renders (`inviteKnownEnough` in the Worker), because
// the email and the page disagreeing about it is the whole bug.
function subInviteEmailRaw({ contact, companyName, account, link, known = false, quote = null }) {
  const who = account?.name || "A general contractor";
  // Sent with a quote request. What they are asked to price leads, because it
  // is the reason to open the link, and answering happens in SubSub.
  if (quote) {
    const job = quote.jobTitle ? ` on "${quote.jobTitle}"` : "";
    const text = `Hi ${contact || "there"},

${who} has asked ${companyName || "you"} to price ${quote.what || "some work"}${job}. To see the job and send your price, ${known ? "choose a password" : "set up your free SubSub account"} here:
  ${link}

The request is waiting for you once you're in. It's free for you.

The link works once and expires in 30 days.

-- ${who}, through SubSub

${NOREPLY}`;
    return {
      subject: `${who} asked you to price ${quote.what || "a job"} — join SubSub to answer`,
      text,
      html: textToHtml(text, link),
    };
  }
  const text = known ? `Hi ${contact || "there"},

${who} added ${companyName || "your company"} to SubSub, where they send work orders and keep paperwork. Your details are in; just choose a password:
  ${link}

Then upload your insurance, bond and W-9 to start getting work orders. It's free for you.

The link works once and expires in 30 days.

-- ${who}, through SubSub

${NOREPLY}` : `Hi ${contact || "there"},

${who} invited ${companyName || "your company"} to SubSub, where they send work orders and keep paperwork. Set up your account here (a few minutes):
  ${link}

Add your trades and upload your insurance, bond and W-9 to start getting work orders. It's free for you.

The link works once and expires in 30 days.

-- ${who}, through SubSub

${NOREPLY}`;
  return {
    subject: known
      ? `${who} has added ${companyName || "you"} to SubSub — choose a password`
      : `${who} has invited ${companyName || "you"} to join SubSub`,
    text,
    html: textToHtml(text, link),
  };
}

// A subcontractor sending their own paperwork to somebody who asked for it.
//
// Written from the SUBCONTRACTOR, not from SubSub. The recipient asked a
// person for a certificate and a person is answering; a notification from a
// platform they have never heard of is a different, worse message, and it is
// the one that gets deleted.
//
// The hook is the expiry. Anybody can attach a PDF -- what an attachment can
// never do is tell you in eight months that the cover it showed has lapsed.
function docPackEmailRaw({ company, contact, note, link, days, kinds = [] }) {
  const who = company || "A subcontractor";
  const what = kinds.length
    ? kinds.map((k) => `  - ${DOC_LABELS[k] || k}`).join("\n")
    : "  - Their current compliance documents";
  // "Hello", not the to_name: that is whatever was typed in the "who is it
  // for" box, which is as often "Documents" as a person.
  const text = `Hello,

${contact ? `${contact} at ${who}` : who} sent you their subcontractor compliance pack${note ? `:\n\n  "${note}"` : "."}

${what}

Open it here (no account needed):
  ${link}

Each document shows its carrier, coverage and expiry, and the page updates when they renew. The link expires in ${days} days.

-- sent by ${who}, through SubSub

${NOREPLY}`;
  return {
    subject: `${who} sent you their subcontractor compliance pack`,
    text,
    html: textToHtml(text, link),
  };
}

// Adding somebody who works at the account -- a manager, another admin, a
// building owner with a seat.
//
// Adding them used to send nothing at all: a users row, a membership, and
// silence. Whoever was added found out by being told, and got in by noticing
// a link on the sign-in screen that did not say it was for them. This is the
// third of the three invites and it completes the set.
function userInviteEmailRaw({ name, account, role, invitedBy, link, welcome = false }) {
  const who = account?.name || "your team";
  // The owner of an account SubSub set up for them. "Somebody added you" is
  // the wrong news for a company that has never heard of the product: this is
  // their account arriving, so it says welcome and says what is waiting.
  if (welcome) {
    const text = `Hi ${name || "there"},

Welcome to SubSub. We've set up ${who} for you, and you're its admin. Choose a password to get in:
  ${link}

From there you can bring in your subcontractors, keep their insurance current and schedule your jobs. The link works once and expires in 30 days.

-- The SubSub team

${NOREPLY}`;
    return {
      subject: `Welcome to SubSub: ${who} is ready`,
      text,
      html: textToHtml(text, link),
    };
  }
  const what = {
    admin: "an admin",
    pm: "a manager",
    owner: "a building owner",
    contractor: "a contractor",
    tenant: "a resident",
  }[role] || "a member";
  const text = `Hi ${name || "there"},

${invitedBy ? `${invitedBy} added you` : "You've been added"} to ${who} on SubSub as ${what}. Choose a password to get in:
  ${link}

The link works once and expires in 30 days. Not expecting this? Ignore it.

-- ${who}, through SubSub

${NOREPLY}`;
  return {
    subject: `${invitedBy ? `${invitedBy} added you to` : "You've been added to"} ${who} on SubSub`,
    text,
    html: textToHtml(text, link),
  };
}

// The same invite, short enough to survive one text message. Written to be
// read on a lock screen on a roof: who is asking, what it is, the link.
export function subInviteSms({ companyName, account, link, known = false, quote = null }) {
  const who = account?.name || "A contractor";
  if (quote) return `${who} asked ${companyName || "you"} to price ${quote.what || "a job"} on SubSub. `
    + `Join free to see the job and send your price: ${link}`;
  // Same split as the email: a text telling somebody to set up an account,
  // over a link that asks for a password, sends them looking for a form.
  if (known) return `${who} has added ${companyName || "you"} to SubSub. `
    + `Your details are in -- choose a password to sign in: ${link}`;
  return `${who} has invited ${companyName || "you"} to join them on SubSub. `
    + `Set up your account and upload your insurance and license here: ${link}`;
}

function tenantInviteEmailRaw({ firstName, account, propertyName, unit, link }) {
  const who = account?.name || "your building manager";
  const place = [propertyName, unit ? `Unit ${unit}` : null].filter(Boolean).join(", ");
  const text = `Hi ${firstName || "there"},

${who} set you up to report repairs at ${place || "your building"}. Choose a password to get in:
  ${link}

Then report anything that needs fixing, with photos, and follow it without calling. Only you see what you report.

-- ${who}

${NOREPLY}`;
  return {
    subject: `${who}: report repairs at ${place || "your building"}`,
    text,
    html: textToHtml(text, link),
  };
}

// The same, short enough to survive a single text message. Written to be
// read on a lock screen: who, what, link.
export function tenantInviteSms({ account, propertyName, unit, link }) {
  const who = account?.name || "Your building manager";
  const place = [propertyName, unit ? `Unit ${unit}` : null].filter(Boolean).join(", ");
  return `${who}: you can now report repairs at ${place || "your building"} online. `
    + `Set your password: ${link}`;
}

// What a tenant is told when something they reported moves. One sentence
// per stage, in the stage's own words -- the same words the portal shows,
// so the message and the screen never disagree about where a report is.
export const TENANT_STAGE_WORDS = {
  approved: "has been approved, and a contractor is being arranged",
  arranging: "has gone to a contractor, who is finding a time",
  booked: "has a contractor assigned -- a time still needs arranging with you",
  // THE DEFAULT BELONGS TO THE STAGE THAT WANTS IT, not to `stageWords`.
  //
  // It lived in the lookup as `w(detail || "a time to be confirmed")`, which
  // is right for exactly these two and wrong for every stage added after
  // them: a deferral with no date came out reading *"has been put on hold: a
  // time to be confirmed"*, which is nonsense on the one message telling
  // somebody their repair is not coming yet. Each function now answers for
  // its own missing detail.
  visit: (detail) => `has a visit proposed for ${detail || "a time to be confirmed"}.`
    + " Please confirm it in the app, or say if it doesn't work",
  scheduled: (detail) => detail ? `is scheduled for ${detail}` : "has been scheduled",
  declined: (detail) => `hasn't been approved: ${detail}`,
  done: "is done",
  // 066. THE THREE ENDINGS, and the tenant who reported it is the one person
  // who otherwise finds out by the repair never happening. The fallback below
  // answers "has been updated" for an unknown stage, which is true and
  // useless on the one message that has to say the work is not coming.
  cancelled: (detail) => `has been canceled: ${detail}`,
  // A hold without a date is honest about being open-ended rather than
  // promising a day nobody has picked.
  deferred: (detail) => detail
    ? `has been put on hold: ${detail}`
    : "has been put on hold -- your manager will be in touch when it is back",
  // NOT "cancelled". Somebody read the problem and decided there was nothing
  // to fix, which is a different thing from calling the work off, and a
  // tenant told the wrong one of those rings up.
  no_work: (detail) => `has been closed with no work needed: ${detail}`,
};
// `detail` is whatever that stage needs said with it -- the time for a
// visit, the reason for a decline.
const stageWords = (stage, detail) => {
  const w = TENANT_STAGE_WORDS[stage];
  return typeof w === "function" ? w(detail || "") : (w || "has been updated");
};
// "Thu, Oct 2, 2026, 9 AM–11 AM": the date the way niceDate says it, the
// window in 12-hour clock, because that is how somebody says it aloud.
const clock12 = (hhmm) => {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (Number.isNaN(h)) return "";
  return `${((h + 11) % 12) + 1}${m ? ":" + String(m).padStart(2, "0") : ""} ${h >= 12 ? "PM" : "AM"}`;
};
export function visitWhen(v) {
  if (!v?.date) return "";
  const win = v.start_time || v.startTime
    ? `, ${clock12(v.start_time || v.startTime)}${(v.end_time || v.endTime) ? `–${clock12(v.end_time || v.endTime)}` : ""}` : "";
  return `${niceDate(v.date)}${win}`;
}
function tenantStatusEmailRaw({ firstName, account, title, stage, link, detail }) {
  const who = account?.name || "Your building manager";
  const what = stageWords(stage, detail);
  const text = `Hi ${firstName || "there"},

Your report "${title}" ${what}.

See it here:
  ${link}

-- ${who}

Turn these off under My account. ${NOREPLY}`;
  const subject = stage === "visit" ? `${who}: a time for "${title}" — please confirm`
    : stage === "done" ? `${who}: "${title}" is done`
    : stage === "declined" ? `${who}: "${title}" wasn't approved`
    : stage === "cancelled" ? `${who}: "${title}" has been canceled`
    : stage === "deferred" ? `${who}: "${title}" is on hold`
    : stage === "no_work" ? `${who}: "${title}" — nothing needed doing`
    : `${who}: "${title}" has moved`;
  return { subject, text, html: textToHtml(text, link) };
}
// A notice a manager posted to one building, sent to the people who live
// there. The notice itself is the message, so it is quoted whole rather than
// summarised: "the water is off on Tuesday from 9 to 1" is exactly the line
// somebody needs and a paraphrase would lose the hours.
function buildingNoticeEmailRaw({ firstName, account, propertyName, title, body, endsOn, important, link }) {
  const who = account?.name || "Your building manager";
  const until = endsOn ? `\n(Up until ${endsOn}.)` : "";
  const text = `Hi ${firstName || "there"},

${important ? "Important notice" : "Notice"} from ${who} for ${propertyName || "your building"}:

${title}
${body ? `\n${body}\n` : ""}${until}

  ${link}

-- ${who}

${NOREPLY} To answer, contact ${who} as usual.`;
  const subject = `${important ? "Important: " : ""}${who}: ${title}`;
  return { subject, text, html: textToHtml(text, link) };
}

export function tenantStatusSms({ account, title, stage, link, detail }) {
  const who = account?.name || "Your building manager";
  return `${who}: your report "${title}" ${stageWords(stage, detail)}. ${link}`;
}

// Where the link goes in a draft somebody is editing. The token is
// substituted at the moment of sending, not when the draft is composed,
// because the link does not exist yet: sending mints a fresh token and
// revokes whatever came before it.
export const INVITE_LINK_TOKEN = "{link}";

// Put the link back into wording somebody has edited. An invite with no way
// in is not an invite, so a draft that no longer mentions the token gets it
// appended rather than sent without one.
export function withInviteLink(text, link) {
  const body = String(text || "").trim();
  if (!body) return link;
  return body.includes(INVITE_LINK_TOKEN)
    ? body.split(INVITE_LINK_TOKEN).join(link)
    : `${body}\n\n${link}`;
}

// A manager's own wording, delivered exactly the way the default is: same
// plain text, same minimal HTML. An edited invite must not arrive looking
// like a different kind of message from an unedited one.
export function customInviteEmail({ subject, text, link }) {
  const body = withInviteLink(text, link);
  return { subject: String(subject || "").trim(), text: body, html: textToHtml(body, link, { keepLines: true }) };
}

// A plain-text message rendered as minimal HTML. Deliberately not a designed
// template: these are operational notices, they have to survive every client,
// and the text part stays the source of truth.
// The plain-text copy of most emails is wrapped at 80 columns for mail
// clients that show text, and HTML keeps every newline, so inside the wider
// card those wraps split sentences in half. A prose line is joined back onto
// the one before it, in the HTML only. Never an indented line (the detail
// rows and links are indented on purpose), a list item, a signature, or a line
// after one ending in a colon, which introduces what is under it.
const STANDS_ALONE = /^(\s|[-*\u2022\u2014]|\d+[.)]\s|--)/;
export function unwrapProse(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const prev = out.length ? out[out.length - 1] : "";
    if (line.trim() && prev.trim() && !STANDS_ALONE.test(line) && !STANDS_ALONE.test(prev)
      && !/:\s*$/.test(prev)) {
      out[out.length - 1] = prev.replace(/\s+$/, "") + " " + line;
    } else out.push(line);
  }
  return out.join("\n");
}
function bodyHtml(text, link, { keepLines = false } = {}) {
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = esc(keepLines ? text : unwrapProse(text)).replace(/\n/g, "<br>");
  const linked = link
    ? body.replace(esc(link), `<a href="${esc(link)}" style="color:#1B4835">${esc(link)}</a>`)
    : body;
  return `<div style="font:14px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#12211C;max-width:640px">${linked}</div>`;
}

// Every email wears SubSub's header: the logo on a forest band above the body.
// Asked for in so many words -- "generally most emails should have the SubSub
// logo, wrapped like this" -- after the welcome email got it first. One helper
// draws every message, so a new email gets the header by being written at all.
//
// The logo is a PNG on subsub.work rather than inline SVG, because Gmail and
// Outlook do not draw SVG. It sits on a forest band so the white wordmark
// reads, and the alt text is white for the same reason: a client that blocks
// images shows "SubSub" on the band instead of a broken box. Tables and
// bgcolor, because that is what every mail client agrees on.
//
// An account's own words still lead the body and its name still signs it;
// the header says which product carried the message, the same as the footer
// on a work order does.
export const EMAIL_LOGO_URL = "https://subsub.work/email-logo.png";
// `keepLines` is for a message whose words are a person's rather than ours --
// a message somebody wrote, an invite an account typed -- where every line
// break is theirs and joining two lines would rewrite what they said.
// The header row every email wears: SubSub's mark on the forest band. One
// string, so an email sent IN AN ACCOUNT'S NAME can swap it for theirs.
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const SUBSUB_HEADER_ROW = `<tr><td bgcolor="#103528" style="background:#103528;padding:18px 24px;border-radius:10px 10px 0 0">`
  + `<img src="${EMAIL_LOGO_URL}" width="176" height="40" alt="SubSub" style="display:block;border:0;color:#FFFFFF;font:700 22px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">`
  + `</td></tr>`;
const BODY_TD = `<td style="padding:24px;border:1px solid #DDE4E0;border-top:0;border-radius:0 0 10px 10px">`;

export function textToHtml(text, link, opts) {
  const inner = bodyHtml(text, link, opts);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;border-collapse:collapse">`
    + SUBSUB_HEADER_ROW
    + `<tr>${BODY_TD}${inner}</td></tr></table>`;
}

// AN EMAIL A HIRING ACCOUNT SENDS ITS SUBCONTRACTORS WEARS THAT ACCOUNT'S NAME
// AND LOGO. The subcontractor knows the company, not the software, so the
// header is theirs: the logo when they have one, the name set large when not.
// SubSub stays as one small line at the foot, which is how it was sent.
export function brandHeaderRow(brand) {
  const name = esc(brand?.name || "");
  const mark = brand?.logoUrl
    ? `<img src="${esc(brand.logoUrl)}" alt="${name}" height="44" style="display:block;border:0;max-height:44px;max-width:240px;height:44px;width:auto;color:#111;font:700 22px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">`
      + `<div style="margin-top:8px;font:600 14px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1720">${name}</div>`
    : `<div style="font:700 22px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f1720">${name}</div>`;
  return `<tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;padding:18px 24px;border:1px solid #DDE4E0;border-bottom:3px solid #1c7862;border-radius:10px 10px 0 0">${mark}</td></tr>`;
}
const SENT_WITH_ROW = `<tr><td style="padding:12px 24px;font:12px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#526070">Sent with <a href="https://subsub.work" style="color:#526070">SubSub</a></td></tr>`;

export function applyBrand(html, brand) {
  if (!html || !brand?.name || !html.includes(SUBSUB_HEADER_ROW)) return html;
  return html.replace(SUBSUB_HEADER_ROW, brandHeaderRow(brand)).replace(/<\/table>$/, `${SENT_WITH_ROW}</table>`);
}

// A COPY TO WHOEVER SENT IT, so they see exactly what went. The same message,
// with one line on top saying who it went to.
function copyOf({ to, subject, text, html }) {
  const line = `This is a copy of the email sent to ${to}.`;
  return {
    subject: `Copy: ${subject}`,
    text: `${line}\n\n${text}`,
    html: `<p style="margin:0 0 14px;padding:10px 12px;background:#e7f3f0;color:#0f1720;font:13px -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">${esc(line)}</p>${html || ""}`,
  };
}
export const brandedHtml = textToHtml;

// Asking somebody to sign a lien waiver.
//
// Two readers and one template. A subcontractor on the roster gets it with a
// link that opens the waiver whether or not they sign in; a supply house at
// the bottom of a chain has no account and no reason to want one, and the
// link is the whole of how they answer -- the same way every other way into
// this product already works for somebody outside it.
//
// It says WHICH of the four it is, in words, because the difference between
// conditional and unconditional is the difference between "this takes effect
// when the money clears" and "you are giving this up now", and that is the
// sentence somebody reads before deciding whether to open it at all. And it
// names the amount and the through date, since a waiver is only ever for a
// payment and up to a day -- one that does not say which is one nobody can
// check against their own books.
function waiverRequestEmailRaw({ toName, fromName, kindTitle, conditional, amount,
  through, job, link, uploadOnly = false, stateName = null }) {
  const who = fromName || "A customer";
  const how = uploadOnly
    ? `${stateName || "This state"} sets the wording, so sign it on ${stateName ? `${stateName}'s` : "the state's"} own form and upload it at the link.`
    : "Read and sign it at the link, or decline with a note.";
  const text = `Hi ${toName || "there"},

${who} asked you for a lien waiver.

  ${kindTitle}
  Job: ${job || "—"}
  Payment: ${amount}
  Work through: ${through}

${conditional
    ? "It is conditional: it only takes effect once you've received the payment."
    : "It is UNCONDITIONAL: it takes effect when you sign, whether or not the payment clears. Sign only once the money has arrived."}

${how}
  ${link}

-- sent by ${who}, through SubSub

${NOREPLY}`;
  return {
    subject: `${who} asked you for a lien waiver — ${amount}`,
    text,
    html: textToHtml(text, link),
  };
}

// ---- Delivery -------------------------------------------------------------

// Returns a result rather than throwing: a failed notification must not undo
// the action that triggered it, and the caller decides whether to surface it.
// The From line always carries a name. A bare notifications@subsub.work is
// drawn by mail apps as an "N" in a circle, and a sender with no display name
// reads as a script rather than a company, which spam filters weigh too. If
// MAIL_FROM already names itself it is used as set.
// The bare address out of a From line, whether or not it carries a name.
export function mailAddress(from) {
  const f = String(from || "").trim();
  const m = f.match(/<([^>]+)>/);
  return m ? m[1].trim() : f;
}
export function fromWithName(from, name = "SubSub") {
  const f = String(from || "").trim();
  if (!f || /<[^>]+>/.test(f)) return f;
  return `${name} <${f}>`;
}

export async function sendEmail(env, { to, subject, text, html, replyTo, fromName, notice: tag, headers, brand = null, copyTo = null }) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    return { ok: false, error: "mail_not_configured" };
  }
  if (!to) return { ok: false, error: "no_recipient" };
  // What staff saved for this notice on the console. Off product-wide is a
  // refusal the caller logs like any other, so the mail log says WHY nothing
  // went rather than going quiet. New words replace the subject or the body;
  // a template that cannot be read leaves the default, because a notice
  // nobody can read is worse than one in our standard words.
  if (tag?.kind) {
    const saved = await noticeSetting(env, tag.kind);
    if (saved) {
      if (saved.enabled === 0 && !noticeByKey(tag.kind)?.required) return { ok: false, error: "notice_off" };
      // Words a person edited before pressing send are theirs, and outrank
      // the standard words staff saved; off still means off.
      if (saved.subject && !tag.own) subject = renderNotice(saved.subject, tag.vars).slice(0, NOTICE_SUBJECT_MAX);
      if (saved.body && !tag.own) {
        text = renderNotice(saved.body, tag.vars);
        if (tag.tail && !text.includes(tag.tail)) text = `${text.replace(/\s+$/, "")}\n\n${tag.tail}`;
        html = textToHtml(text, tag.vars?.link || null);
      }
    }
  }

  // Sent in a hiring account's name: their header, and "<Account> via SubSub"
  // as the sender, which is what a mail app shows before anything is opened.
  if (!brand && tag?.kind && noticeByKey(tag.kind)?.fromAccount) brand = await brandFromVars(env, tag.vars);
  if (brand?.name) {
    html = applyBrand(html, brand);
    if (!fromName) fromName = `"${String(brand.name).replace(/["\\<>]/g, "").slice(0, 60)} via SubSub"`;
  }
  const result = await deliver(env, { to, subject, text, html, replyTo, fromName, headers });
  // The copy goes only once the real one did, so it never reads as sent when
  // it was not. Its own failure is reported beside the result, never as it.
  if (result.ok && copyTo && String(copyTo).trim().toLowerCase() !== String(to).trim().toLowerCase()) {
    const c = copyOf({ to, subject, text, html });
    const r2 = await deliver(env, { to: copyTo, subject: c.subject, text: c.text, html: c.html, fromName });
    result.copied = r2.ok ? copyTo : null;
    if (!r2.ok) result.copyError = r2.error;
  }
  return result;
}

// Who an account-sent email is from, read off what the composer was given:
// the account's id when it has one (then its logo, if one is uploaded), else
// whatever name it carried.
export async function accountBrand(env, id, name = null) {
  return brandFromVars(env, { "account.id": id, "account.name": name });
}
async function brandFromVars(env, vars = {}) {
  const id = vars["account.id"] || vars["host.id"] || null;
  let name = vars["account.name"] || vars.accountName || vars.fromName || null;
  let logoUrl = null;
  if (id && env.DB) {
    try {
      const a = await env.DB.prepare(`SELECT name, logo_key FROM accounts WHERE id = ?`).bind(id).first();
      if (a) { name = a.name || name; if (a.logo_key) logoUrl = `https://api.subsub.work/api/logo/${encodeURIComponent(id)}`; }
    } catch { /* the name alone still brands it */ }
  }
  return name ? { name, logoUrl } : null;
}

async function deliver(env, { to, subject, text, html, replyTo, fromName, headers }) {
  let res, body;
  try {
    // RESEND_API_BASE exists so this path can be exercised against a local
    // stand-in; unset, it is Resend.
    const base = env.RESEND_API_BASE || "https://api.resend.com";
    res = await fetch(`${base}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromName ? `${fromName} <${mailAddress(env.MAIL_FROM)}>` : fromWithName(env.MAIL_FROM),
        to: [to],
        subject,
        text,
        html,
        ...(replyTo ? { reply_to: replyTo } : {}),
        // 110. List-Unsubscribe on a lead email, so the mail client's own
        // unsubscribe button works as well as the link in the footer.
        ...(headers && Object.keys(headers).length ? { headers } : {}),
      }),
    });
    body = await res.json().catch(() => ({}));
  } catch (err) {
    return { ok: false, error: "unreachable", detail: String(err?.message || err) };
  }
  if (!res.ok) {
    return { ok: false, error: "send_failed", status: res.status,
      detail: body?.message || body?.name || "" };
  }
  return { ok: true, id: body?.id || null };
}

// Somebody wants to work with a contractor who is ALREADY on SubSub.
//
// This one is different from the invite above in the way that matters: they
// do not have to do anything to join, because they already have. Their
// profile, their crews, their insurance and their licence are on file and
// current. What is being asked is permission to see them.
//
// So the email says that plainly, and it says what accepting hands over.
// A contractor who cannot tell the difference between this and a signup
// will read it as more paperwork and leave it.
function connectRequestEmailRaw({ account, company, message, link }) {
  const who = account?.name || "A contractor";
  const text = `Hi ${company?.contact || "there"},

${who} wants to work with ${company?.company || "your company"} on SubSub.${message ? `\n\nThey added: "${message}"` : ""}

Nothing to fill in. If you accept, they can send you work orders and see your trades, crews, availability and documents. Nothing is shared until you accept, and you can end it later.

Accept or decline:
  ${link}

-- ${who}, through SubSub

${NOREPLY}`;
  return {
    subject: `${who} wants to work with you on SubSub`,
    text,
    html: textToHtml(text, link),
  };
}

// The same, on a lock screen. The one thing it must carry is that this is a
// yes/no, not a form.
export function connectRequestSms({ account, link }) {
  const who = account?.name || "A contractor";
  return `${who} wants to work with you on SubSub. You're already set up -- `
    + `nothing to fill in, just accept or decline: ${link}`;
}

// The account-user invite, short enough for one text message. Same rule as
// the subcontractor one: who is asking, what it is, the link.
export function userInviteSms({ account, role, link }) {
  const who = account?.name || "A company";
  const what = role === "contractor"
    ? "so you can see and answer your work orders"
    : role === "owner" ? "so you can see and request work at your buildings"
    : role === "tenant" ? "so you can report repairs"
    : "so you can use the account";
  return `${who} has added you on SubSub, ${what}. Choose a password here: ${link}`;
}

// A work order, on a lock screen. The three things that decide whether
// somebody turns up: who wants the work, what trade, and by when they have
// to answer.
export function workOrderIssuedSms({ job, trade, woNumber, account, respondBy, claimLink = null }) {
  const who = account?.name || "A contractor";
  const where = job?.address ? ` at ${job.address}` : "";
  const by = respondBy ? ` Reply by ${String(respondBy).slice(0, 10)}.` : "";
  return `${who} has sent you work order ${woNumber} — ${trade}${where}.${by} `
    + `Accept or decline it in SubSub. ${footerSms(claimLink)}`;
}

// A certificate renewed, to somebody who was already sent the old one.
//
// It leads with the thing they wanted -- the new expiry date -- and says why
// they are hearing from us in the first line, because the second most likely
// reaction to an unexpected email is "who is this". Short: they did not ask
// for a newsletter, they asked for a certificate.
function docRenewedEmailRaw({ company, contact, kind, expiresOn, link, days }) {
  const who = company || "A subcontractor";
  const what = DOC_LABELS[kind] || kind;
  const text = `Hello,

${who} renewed their ${what.toLowerCase()}. It now runs to ${expiresOn}.

  ${link}

You're getting this because ${contact ? `${contact} at ${who}` : who} sent you their subcontractor compliance pack through SubSub. The link lasts ${days} days, and the page has a line to stop these updates.

-- sent on behalf of ${who}, through SubSub`;
  return { subject: `${who} renewed their ${what.toLowerCase()}`, text, html: textToHtml(text, link) };
}

// Told once, when an account has enough of a roster to want it to fill itself.
//
// It points at the screen rather than pasting eighty lines of HTML into an
// email: nobody copies code cleanly out of an email on a phone, and the panel
// has a Copy button and a preview.
function embedNudgeEmailRaw({ name, accountName, subdomain, subs }) {
  const text = `Hi ${name || "there"},

You have ${subs} contractors on ${accountName}. To get the next ones without chasing, let them apply from your website: they fill in a form and land on your Contractors screen for you to approve.

Copy the code from My account > Branding > Website forms, or share the hosted form:
  https://${subdomain}.subsub.work/?apply=1

-- SubSub`;
  return { subject: `Let contractors apply to ${accountName} from your website`, text,
    html: textToHtml(text, `https://${subdomain}.subsub.work/?apply=1`) };
}

// "Everything sent to you, on one page." Asked for from a pack page, delivered
// by email -- because holding a forwarded share proves somebody received mail
// at an address once, not that they control it now.
// WHO SENT IT LEADS, AND THE READER IS NOT GREETED BY A WORD THE SENDER
// TYPED. The share's to_name is whatever the subcontractor wrote in the
// "who is it for" box, which is as often "Documents" or "Accounts payable"
// as a person, so "Hi Documents" is what this used to say. A plain "Hello"
// is right for all of them. What the reader needs is which companies sent
// paperwork and what it is, so those are the subject and the first line.
function docInboxEmailRaw({ senders = [], count, link, days }) {
  const names = (Array.isArray(senders) ? senders : []).map((x) => String(x || "").trim()).filter(Boolean);
  const n = Math.max(Number(count) || 0, names.length);
  const shown = names.slice(0, 3);
  const more = n - shown.length;
  const who = shown.length === 0
    ? (n === 1 ? "A subcontractor" : `${n || "Your"} subcontractors`)
    : more > 0 ? `${shown.join(", ")} and ${more} more`
    : shown.length === 1 ? shown[0]
    : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  const one = n <= 1;
  const text = `Hello,

${who} ${one ? "has" : "have each"} sent you ${one ? "their" : "a"} subcontractor compliance pack through SubSub: their insurance certificate, bond and agreement, whichever they have on file, each with its expiry date.

${one ? "It is" : "They are all"} on one page here:
  ${link}

No account needed. The link lasts ${days} days.

-- SubSub`;
  const subject = shown.length === 0 ? "Subcontractor compliance packs sent to you"
    : one ? `${shown[0]} sent you their subcontractor compliance pack`
    : n === 2 && shown.length === 2 ? `${shown[0]} and ${shown[1]} sent you subcontractor compliance packs`
    : `${shown[0]} and ${n - 1} others sent you subcontractor compliance packs`;
  return { subject, text, html: textToHtml(text, link) };
}

// A finished move-in or move-out report, to the owner of the building.
//
// IT CARRIES NO PHOTOGRAPHS, and that is the design rather than a saving. A
// unit is a dozen rooms and a phone fills each with four, so the attachment
// would be tens of megabytes and the thing worth looking at — a room, its
// verdict, its note and its pictures together — is not a thing an email can
// draw. What it does carry is the shape of the answer (how many rooms, how
// many flagged) and a link into their own seat, where the record lives and
// stays live.
//
// The counts are in the message because an owner reading on a phone decides
// from them whether to open it tonight or on Monday, and "0 flagged" is the
// commonest and best answer this product can give them.
function inspectionReportEmailRaw({ firstName, account, kindLabel, propertyName,
  unit, walkedOn, tenantName, rooms, flagged, link }) {
  const who = account?.name || "your property manager";
  const place = [propertyName, unit ? `Unit ${unit}` : null].filter(Boolean).join(", ");
  const verdict = flagged
    ? `${flagged} of the ${rooms} rooms ${flagged === 1 ? "needs" : "need"} something doing.`
    : `All ${rooms} rooms were fine — nothing flagged.`;
  const text = `Hi ${firstName || "there"},

${who} finished the ${String(kindLabel || "").toLowerCase()} inspection of ${place || "your building"}${
  walkedOn ? ` on ${walkedOn}` : ""}${tenantName ? ` (${tenantName})` : ""}. ${verdict}

Read it room by room, with photos:
  ${link}

-- ${who}

${NOREPLY}`;
  return {
    subject: `${who}: ${kindLabel || "Inspection"} report for ${place || "your building"}`,
    text,
    html: textToHtml(text, link),
  };
}

// ---- The Sub Passport (077) -------------------------------------------------

// A hiring account asking to open a sub's certificate and W-9. The sub decides;
// nothing opens until they say yes, and the email says so in those words,
// because "somebody wants your tax form" is the sentence a careful person
// stops at.
function passportAccessRequestEmailRaw({ company, contact, accountName, requesterName, message, link }) {
  const who = accountName || "A company";
  const text = `Hi ${contact || company?.company || "there"},

${who}${requesterName ? ` (${requesterName})` : ""} asked to see your certificate of insurance and W-9.${message ? `\n\nThey added: "${message}"` : ""}

Nothing opens until you say yes, and you can take it back any time. Approve or decline:
  ${link}

-- SubSub

${NOREPLY}`;
  return { subject: `${who} asked to see your insurance and W-9`, text, html: textToHtml(text, link) };
}

// The answer, to the person who asked.
function passportAccessDecisionEmailRaw({ firstName, companyName, approved, link }) {
  const sub = companyName || "The subcontractor";
  const text = approved
    ? `Hi ${firstName || "there"},

${sub} approved your request. Their certificate of insurance and W-9 now open from their Passport while you're signed in:
  ${link}

-- SubSub

${NOREPLY}`
    : `Hi ${firstName || "there"},

${sub} declined your request to see their certificate of insurance and W-9. Their Passport still shows what's on file:
  ${link}

-- SubSub

${NOREPLY}`;
  return {
    subject: approved ? `${sub} shared their insurance and W-9 with you` : `${sub} declined your document request`,
    text, html: textToHtml(text, link),
  };
}

// The licence running out, at 30, 7 and 0 days. The date is the state
// register's own, never one the sub typed, and the email says which register.
function licenseExpiryEmailRaw({ company, contact, number, expiresOn, daysOut, registry, link }) {
  const reg = registry || "the state";
  const lapsed = daysOut <= 0;
  const lead = lapsed
    ? `Your contractor license ${number ? `(${number}) ` : ""}runs out today (${expiresOn}) according to ${reg}.`
    : `Your contractor license ${number ? `(${number}) ` : ""}runs out on ${expiresOn}, ${daysOut} day${daysOut === 1 ? "" : "s"} from now, according to ${reg}.`;
  const text = `Hi ${contact || company?.company || "there"},

${lead}

Renew it with ${reg}. SubSub checks the register nightly, so it updates by itself; nothing to upload. If it lapses, your "SubSub Verified" badge comes off.

Your Passport: ${link}

-- SubSub

${NOREPLY}`;
  return {
    subject: lapsed ? "Your contractor license runs out today" : `Your contractor license runs out in ${daysOut} days`,
    text, html: textToHtml(text, link),
  };
}

// 080. Everything waiting on one person, in one email. Sent nightly while an
// item stands (see app/shared/remind.js), so a crew with three jobs to time
// gets one message rather than three, and the subject says how many.
function actionReminderEmailRaw({ firstName, lines = [], link, fromName }) {
  const n = lines.length;
  const text = `Hi ${firstName || "there"},

${n === 1 ? "This is waiting on you:" : `These ${n} things are waiting on you:`}

${lines.map((l) => `  - ${l}`).join("\n")}

Answer here:
  ${link}

-- ${fromName || "SubSub"}

These reminders stop once it's answered. ${NOREPLY}`;
  const subject = n === 1
    ? `Waiting on you: ${lines[0].replace(/\s*\(waiting \d+ days?\)\.?$/, "").slice(0, 90)}`
    : `${n} things are waiting on you`;
  return { subject, text, html: textToHtml(text, link) };
}
// 081. Somebody wrote to you and it has sat unread. One email covers every
// thread that is waiting, and it quotes the start of the last message so the
// reader can tell a "thanks!" from a "the water is coming through the
// ceiling" without opening anything. Replies go in the app, because this
// address is not read by anybody.
// 083. ONE MESSAGE, SENT THE MOMENT IT IS WRITTEN. It carries the whole
// message rather than a preview, because the point is that somebody can read
// it and answer without opening anything. With a reply address it says
// replying works and puts the marker above the quoted part; without one it
// says so, because a reply to an address nobody reads is a reply that vanishes.
export function messageEmail({ firstName, who, about, body, photoCount = 0, link, fromName, canReply }) {
  const photos = photoCount ? `\n\n(${photoCount === 1 ? "1 photo" : `${photoCount} photos`} attached in SubSub.)` : "";
  const said = String(body || "").trim() || (photoCount ? "Sent a photo." : "");
  const how = canReply
    ? "Reply to this email to answer. Your reply is added to the conversation in SubSub."
    : "Replies to this email aren't received; answer in SubSub instead.";
  const text = `${canReply ? `-- ${REPLY_MARKER} --\n\n` : ""}Hi ${firstName || "there"},

${who}${about ? ` (${about})` : ""} wrote:

${said}${photos}

${how}

Open the conversation:
  ${link}

-- ${fromName || "SubSub"}`;
  const subject = `${who}${about ? ` · ${about}` : ""}: ${String(said).replace(/\s+/g, " ").slice(0, 60)}${said.length > 60 ? "..." : ""}`;
  return { subject, text, html: textToHtml(text, link, { keepLines: true }) };
}

// 109. An email to a CRM lead, in words somebody on the account wrote. Theirs,
// so it is not on the Notifications screen and not ours to shorten. The
// marker above it is where a reply is cut, so a homeowner's answer lands in
// the CRM Inbox without the whole thread quoted under it.
export function leadEmail({ body, accountName, senderName = "", canReply = false, unsubscribe = null }) {
  const said = String(body || "").trim();
  const sign = [senderName, accountName].filter(Boolean).join("\n");
  // 110. Every email to a lead says how to stop them, in words and a link
  // (CAN-SPAM). Without a link (a database without 110) the words still say
  // how: a reply lands in the CRM Inbox.
  const foot = unsubscribe
    ? `\n\n--\nYou're getting this because you asked ${accountName || "us"} about work on your home. Don't want these emails? Unsubscribe: ${unsubscribe}`
    : `\n\n--\nDon't want these emails? Reply STOP and we'll stop.`;
  const text = `${canReply ? `-- ${REPLY_MARKER} --\n\n` : ""}${said}${sign ? `\n\n${sign}` : ""}${foot}`;
  return { text, html: textToHtml(text, null, { keepLines: true }) };
}

// 110. A homeowner filled in the account's own website form.
function websiteLeadEmailRaw({ firstName, who, phone, email, services = [], message, link, repeat = false }) {
  const text = `Hi ${firstName || "there"},

${who || "A homeowner"} ${repeat ? "asked again" : "asked for an estimate"} through your website form${services.length ? `: ${services.join(", ").toLowerCase()}` : ""}.
${[phone, email].filter(Boolean).join(" · ")}
${message ? `\n"${String(message).slice(0, 300)}"\n` : ""}
They're in your CRM as a lead. Open them here:
${link}`;
  return { subject: `New website lead: ${who || "a homeowner"}`, text, html: textToHtml(text, link) };
}

// 121. A text, WhatsApp or Messenger message from a homeowner, arrived in the
// CRM Inbox. Said once per conversation in 30 minutes, not per message.
function channelMessageEmailRaw({ firstName, who, channel, message, link, isNew = false }) {
  const text = `Hi ${firstName || "there"},

${who || "Somebody"} sent you a ${channel || "message"}${isNew ? ". They're new, so they're in your CRM as a lead now" : ""}:
${message ? `\n"${String(message).slice(0, 300)}"\n` : ""}
Reply from your CRM Inbox:
${link}`;
  return { subject: `New ${channel || "message"} from ${who || "a homeowner"}`, text, html: textToHtml(text, link) };
}

// 113. An estimate (called a proposal before 114) the homeowner opens and
// signs from a link. The keys keep the old word; the words say estimate.
function proposalSentEmailRaw({ firstName, account, title, total, link, expires, senderName }) {
  const text = `Hi ${firstName || "there"},

Here is your estimate from ${account?.name || "us"}: ${title}, ${total}.

Look it over and sign it here:
${link}
${expires ? `\nIt's good until ${expires}.` : ""}
Questions? Just reply or give us a call.

${senderName ? `${senderName}\n` : ""}The ${account?.name || "team"} team`;
  return { subject: `Your estimate from ${account?.name || "us"}: ${title}`, text, html: textToHtml(text, link) };
}

function proposalSignedEmailRaw({ firstName, who, title, total, signer, link }) {
  const text = `Hi ${firstName || "there"},

${who || "A homeowner"} signed your estimate: ${title}, ${total}. Signed as ${signer}.

The appointment is marked sold. Open it to make the job:
${link}`;
  return { subject: `Signed: ${who || "a homeowner"}, ${total}`, text, html: textToHtml(text, link) };
}

function proposalDeclinedEmailRaw({ firstName, who, title, note, link }) {
  const text = `Hi ${firstName || "there"},

${who || "A homeowner"} declined your estimate: ${title}.${note ? `\n\n"${String(note).slice(0, 300)}"` : ""}

Open them here:
${link}`;
  return { subject: `Declined: ${who || "a homeowner"}`, text, html: textToHtml(text, link) };
}

// 113. A new lead, the moment it arrives: to the sales manager it was routed
// to, or to the office when nobody owns it.
function leadArrivedEmailRaw({ firstName, who, phone, email, source, services = [], link, yours = false }) {
  const text = `Hi ${firstName || "there"},

${yours ? "A new lead is yours" : "A new lead just came in"}: ${who || "a homeowner"}${services.length ? `, ${services.join(", ").toLowerCase()}` : ""}${source ? ` (${source})` : ""}.
${[phone, email].filter(Boolean).join(" · ")}

Open them here:
${link}`;
  return { subject: `${yours ? "New lead for you" : "New lead"}: ${who || "a homeowner"}`, text, html: textToHtml(text, link) };
}

// 113. After the job: asking the homeowner for a review, in the account's
// name, only when they agreed to email.
function reviewRequestEmailRaw({ firstName, account, link }) {
  const text = `Hi ${firstName || "there"},

Thank you for choosing ${account?.name || "us"}. If you have a minute, would you leave us a review on whichever site you use? It helps neighbors find us.

${link}

The ${account?.name || "team"} team`;
  return { subject: `How did we do? A quick review for ${account?.name || "us"}`, text, html: textToHtml(text, link) };
}

// 083. A reply by email that could not be added, told to the person it came
// from. Only ever sent to the address the reply address was issued to.
export function messageReplyRefusedEmail(reason) {
  const text = `Your email reply couldn't be added to the conversation:

${reason}

-- SubSub`;
  return { subject: "Your reply didn't reach SubSub", text, html: textToHtml(text) };
}

function messageNotifyEmailRaw({ firstName, threads = [], link, fromName }) {
  const n = threads.reduce((k, t) => k + (t.count || 1), 0);
  const quote = (s) => {
    const one = String(s || "").replace(/\s+/g, " ").trim();
    return one.length > 160 ? `${one.slice(0, 157)}...` : one;
  };
  const lines = threads.map((t) => `  - ${t.who}${t.about ? ` (${t.about})` : ""}: "${quote(t.preview) || "sent a photo"}"`);
  const text = `Hi ${firstName || "there"},

${n === 1 ? "You have a new message:" : `You have ${n} new messages:`}

${lines.join("\n")}

Read and reply here:
  ${link}

-- ${fromName || "SubSub"}

Replies to this email aren't read; answer in the app.`;
  const subject = threads.length === 1
    ? `New message from ${threads[0].who}`
    : `${n} new messages`;
  return { subject, text, html: textToHtml(text, link) };
}

// Saved notice settings, read once a minute per isolate rather than once per
// email: a sweep that sends two hundred reminders asks D1 once. A save on the
// console clears it in that isolate (forgetNoticeSettings); elsewhere it is at
// most a minute behind. A database without 104 has no table, which reads as
// nothing saved: every notice goes out in its standard words.
let noticeCache = null;
let noticeCacheAt = 0;
export function forgetNoticeSettings() { noticeCache = null; noticeCacheAt = 0; }
export async function noticeSettings(env) {
  if (noticeCache && Date.now() - noticeCacheAt < 60000) return noticeCache;
  const map = new Map();
  try {
    const { results } = await env.DB.prepare(
      `SELECT kind, enabled, subject, body, updated_at, updated_by FROM notice_settings`).all();
    for (const r of results || []) map.set(r.kind, r);
  } catch (err) {
    if (!/no such table/i.test(String(err?.message || err))) console.error("[notices] read failed:", err?.message || err);
  }
  noticeCache = map;
  noticeCacheAt = Date.now();
  return map;
}
async function noticeSetting(env, kind) {
  if (!env?.DB) return null;
  return (await noticeSettings(env)).get(kind) || null;
}

// EVERY COMPOSER ABOVE THAT IS A SUBSUB NOTICE IS TAGGED WITH ITS KEY, so
// sendEmail can apply what staff saved on the console's Notifications screen:
// switched off product-wide, or new words. The tag carries the values the
// composer was given, which are what a saved template's {{placeholders}}
// read. The list is shared/notices.js; test:notices requires every entry to
// be wrapped here.
function notice(key, fn) {
  return (args, ...rest) => {
    const m = fn(args, ...rest);
    if (m && typeof m === "object" && !m.notice) {
      m.notice = { kind: key, vars: noticeVars(args) };
      // THE FOOTER IS NOT A SETTING, and new words from the console are not
      // a way round it: a work order says how it was sent whatever its body
      // says, so the line rides along under any saved words.
      if (key === "wo_issued") m.notice.tail = footerText(args?.claimLink || null);
    }
    return m;
  };
}
export const rosterJoinedEmail = notice("roster_joined", rosterJoinedEmailRaw);
export const appointmentBookedEmail = notice("appointment_booked", appointmentBookedEmailRaw);
export const websiteLeadEmail = notice("website_lead", websiteLeadEmailRaw);
export const channelMessageEmail = notice("channel_message", channelMessageEmailRaw);
export const appointmentAssignedEmail = notice("appointment_assigned", appointmentAssignedEmailRaw);
export const followUpAssignedEmail = notice("followup_assigned", followUpAssignedEmailRaw);
export const followUpDueEmail = notice("followup_due", followUpDueEmailRaw);
export const appointmentReminderEmail = notice("appointment_reminder", appointmentReminderEmailRaw);
export const proposalSentEmail = notice("proposal_sent", proposalSentEmailRaw);
export const proposalSignedEmail = notice("proposal_signed", proposalSignedEmailRaw);
export const proposalDeclinedEmail = notice("proposal_declined", proposalDeclinedEmailRaw);
export const leadArrivedEmail = notice("lead_arrived", leadArrivedEmailRaw);
export const reviewRequestEmail = notice("review_request", reviewRequestEmailRaw);
export const applicationReceivedEmail = notice("application_received", applicationReceivedEmailRaw);
export const applicationDecidedEmail = notice("application_decided", applicationDecidedEmailRaw);
export const subInviteEmail = notice("sub_invite", subInviteEmailRaw);
export const userInviteEmail = notice("user_invite", userInviteEmailRaw);
export const connectRequestEmail = notice("connect_request", connectRequestEmailRaw);
export const docRequestEmail = notice("doc_request", docRequestEmailRaw);
export const docFindingsEmail = notice("doc_findings", docFindingsEmailRaw);
export const docUploadedEmail = notice("doc_uploaded", docUploadedEmailRaw);
export const docExpiryEmail = notice("doc_expiry", docExpiryEmailRaw);
export const licenseExpiryEmail = notice("license_expiry", licenseExpiryEmailRaw);
export const docPackEmail = notice("doc_pack", docPackEmailRaw);
export const docRenewedEmail = notice("doc_renewed", docRenewedEmailRaw);
export const docInboxEmail = notice("doc_inbox", docInboxEmailRaw);
export const agreementSentEmail = notice("agreement_sent", agreementSentEmailRaw);
export const crewEventEmail = notice("crew_event", crewEventEmailRaw);
export const autoScheduleRequestEmail = notice("auto_schedule_request", autoScheduleRequestEmailRaw);
export const workOrderIssuedEmail = notice("wo_issued", workOrderIssuedEmailRaw);
export const overflowPostEmail = notice("overflow_post", overflowPostEmailRaw);
export const actionReminderEmail = notice("action_reminder", actionReminderEmailRaw);
export const tenantInviteEmail = notice("tenant_invite", tenantInviteEmailRaw);
export const tenantStatusEmail = notice("tenant_status", tenantStatusEmailRaw);
export const buildingNoticeEmail = notice("building_notice", buildingNoticeEmailRaw);
export const messageNotifyEmail = notice("message_notify", messageNotifyEmailRaw);
export const welcomeEmail = notice("welcome", welcomeEmailRaw);
export const founderIntroEmail = notice("founder_intro", founderIntroEmailRaw);
export const founderSubEmail = notice("founder_sub", founderSubEmailRaw);
export const demoBookedEmail = notice("demo_booked", demoBookedEmailRaw);
export const embedNudgeEmail = notice("embed_nudge", embedNudgeEmailRaw);
export const passportAccessRequestEmail = notice("passport_access_request", passportAccessRequestEmailRaw);
export const passportAccessDecisionEmail = notice("passport_access_decision", passportAccessDecisionEmailRaw);
export const waiverRequestEmail = notice("waiver_request", waiverRequestEmailRaw);
export const inspectionReportEmail = notice("inspection_report", inspectionReportEmailRaw);
