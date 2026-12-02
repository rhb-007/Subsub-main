// 116. APPLE CALENDAR (AND ANY CALENDAR THAT TAKES A SUBSCRIPTION URL).
//
// A private feed per person, read by Apple Calendar, Outlook or anything else
// that subscribes to an .ics address. It carries exactly the events the
// Google Calendar sync writes -- the same `eventFor` / `salesEventFor` -- so
// the two cannot describe one visit two ways, and the same things are left
// off: no phone numbers, no tenant names, no prices.
//
// A feed is read-only by its nature: a calendar app polls it (Apple every few
// minutes to an hour, Outlook every few hours) and nothing is ever written
// back. So there is no busy check here, which needs to read a calendar.
//
// Times are written in UTC (worked out with `wallToUtc`), not as a named zone,
// because a TZID needs a VTIMEZONE block and a calendar that cannot read one
// shows the time wrong silently. A day with no time is an all-day event.
/* global TextEncoder */
import { wallToUtc } from "./gcal.js";

export const ICAL_KINDS = {
  jobs: { name: "SubSub Jobs", label: "Jobs" },
  sales: { name: "SubSub Sales", label: "Sales appointments" },
};
export const ICAL_TOKEN_RE = /^[a-z0-9]{32}$/;

// Text in an .ics value: backslash, semicolon, comma and newline escaped.
export const icsText = (v) => String(v ?? "")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,")
  .replace(/\r?\n/g, "\\n");

// Lines longer than 75 octets are folded: a CRLF and one space, counted in
// bytes so a multi-byte character is never split in half.
export function foldLine(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = "", n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = out.length ? 74 : 75;
    if (n + b > limit) { out.push(cur); cur = ""; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const pad = (x) => String(x).padStart(2, "0");
const utcStamp = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
};
const dateOnly = (k) => String(k).replace(/-/g, "");

// One end of an event as a property: an all-day date, or a UTC time.
function when(prop, part) {
  if (part?.date) return `${prop};VALUE=DATE:${dateOnly(part.date)}`;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(part?.dateTime || ""));
  if (!m) return null;
  const ms = wallToUtc(m[1], m[2], part.timeZone);
  return ms == null ? null : `${prop}:${utcStamp(ms)}`;
}

// A calendar from Google-shaped events. `uid` is stable per visit or
// appointment, so a calendar app updates an event in place rather than
// drawing a second one when its time moves.
export function icsCalendar({ name, events = [], now = Date.now() }) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SubSub//Calendar feed//EN", "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT30M", "X-PUBLISHED-TTL:PT30M"];
  for (const { uid, ev } of events) {
    const start = when("DTSTART", ev.start), end = when("DTEND", ev.end);
    if (!start || !end) continue;
    lines.push("BEGIN:VEVENT", `UID:${icsText(uid)}@subsub.work`, `DTSTAMP:${utcStamp(now)}`, start, end,
      `SUMMARY:${icsText(ev.summary)}`);
    if (ev.description) lines.push(`DESCRIPTION:${icsText(ev.description)}`);
    if (ev.location) lines.push(`LOCATION:${icsText(ev.location)}`);
    lines.push(`TRANSP:${ev.transparency === "transparent" ? "TRANSPARENT" : "OPAQUE"}`);
    if (/\(proposed\)$/.test(ev.summary || "")) lines.push("STATUS:TENTATIVE");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

// The address a feed is read from, and the webcal:// form Apple's devices
// open straight into Calendar.
export const icalUrl = (token, base = "https://api.subsub.work") => `${base}/api/public/ical/${token}.ics`;
export const webcalUrl = (url) => String(url).replace(/^https?:\/\//, "webcal://");
// The token from a requested path, with or without the .ics on the end.
export function icalPathToken(seg) {
  const t = String(seg || "").replace(/\.ics$/i, "");
  return ICAL_TOKEN_RE.test(t) ? t : null;
}
