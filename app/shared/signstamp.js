// How a signature on an agreement is dated.
//
// A date alone is not enough on a contract: two parties in two time zones can
// both be right about "the day it was signed" and disagree. So every
// signature carries the exact minute, AM or PM, and the time zone it is
// stated in. The zone is the HIRING ACCOUNT's, for both signatures, so one
// document states both times one way. It is stamped at the moment of signing
// and never read live afterward, the same rule as everything else on a signed
// agreement: an account that later changes its time zone must not move a
// signature.
//
// The account's zone is its own setting when it has chosen one; otherwise it
// is worked out from its state (STATE_TZ). A state that spans two zones takes
// the one most of it is in, and the setting is how an account on the other
// side says so.

import { US_TIMEZONES } from "./contactchannels.js";

export { US_TIMEZONES };
const TZ_IDS = US_TIMEZONES.map((t) => t.id);

// The zone most of each state is in. Indiana, Kentucky, Tennessee, Florida,
// Michigan, the Dakotas, Nebraska, Kansas, Texas, Oregon and Idaho span two;
// the larger part wins here and the account's own setting covers the rest.
export const STATE_TZ = {
  AL: "America/Chicago", AK: "America/Anchorage", AZ: "America/Phoenix", AR: "America/Chicago",
  CA: "America/Los_Angeles", CO: "America/Denver", CT: "America/New_York", DE: "America/New_York",
  DC: "America/New_York", FL: "America/New_York", GA: "America/New_York", HI: "Pacific/Honolulu",
  ID: "America/Denver", IL: "America/Chicago", IN: "America/New_York", IA: "America/Chicago",
  KS: "America/Chicago", KY: "America/New_York", LA: "America/Chicago", ME: "America/New_York",
  MD: "America/New_York", MA: "America/New_York", MI: "America/New_York", MN: "America/Chicago",
  MS: "America/Chicago", MO: "America/Chicago", MT: "America/Denver", NE: "America/Chicago",
  NV: "America/Los_Angeles", NH: "America/New_York", NJ: "America/New_York", NM: "America/Denver",
  NY: "America/New_York", NC: "America/New_York", ND: "America/Chicago", OH: "America/New_York",
  OK: "America/Chicago", OR: "America/Los_Angeles", PA: "America/New_York", RI: "America/New_York",
  SC: "America/New_York", SD: "America/Chicago", TN: "America/Chicago", TX: "America/Chicago",
  UT: "America/Denver", VT: "America/New_York", VA: "America/New_York", WA: "America/Los_Angeles",
  WV: "America/New_York", WI: "America/Chicago", WY: "America/Denver",
};

// One of the zones offered, or null. A zone outside the list is refused
// rather than stored, because a signature dated in a zone nobody picked is a
// date nobody can check.
export const validTz = (tz) => (TZ_IDS.includes(String(tz || "")) ? String(tz) : null);

export const tzForState = (state) => STATE_TZ[String(state || "").trim().toUpperCase()] || null;

// A signer's title. Required on a signature, because "who signed for the
// company" is a person AND their authority to bind it.
export const MAX_SIGNER_TITLE = 80;
export function cleanSignerTitle(raw) {
  const t = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!t) return { error: "title_required" };
  if (t.length > MAX_SIGNER_TITLE) return { error: "title_too_long" };
  return { value: t };
}

// A stored timestamp is UTC: D1's CURRENT_TIMESTAMP ("2026-12-12 23:45:00")
// or an ISO string. Read either as UTC, never as local time.
export function stampDate(at) {
  if (!at) return null;
  let s = String(at).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(s)) s = s.replace(" ", "T") + "Z";
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s += "Z";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

// "December 12, 2026 at 3:45 PM PST". The zone's own short name (PST or PDT,
// whichever applied that day), so the reader never has to work out daylight
// saving. With no zone it is stated in UTC and says so, rather than guessing.
export function signedStamp(at, tz, locale = "en-US") {
  const d = stampDate(at);
  if (!d) return "";
  const zone = validTz(tz) || "UTC";
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone: zone, year: "numeric", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short",
  }).formatToParts(d);
  const g = (t) => parts.find((p) => p.type === t)?.value || "";
  const day = new Intl.DateTimeFormat(locale, { timeZone: zone, year: "numeric", month: "long", day: "numeric" }).format(d);
  return `${day} at ${g("hour")}:${g("minute")} ${g("dayPeriod").toUpperCase()} ${g("timeZoneName")}`.replace(/\s+/g, " ").trim();
}
