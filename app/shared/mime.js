/* global btoa, TextEncoder */
// 117. AN EMAIL AS IT GOES OVER THE WIRE, for a message sent from somebody's
// own mailbox (Gmail's API takes the raw message; SMTP sends it as is).
// Resend builds its own, so this is only for the mailbox path.
//
// multipart/alternative with the plain text first and the HTML second, both
// base64 so no line length or character can break them. Headers are ASCII:
// a subject or a name with anything else in it goes as an RFC 2047 encoded
// word. A header value can never carry a line break, or it would be a second
// header somebody slipped in.
/* global TextEncoder */

const b64 = (str) => {
  const bytes = new TextEncoder().encode(String(str));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const wrap76 = (s) => s.replace(/.{1,76}/g, (m) => `${m}\r\n`).replace(/\r\n$/, "");
// eslint-disable-next-line no-control-regex
const ascii = (s) => /^[\x20-\x7e]*$/.test(s);
const clean = (v) => String(v ?? "").replace(/[\r\n]+/g, " ").trim();
export const encodeWord = (v) => {
  const s = clean(v);
  return ascii(s) ? s : `=?UTF-8?B?${b64(s)}?=`;
};
// "Name" <address>, the name quoted and encoded as needed.
export const addressHeader = (email, name = "") => {
  const e = clean(email);
  const n = clean(name);
  if (!n) return `<${e}>`;
  return ascii(n) ? `"${n.replace(/["\\]/g, "")}" <${e}>` : `${encodeWord(n)} <${e}>`;
};
export const validEmail = (e) => /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/.test(String(e || "").trim());

export function buildMime({ from, fromName = "", to, subject, text, html = null, replyTo = null, headers = {},
  date = new Date(), messageId = null, boundary = null }) {
  if (!validEmail(from) || !validEmail(to)) throw new Error("bad_address");
  const id = messageId || `<${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}@subsub.work>`;
  const bnd = boundary || `ss_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const lines = [
    `From: ${addressHeader(from, fromName)}`,
    `To: ${addressHeader(to)}`,
    `Subject: ${encodeWord(subject)}`,
    `Date: ${new Date(date).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: ${id}`,
    "MIME-Version: 1.0",
  ];
  if (replyTo && validEmail(replyTo)) lines.push(`Reply-To: ${addressHeader(replyTo)}`);
  for (const [k, v] of Object.entries(headers || {})) {
    if (!/^[A-Za-z][A-Za-z0-9-]{0,60}$/.test(k)) continue;
    lines.push(`${k}: ${clean(v)}`);
  }
  if (!html) {
    lines.push("Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(text || "")));
  } else {
    lines.push(`Content-Type: multipart/alternative; boundary="${bnd}"`, "",
      `--${bnd}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(text || "")),
      `--${bnd}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(html)),
      `--${bnd}--`);
  }
  return lines.join("\r\n") + "\r\n";
}

// base64url of the whole message, which is what Gmail's send takes as `raw`.
export const base64url = (str) => b64(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
