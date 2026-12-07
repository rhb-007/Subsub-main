// 119. INTERNAL EVENTS for the companies on a roster: a holiday party, a
// performance review, a training day, a safety meeting. One list of kinds and
// one validator, read by the route, the screens and the tests, because a kind
// the screen offers and the route refuses is a form that cannot be sent.

export const EVENT_KINDS = [
  { id: "holiday_party", label: "Holiday party" },
  { id: "performance_review", label: "Performance review" },
  { id: "training", label: "Training" },
  { id: "safety_meeting", label: "Safety meeting" },
  { id: "team_meeting", label: "Team meeting" },
  { id: "other", label: "Other" },
];
export const eventKindLabel = (id) => EVENT_KINDS.find((k) => k.id === id)?.label || "Event";

export const EVENT_RESPONSES = ["pending", "going", "declined"];
export const EVENT_RESPONSE_WORDS = { pending: "No answer yet", going: "Going", declined: "Can't make it" };

export const MAX_EVENT_INVITEES = 200;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const realDay = (k) => {
  if (!DAY_RE.test(String(k || ""))) return false;
  const [y, m, d] = k.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

// What an event says. Every field is checked, nothing is guessed: a time
// with no date, an end before its start, or a kind nobody offered is refused
// by name so the form can point at the box.
export function validEvent(body = {}, { requireInvitees = true } = {}) {
  const kind = String(body.kind || "").trim();
  if (!EVENT_KINDS.some((k) => k.id === kind)) return { ok: false, error: "bad_kind", field: "kind" };
  const title = String(body.title || "").trim() || eventKindLabel(kind);
  if (title.length > 120) return { ok: false, error: "title_too_long", field: "title" };
  const location = String(body.location || "").trim();
  if (location.length > 300) return { ok: false, error: "location_too_long", field: "location" };
  const notes = String(body.notes || "").trim();
  if (notes.length > 2000) return { ok: false, error: "notes_too_long", field: "notes" };
  const date = String(body.date || "").trim();
  if (!realDay(date)) return { ok: false, error: "bad_date", field: "date" };
  const start = String(body.start || "").trim();
  const end = String(body.end || "").trim();
  if (start && !TIME_RE.test(start)) return { ok: false, error: "bad_time", field: "start" };
  if (end && !TIME_RE.test(end)) return { ok: false, error: "bad_time", field: "end" };
  if (end && !start) return { ok: false, error: "end_without_start", field: "start" };
  if (start && end && end <= start) return { ok: false, error: "end_before_start", field: "end" };
  const ids = [...new Set((Array.isArray(body.companyIds) ? body.companyIds : []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (requireInvitees && !ids.length) return { ok: false, error: "nobody_invited", field: "companyIds" };
  if (ids.length > MAX_EVENT_INVITEES) return { ok: false, error: "too_many_invitees", field: "companyIds" };
  return { ok: true, event: { kind, title, location: location || null, date, start: start || null, end: end || null,
    notes: notes || null, companyIds: ids } };
}

export function eventErrText(e) {
  const code = e?.body?.error || e?.error || e?.message || "";
  if (code === "migration_needed") return `Events are not switched on yet: migration ${e?.body?.migration || "119_crew_events"} has to be pasted first.`;
  return ({
    bad_kind: "Pick what kind of event it is.",
    title_too_long: "Keep the name under 120 characters.",
    location_too_long: "That location is too long.",
    notes_too_long: "Those notes are too long.",
    bad_date: "Pick a real date.",
    bad_time: "Pick a real time.",
    end_without_start: "Add a start time, or leave the end blank.",
    end_before_start: "The end has to be after the start.",
    nobody_invited: "Invite at least one company.",
    too_many_invitees: `At most ${MAX_EVENT_INVITEES} companies on one event.`,
    not_on_roster: "One of those companies isn't on your roster.",
    not_found: "That event isn't available.",
    canceled: "That event was canceled.",
    bad_response: "Pick Going or Can't make it.",
  })[code] || "That didn't go through. Try again.";
}

// The one line every screen and the calendar use for when.
export function eventWhenText(ev, fmtDay = (d) => d) {
  const day = fmtDay(ev.date);
  if (!ev.start) return `${day}, all day`;
  const t = (hhmm) => {
    const [h, m] = hhmm.split(":").map(Number);
    const ap = h >= 12 ? "PM" : "AM";
    const hh = h % 12 || 12;
    return m ? `${hh}:${String(m).padStart(2, "0")} ${ap}` : `${hh} ${ap}`;
  };
  return ev.end ? `${day}, ${t(ev.start)}–${t(ev.end)}` : `${day}, ${t(ev.start)}`;
}
