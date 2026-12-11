// 121. The ways a homeowner reaches an account from its website -- a call, a
// text, Facebook Messenger, WhatsApp -- and the hours somebody is there to
// answer. Read by the Worker, the screen, the website snippet and the tests,
// so the four cannot disagree.
//
// What each one really is:
//   call      -- a tel: link to a number the account chooses. SubSub has no
//                telephony, so a call is between the homeowner and that phone
//                and is not recorded here.
//   text      -- a Twilio number on SubSub's Twilio account. A text to it
//                arrives in the CRM Inbox and is answered from there.
//   whatsapp  -- a WhatsApp sender on SubSub's Twilio account, the same way.
//   messenger -- the account's Facebook Page, connected to SubSub's Meta app
//                with a Page access token. A message arrives in the Inbox and
//                is answered from there.
//
// Somebody who messages first has started a conversation, so replying on that
// channel needs no separate consent; what it does need is the provider's own
// rule (WhatsApp and Messenger allow a free-form reply only within 24 hours of
// their last message) and nobody having said STOP or been marked Do not
// contact.

import { SUBSUB_MARK_SVG } from "./embed.js";

const str = (v, max) => String(v ?? "").trim().slice(0, max);
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const ten = (v) => { const d = digits(v); return d.length === 11 && d.startsWith("1") ? d.slice(1) : d; };

export const CONTACT_CHANNELS = {
  call: { label: "Talk to us", sub: "Tell us what you need" },
  text: { label: "Text message", sub: "Send us a text" },
  messenger: { label: "Messenger", sub: "Chat on Facebook" },
  whatsapp: { label: "WhatsApp", sub: "Message us anytime" },
};
export const MESSAGE_CHANNELS = ["text", "whatsapp", "messenger"];

export const DAY_IDS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_LABELS = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
export const US_TIMEZONES = [
  { id: "America/New_York", label: "Eastern" },
  { id: "America/Chicago", label: "Central" },
  { id: "America/Denver", label: "Mountain" },
  { id: "America/Phoenix", label: "Arizona" },
  { id: "America/Los_Angeles", label: "Pacific" },
  { id: "America/Anchorage", label: "Alaska" },
  { id: "Pacific/Honolulu", label: "Hawaii" },
];
const TZ_IDS = US_TIMEZONES.map((t) => t.id);

// The standard week a new account starts from: weekdays 8 to 6, Saturday 9
// to 1, Sunday closed. Open 24/7 is a switch over it, not a second schedule.
export const DEFAULT_DAYS = {
  sun: null,
  mon: { open: "08:00", close: "18:00" }, tue: { open: "08:00", close: "18:00" },
  wed: { open: "08:00", close: "18:00" }, thu: { open: "08:00", close: "18:00" },
  fri: { open: "08:00", close: "18:00" }, sat: { open: "09:00", close: "13:00" },
};
export const DEFAULT_AWAY = "Thanks for reaching out. We're away right now and will reply as soon as we're back.";
export const MAX_AWAY = 320;
// Free-form replies on WhatsApp and Messenger, after their last message.
export const REPLY_WINDOW_HOURS = { whatsapp: 24, messenger: 24 };
// One away reply per conversation in this long, so a homeowner who sends
// three texts at 11pm gets one answer, not three.
export const AWAY_QUIET_HOURS = 12;
export const MAX_REPLY_BODY = 1000;

export function defaultChannelSettings() {
  return {
    hours: { always: false, tz: "America/Los_Angeles", days: JSON.parse(JSON.stringify(DEFAULT_DAYS)) },
    call: { on: false, number: "", afterHours: true },
    text: { on: false, number: "" },
    whatsapp: { on: false, number: "" },
    messenger: { on: false, pageId: "", pageName: "" },
    away: { on: true, message: DEFAULT_AWAY },
  };
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (t) => { const m = TIME_RE.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

// A saved settings object, checked. Unknown keys are dropped; a channel
// switched on without what it needs is refused by name.
export function validChannelSettings(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const d = defaultChannelSettings();
  const h = o.hours && typeof o.hours === "object" ? o.hours : {};
  const tz = TZ_IDS.includes(h.tz) ? h.tz : null;
  if (h.tz !== undefined && !tz) return { ok: false, error: "bad_timezone", key: "hours.tz" };
  const days = {};
  for (const id of DAY_IDS) {
    const v = h.days && typeof h.days === "object" ? h.days[id] : d.hours.days[id];
    if (v === null || v === undefined || v === false) { days[id] = null; continue; }
    const a = mins(v.open), b = mins(v.close);
    if (a === null || b === null) return { ok: false, error: "bad_time", key: `hours.days.${id}` };
    if (b <= a) return { ok: false, error: "closes_before_opens", key: `hours.days.${id}` };
    days[id] = { open: v.open, close: v.close };
  }
  const hours = { always: h.always === true, tz: tz || d.hours.tz, days };

  const num = (ch, key) => {
    const c = o[ch] && typeof o[ch] === "object" ? o[ch] : {};
    const n = ten(c.number);
    if (c.number && n.length !== 10) return { err: { ok: false, error: "bad_number", key: `${ch}.number` } };
    if (c.on === true && !n) return { err: { ok: false, error: "number_required", key: `${ch}.number` } };
    return { v: { on: c.on === true && !!n, number: n, ...(key ? { [key]: c[key] !== false } : {}) } };
  };
  const call = num("call", "afterHours");
  if (call.err) return call.err;
  const text = num("text");
  if (text.err) return text.err;
  const whatsapp = num("whatsapp");
  if (whatsapp.err) return whatsapp.err;

  const m = o.messenger && typeof o.messenger === "object" ? o.messenger : {};
  const pageId = digits(m.pageId).slice(0, 30);
  if (m.pageId && !pageId) return { ok: false, error: "bad_page_id", key: "messenger.pageId" };
  const pageName = str(m.pageName, 80).replace(/^@/, "").replace(/^https?:\/\/(www\.)?(m\.me|facebook\.com)\//i, "").replace(/\/.*$/, "");
  if (pageName && !/^[A-Za-z0-9.\-]{1,80}$/.test(pageName)) return { ok: false, error: "bad_page_name", key: "messenger.pageName" };
  if (m.on === true && !pageId) return { ok: false, error: "page_id_required", key: "messenger.pageId" };
  const messenger = { on: m.on === true && !!pageId, pageId, pageName };

  const a = o.away && typeof o.away === "object" ? o.away : {};
  const message = str(a.message, MAX_AWAY + 1);
  if (message.length > MAX_AWAY) return { ok: false, error: "away_too_long", key: "away.message" };
  const away = { on: a.on !== false, message: message || DEFAULT_AWAY };

  return { ok: true, value: { hours, call: call.v, text: text.v, whatsapp: whatsapp.v, messenger, away } };
}

// Stored settings read back: whatever is missing is the default, so an
// account that never opened the tab reads as everything off.
export function channelSettingsFrom(stored) {
  const d = defaultChannelSettings();
  if (!stored || typeof stored !== "object") return d;
  const chk = validChannelSettings({ ...d, ...stored, hours: { ...d.hours, ...(stored.hours || {}) } });
  return chk.ok ? chk.value : d;
}

// The day and minute it is in the account's time zone.
function localNow(tz, date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const day = String(get("weekday") || "").toLowerCase().slice(0, 3);
  return { day, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

// Whether somebody is there right now.
export function isOpenAt(hours, date = new Date()) {
  if (!hours) return false;
  if (hours.always) return true;
  const { day, minute } = localNow(hours.tz, date);
  const d = hours.days?.[day];
  if (!d) return false;
  return minute >= mins(d.open) && minute < mins(d.close);
}

const clock = (t) => {
  const m = mins(t);
  const h = Math.floor(m / 60), mm = m % 60, h12 = h % 12 || 12;
  return `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

// When it next opens, in words: "8 AM", "Monday at 8 AM". null when it is
// open now, or when no day is open at all.
export function nextOpenText(hours, date = new Date()) {
  if (!hours || hours.always || isOpenAt(hours, date)) return null;
  const { day, minute } = localNow(hours.tz, date);
  const i = DAY_IDS.indexOf(day);
  for (let k = 0; k < 8; k++) {
    const id = DAY_IDS[(i + k) % 7];
    const d = hours.days?.[id];
    if (!d) continue;
    if (k === 0 && minute >= mins(d.open)) continue;
    if (k === 0) return clock(d.open);
    if (k === 1) return `tomorrow at ${clock(d.open)}`;
    return `${DAY_LABELS[id]} at ${clock(d.open)}`;
  }
  return null;
}

// The line over the buttons on the website.
export function availabilityText(hours, date = new Date()) {
  if (hours?.always) return "Available 24/7/365";
  if (isOpenAt(hours, date)) return "Available now";
  const next = nextOpenText(hours, date);
  return next ? `Away now · back ${next}` : "Away now";
}

// The week as lines for the settings screen and the snippet's title.
export function hoursSummary(hours) {
  if (hours?.always) return ["Open 24 hours, 7 days a week"];
  return DAY_IDS.map((id) => `${DAY_LABELS[id]}: ${hours?.days?.[id] ? `${clock(hours.days[id].open)} – ${clock(hours.days[id].close)}` : "Closed"}`);
}

// Links the homeowner's phone opens.
export const telLink = (n) => `tel:+1${ten(n)}`;
export const smsLink = (n) => `sms:+1${ten(n)}`;
export const waLink = (n) => `https://wa.me/1${ten(n)}`;
export const messengerLink = (m) => `https://m.me/${encodeURIComponent(m?.pageName || m?.pageId || "")}`;

// ---------------------------------------------------------------------------
// Inbound.

// A Twilio inbound message: an SMS, or WhatsApp when the numbers carry the
// "whatsapp:" prefix. null when it is not a message we can read.
export function parseTwilioInbound(p) {
  const o = p && typeof p === "object" ? p : {};
  const from = String(o.From || ""), to = String(o.To || "");
  const wa = /^whatsapp:/i.test(from) || /^whatsapp:/i.test(to);
  const f = ten(from.replace(/^whatsapp:/i, "")), t = ten(to.replace(/^whatsapp:/i, ""));
  if (f.length !== 10 || t.length !== 10) return null;
  const media = [];
  const n = Math.min(Number(o.NumMedia) || 0, 10);
  for (let i = 0; i < n; i++) if (o[`MediaUrl${i}`]) media.push(String(o[`MediaUrl${i}`]));
  const body = str(o.Body, 4000);
  if (!body && !media.length) return null;
  return { channel: wa ? "whatsapp" : "text", from: f, to: t, body, id: str(o.MessageSid || o.SmsSid, 64) || null, media };
}

// A Messenger webhook body, as a list of messages. Echoes of the Page's own
// replies, deliveries, reads and anything that is not a message are skipped.
export function parseMessengerWebhook(json) {
  const out = [];
  if (!json || json.object !== "page" || !Array.isArray(json.entry)) return out;
  for (const e of json.entry) {
    for (const ev of Array.isArray(e?.messaging) ? e.messaging : []) {
      const msg = ev?.message;
      if (!msg || msg.is_echo) continue;
      const sender = String(ev?.sender?.id || ""), page = String(ev?.recipient?.id || e?.id || "");
      if (!/^\d+$/.test(sender) || !/^\d+$/.test(page)) continue;
      const media = (Array.isArray(msg.attachments) ? msg.attachments : [])
        .map((a) => a?.payload?.url).filter((u) => typeof u === "string" && /^https:\/\//.test(u)).slice(0, 10);
      const body = str(msg.text, 4000);
      if (!body && !media.length) continue;
      out.push({ channel: "messenger", pageId: page, from: sender, body, id: str(msg.mid, 200) || null, media,
        at: Number(ev.timestamp) ? new Date(Number(ev.timestamp)).toISOString() : null });
    }
  }
  return out;
}

// A text that asks to stop. Carriers and Twilio honor these on their own;
// SubSub records it so nobody presses Reply over it.
const STOP_WORDS = ["stop", "stopall", "unsubscribe", "cancel", "end", "quit", "optout", "opt-out", "revoke"];
const START_WORDS = ["start", "unstop", "yes"];
export const isStopWord = (body) => STOP_WORDS.includes(String(body || "").trim().toLowerCase());
export const isStartWord = (body) => START_WORDS.includes(String(body || "").trim().toLowerCase());

// Whether a reply on this channel can go now, from the conversation's own
// messages (any order). null when it can; otherwise why not, by name.
export function replyBlock(channel, { messages = [], settings, dnc = false, now = new Date() }) {
  if (!MESSAGE_CHANNELS.includes(channel)) return "bad_channel";
  if (!settings?.[channel]?.on) return "channel_off";
  if (dnc) return "do_not_contact";
  const mine = messages.filter((m) => m.channel === channel && m.direction === "inbound" && (m.status === "received"))
    .sort((a, b) => String(b.createdAt || b.created_at).localeCompare(String(a.createdAt || a.created_at)));
  if (!mine.length) return "no_conversation";
  // The newest of their messages that says STOP or START decides.
  const word = mine.find((m) => isStopWord(m.body) || isStartWord(m.body));
  if (word && isStopWord(word.body)) return "they_said_stop";
  const hrs = REPLY_WINDOW_HOURS[channel];
  if (hrs) {
    const last = new Date(mine[0].createdAt || mine[0].created_at).getTime();
    if (!Number.isFinite(last) || now.getTime() - last > hrs * 3600 * 1000) return "window_closed";
  }
  return null;
}
export const REPLY_BLOCK_TEXT = {
  channel_off: "This channel is switched off in CRM, Setup, Channels.",
  do_not_contact: "This lead is marked Do not contact.",
  no_conversation: "They haven't messaged you on this channel, so there's nothing to reply to.",
  they_said_stop: "They replied STOP, so no more texts can go to them until they send START.",
  window_closed: "It's been more than 24 hours since their last message, so WhatsApp and Messenger won't deliver a reply. Call or email them instead.",
  not_configured: "This channel isn't set up on SubSub yet.",
};

// The window's end, for the screen: "until 3:40 PM".
export function replyWindowEnds(channel, messages = []) {
  const hrs = REPLY_WINDOW_HOURS[channel];
  if (!hrs) return null;
  const last = messages.filter((m) => m.channel === channel && m.direction === "inbound")
    .map((m) => new Date(m.createdAt || m.created_at).getTime()).filter(Number.isFinite).sort((a, b) => b - a)[0];
  return last ? new Date(last + hrs * 3600 * 1000).toISOString() : null;
}

export function validReply(b) {
  const o = b && typeof b === "object" ? b : {};
  const channel = MESSAGE_CHANNELS.includes(o.channel) ? o.channel : null;
  if (!channel) return { ok: false, error: "bad_channel" };
  const body = str(o.body, MAX_REPLY_BODY + 1);
  if (!body) return { ok: false, error: "body_required" };
  if (body.length > MAX_REPLY_BODY) return { ok: false, error: "too_long" };
  return { ok: true, value: { channel, body } };
}

// A lead made from somebody who messaged first.
export function leadFromInbound(msg, { profile = null } = {}) {
  const source = msg.channel === "text" ? "text_message" : msg.channel;
  const first = str(profile?.firstName, 60) || null;
  const last = str(profile?.lastName, 60) || null;
  return {
    stage: "lead", source, firstName: first, lastName: last,
    phone: msg.channel === "messenger" ? null : msg.from, email: null, services: [], address: null,
    notes: msg.channel === "messenger" && !first ? "Messaged your Facebook Page." : null,
  };
}

// ---------------------------------------------------------------------------
// The website snippet. Built per load from the saved settings, like the lead
// form, so a change reaches every page it is on within the cache.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));

const ICONS = {
  call: '<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1 11.4 11.4 0 0 0 .57 3.6 1 1 0 0 1-.25 1z"/>',
  text: '<path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4V5a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="8.5" cy="10.5" r="1"/><circle cx="12" cy="10.5" r="1"/><circle cx="15.5" cy="10.5" r="1"/>',
  messenger: '<path d="M12 3C6.9 3 3 6.7 3 11.4c0 2.6 1.2 4.9 3.2 6.4V21l3-1.6c.9.2 1.8.4 2.8.4 5.1 0 9-3.7 9-8.4S17.1 3 12 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 13.6l3-3.2 2.3 2 3.7-3.2-3 3.2-2.3-2z" fill="currentColor"/>',
  whatsapp: '<path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 8.3c.2-.4.4-.4.7-.4h.4c.2 0 .4.1.5.4l.6 1.5c.1.2 0 .4-.1.6l-.5.6c.6 1.1 1.5 2 2.7 2.6l.6-.6c.2-.2.4-.2.6-.1l1.4.7c.3.1.4.3.4.6 0 .9-.8 1.6-1.6 1.6-3 0-6-3-6-5.9 0-.4.1-.8.3-1.1z"/>',
};
const icon = (id) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="currentColor">${ICONS[id]}</svg>`;

// What the snippet draws, as data, so the screen's preview and the tests can
// read the same thing the website gets. `only` narrows it to the channels a
// pasted module asked for; a channel that is switched off never draws, asked
// for or not.
export const CHANNEL_ORDER = ["call", "text", "messenger", "whatsapp"];
export function contactWidgetItems(settings, only) {
  const s = settings || defaultChannelSettings();
  const want = Array.isArray(only) ? new Set(only) : null;
  const items = [];
  if (s.call?.on) items.push({ id: "call", href: telLink(s.call.number), ...CONTACT_CHANNELS.call, afterHours: s.call.afterHours });
  if (s.text?.on) items.push({ id: "text", href: smsLink(s.text.number), ...CONTACT_CHANNELS.text });
  if (s.messenger?.on) items.push({ id: "messenger", href: messengerLink(s.messenger), ...CONTACT_CHANNELS.messenger });
  if (s.whatsapp?.on) items.push({ id: "whatsapp", href: waLink(s.whatsapp.number), ...CONTACT_CHANNELS.whatsapp });
  return want ? items.filter((i) => want.has(i.id)) : items;
}

// What a checkbox list on the screen turns into: the channels in their fixed
// order, unknown words dropped. Empty or missing means every channel.
export function channelList(v) {
  const raw = Array.isArray(v) ? v : String(v ?? "").split(/[\s,]+/);
  const set = new Set(raw.map((x) => String(x).toLowerCase()));
  const out = CHANNEL_ORDER.filter((id) => set.has(id));
  return out.length ? out : null;
}

const MARK_TOKEN = "__SUBSUB_MARK__";
const opensNew = (id) => (id === "messenger" || id === "whatsapp" ? ' target="_blank" rel="noopener"' : "");

function moduleMarkup(items, mark = MARK_TOKEN) {
  const call = items.find((i) => i.id === "call");
  const msgs = items.filter((i) => i.id !== "call");
  const row = (i, cls) => `<a class="ssc-item ${cls}" href="${esc(i.href)}"${opensNew(i.id)} data-ssc="${i.id}">`
    + `<span class="ssc-ico">${icon(i.id)}</span><span class="ssc-txt"><span class="ssc-lbl">${esc(i.label)}</span><span class="ssc-sub">${esc(i.sub)}</span></span></a>`;
  return `<div class="ssc subsub-contact">
  <div class="ssc-status"><span class="ssc-dot"></span><span class="ssc-avail"></span></div>
  ${call ? row(call, "ssc-call") : ""}
  ${msgs.length ? `${call ? '<div class="ssc-or">Or message us on</div>' : ""}<div class="ssc-msgs${call ? " ssc-under" : ""}">${msgs.map((i) => row(i, "ssc-msg")).join("")}</div>` : ""}
  <a class="ssc-by" href="https://subsub.work" target="_blank" rel="noopener" aria-label="Powered by SubSub CRM">Powered by ${mark}<span class="ssc-rule" aria-hidden="true"></span><span>CRM</span></a>
</div>`;
}

// Every rule scoped under the box, and colors inherited from the page it
// sits on, so it reads as part of their site rather than ours.
const MODULE_CSS = `.subsub-contact{font:inherit;color:inherit;max-width:420px;container-type:inline-size}
.subsub-contact *{box-sizing:border-box}
.subsub-contact .ssc-status{display:flex;align-items:center;gap:10px;font-size:13px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;margin:0 0 18px}
.subsub-contact .ssc-dot{width:12px;height:12px;border-radius:50%;background:#4ade80;box-shadow:0 0 0 4px rgba(74,222,128,.18);flex:none}
.subsub-contact.ssc-away .ssc-dot{background:#f5a524;box-shadow:0 0 0 4px rgba(245,165,36,.18)}
.subsub-contact .ssc-status .ssc-avail{color:#4ade80}
.subsub-contact.ssc-away .ssc-status .ssc-avail{color:#f5a524}
.subsub-contact .ssc-item{display:flex;align-items:center;gap:16px;color:inherit;text-decoration:none;padding:8px 0;min-height:56px}
.subsub-contact .ssc-ico{width:52px;height:52px;border-radius:50%;border:1px solid currentColor;border-color:color-mix(in srgb,currentColor 30%,transparent);display:flex;align-items:center;justify-content:center;flex:none}
.subsub-contact .ssc-msg .ssc-ico{width:42px;height:42px;border-radius:10px}
.subsub-contact .ssc-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.subsub-contact .ssc-lbl{font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:16px}
.subsub-contact .ssc-sub{opacity:.7;font-size:15px}
.subsub-contact .ssc-item:hover .ssc-lbl{text-decoration:underline}
.subsub-contact .ssc-or{font-size:12px;letter-spacing:.16em;text-transform:uppercase;opacity:.6;font-weight:700;margin:10px 0 4px 68px}
.subsub-contact .ssc-under{margin-left:26px;padding-left:16px;border-left:1px solid color-mix(in srgb,currentColor 25%,transparent)}
.subsub-contact .ssc-call.ssc-closed{display:none}
.subsub-contact .ssc-by{display:inline-flex;align-items:center;gap:7px;margin-top:18px;font-size:11px;opacity:.55;color:inherit;text-decoration:none}
.subsub-contact .ssc-by svg{height:11px;width:auto}
.subsub-contact .ssc-rule{width:1px;height:11px;background:currentColor;opacity:.6}
@container (max-width:340px){.subsub-contact .ssc-under{margin-left:0;padding-left:12px}.subsub-contact .ssc-or{margin-left:0}}`;

export function contactWidgetParts(settings, only) {
  const items = contactWidgetItems(settings, only);
  if (!items.length) return null;
  return { markup: moduleMarkup(items, SUBSUB_MARK_SVG.trim()), css: MODULE_CSS, items };
}

// One channel as a button of its own, for a header, a hero or a footer. It is
// a plain link: a tap opens the phone, the messages app, Messenger or
// WhatsApp, exactly as the module's row does.
export const BUTTON_LABELS = { call: "Call us", text: "Text us", messenger: "Messenger", whatsapp: "WhatsApp" };
const BUTTON_CSS = `.subsub-btn{display:inline-flex;align-items:center;gap:10px;min-height:44px;padding:11px 20px;border-radius:8px;font:inherit;font-weight:700;font-size:15px;line-height:1.2;text-decoration:none;background:var(--ssb-bg,#16241d);color:var(--ssb-fg,#fff);border:1px solid var(--ssb-bg,#16241d);cursor:pointer;white-space:nowrap}
.subsub-btn svg{width:20px;height:20px;flex:none}
.subsub-btn:hover{filter:brightness(1.1)}
.subsub-btn:focus-visible{outline:2px solid var(--ssb-bg,#16241d);outline-offset:3px}
.subsub-btn.ssb-outline{background:transparent;color:var(--ssb-bg,currentColor);border-color:currentColor}
.subsub-btn.ssc-closed{display:none}`;

function buttonMarkup(item) {
  return `<a class="subsub-btn ssb-${item.id}" href="${esc(item.href)}"${opensNew(item.id)} data-ssb="${item.id}">${icon(item.id)}<span>${esc(BUTTON_LABELS[item.id])}</span></a>`;
}

export function contactButtonParts(settings, id) {
  const item = contactWidgetItems(settings, [id])[0];
  if (!item) return null;
  return { markup: buttonMarkup(item), css: BUTTON_CSS, item };
}

// Every combination of the channels switched on, keyed by the list it is for,
// so a pasted module draws the same markup the preview does rather than a
// second copy of it assembled in the visitor's browser. Four channels make at
// most fifteen, and the SubSub mark is sent once rather than in each.
function moduleVariants(settings) {
  const on = contactWidgetItems(settings);
  const out = {};
  for (let mask = 1; mask < 1 << on.length; mask++) {
    const pick = on.filter((_, i) => mask & (1 << i));
    out[pick.map((i) => i.id).join(",")] = moduleMarkup(pick);
  }
  return out;
}

// The script every pasted snippet loads. It fills a module box
// (data-subsub-contact, or the older id="subsub-contact") with the channels it
// lists, and a button box (data-subsub-button="text") with that one channel.
// The hours are worked out in the visitor's browser at load, so "Available
// now" is true when it is read.
export function contactWidgetLoaderJs(settings) {
  const on = contactWidgetItems(settings);
  if (!on.length) return "/* SubSub: no contact channels are switched on */";
  const safe = (x) => JSON.stringify(x).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const s = settings;
  const cfg = { hours: s.hours, afterHours: s.call?.afterHours !== false, order: on.map((i) => i.id) };
  const buttons = {};
  for (const i of on) buttons[i.id] = buttonMarkup(i);
  return `/* SubSub contact channels. Built from your SubSub settings each time it loads. */
(function () {
  if (window.__subsubContact) { window.__subsubContact(); return; }
  var MODULES = ${safe(moduleVariants(settings))};
  var BUTTONS = ${safe(buttons)};
  var MARK = ${safe(SUBSUB_MARK_SVG.trim())};
  var CSS = ${safe(MODULE_CSS + "\n" + BUTTON_CSS)};
  var CFG = ${safe(cfg)};
  var DAYS = ["sun","mon","tue","wed","thu","fri","sat"];
  var NAMES = {sun:"Sunday",mon:"Monday",tue:"Tuesday",wed:"Wednesday",thu:"Thursday",fri:"Friday",sat:"Saturday"};
  function mins(t){var m=/^(\\d\\d):(\\d\\d)$/.exec(t||"");return m?+m[1]*60+ +m[2]:null;}
  function clock(t){var m=mins(t),h=Math.floor(m/60),mm=m%60;return (h%12||12)+(mm?":"+(mm<10?"0":"")+mm:"")+(h<12?" AM":" PM");}
  function local(){try{var f=new Intl.DateTimeFormat("en-US",{timeZone:CFG.hours.tz,weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date());var g=function(t){for(var i=0;i<f.length;i++)if(f[i].type===t)return f[i].value;};return {day:String(g("weekday")).toLowerCase().slice(0,3),minute:+g("hour")*60+ +g("minute")};}catch(e){return null;}}
  function status(){
    if (CFG.hours.always) return {open:true,text:"Available 24/7/365"};
    var n=local(); if(!n) return {open:true,text:"Available"};
    var d=CFG.hours.days[n.day];
    if (d && n.minute>=mins(d.open) && n.minute<mins(d.close)) return {open:true,text:"Available now"};
    var i=DAYS.indexOf(n.day);
    for (var k=0;k<8;k++){var id=DAYS[(i+k)%7],x=CFG.hours.days[id];if(!x)continue;if(k===0&&n.minute>=mins(x.open))continue;
      return {open:false,text:"Away now · back "+(k===0?clock(x.open):k===1?"tomorrow at "+clock(x.open):NAMES[id]+" at "+clock(x.open))};}
    return {open:false,text:"Away now"};
  }
  function style(){
    if (document.getElementById("subsub-contact-style")) return;
    var st = document.createElement("style");
    st.id = "subsub-contact-style";
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  function el(html){var b=document.createElement("div");b.innerHTML=html;return b.firstElementChild;}
  function wanted(m){
    var raw=(m.getAttribute("data-channels")||"").toLowerCase().split(/[\\s,]+/),out=[];
    for (var i=0;i<CFG.order.length;i++) if(raw.indexOf(CFG.order[i])>=0) out.push(CFG.order[i]);
    return out.length?out:CFG.order;
  }
  var HEX=/^#[0-9a-fA-F]{6}$/;
  function buildModule(m){
    var html=MODULES[wanted(m).join(",")];
    m.setAttribute("data-ss-built","1");
    if(!html){m.parentNode.removeChild(m);return;}
    var root=el(html.replace("${MARK_TOKEN}",MARK));
    root.setAttribute("data-ss-built","1");
    var s=status();
    root.querySelector(".ssc-avail").textContent=s.text;
    if(!s.open){root.className+=" ssc-away";var c=root.querySelector(".ssc-call");if(c&&!CFG.afterHours)c.className+=" ssc-closed";}
    m.parentNode.replaceChild(root,m);
  }
  function buildButton(m){
    var id=String(m.getAttribute("data-subsub-button")||"").toLowerCase(),html=BUTTONS[id];
    m.setAttribute("data-ss-built","1");
    if(!html){m.parentNode.removeChild(m);return;}
    var root=el(html);
    root.setAttribute("data-ss-built","1");
    var bg=m.getAttribute("data-color"),fg=m.getAttribute("data-text-color");
    if(bg&&HEX.test(bg))root.style.setProperty("--ssb-bg",bg);
    if(fg&&HEX.test(fg))root.style.setProperty("--ssb-fg",fg);
    if(m.getAttribute("data-style")==="outline")root.className+=" ssb-outline";
    if(id==="call"&&!CFG.afterHours&&!status().open)root.className+=" ssc-closed";
    m.parentNode.replaceChild(root,m);
  }
  function scan() {
    style();
    var list=document.querySelectorAll("#subsub-contact:not([data-ss-built]),[data-subsub-contact]:not([data-ss-built])");
    for (var i=0;i<list.length;i++) if(list[i].parentNode) buildModule(list[i]);
    var bl=document.querySelectorAll("[data-subsub-button]:not([data-ss-built])");
    for (var j=0;j<bl.length;j++) if(bl[j].parentNode) buildButton(bl[j]);
  }
  window.__subsubContact = scan;
  scan();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scan);
  if (window.MutationObserver) new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true });
})();
`;
}

const loaderTag = (subdomain, apiBase) => `<script src="${apiBase}/api/public/contact/${subdomain}.js" async></script>`;

// The module, listing the channels it shows. Every channel ticked writes no
// list at all, so a channel switched on later joins it by itself.
export const contactSnippet = (subdomain, apiBase = "https://api.subsub.work", only = null) => {
  const list = channelList(only);
  const all = !list || list.length === CHANNEL_ORDER.length;
  return `<div data-subsub-contact${all ? "" : ` data-channels="${list.join(",")}"`}></div>\n${loaderTag(subdomain, apiBase)}`;
};

// One button. The loader line is the same script as the module's, so a page
// carrying both loads it once however many are pasted.
export const contactButtonSnippet = (subdomain, id, apiBase = "https://api.subsub.work") =>
  `<span data-subsub-button="${CHANNEL_ORDER.includes(id) ? id : "text"}"></span>\n${loaderTag(subdomain, apiBase)}`;
