// 117. TALKING TO MICROSOFT (OUTLOOK MAIL AND OUTLOOK CALENDAR) over plain
// fetch, the trade gcal.js makes with Google: one named helper per provider
// and no SDK. The OAuth addresses are the Microsoft identity platform's v2.0
// endpoints on the "common" tenant, so a work account and a personal
// outlook.com account can both connect. Field names come from Microsoft's
// published Graph types (@microsoft/microsoft-graph-types): Message, ItemBody,
// Recipient, Event, DateTimeTimeZone, Location, FreeBusyStatus.
//
// MS_OAUTH_API_BASE and MS_GRAPH_API_BASE exist so the suite can stub at fetch and
// read the requests actually made; neither is set in production.
//
// Not verified here: a live Microsoft sign-in or Graph call. That needs an
// app registered in Azure (MS_CLIENT_ID and MS_CLIENT_SECRET), and the first
// real connection is the test, as with every provider call in this Worker.

const oauthBase = (env) => String(env?.MS_OAUTH_API_BASE || "https://login.microsoftonline.com/common/oauth2/v2.0").replace(/\/+$/, "");
const graphBase = (env) => String(env?.MS_GRAPH_API_BASE || "https://graph.microsoft.com/v1.0").replace(/\/+$/, "");

export const msConfigured = (env) =>
  !!String(env?.MS_CLIENT_ID || "").trim() && !!String(env?.MS_CLIENT_SECRET || "").trim();

// offline_access is what makes Microsoft hand back a refresh token at all.
export const MS_SCOPES = ["openid", "email", "offline_access", "User.Read", "Mail.Send", "Calendars.ReadWrite"];

export function msAuthUrl(env, { redirectUri, state, loginHint }) {
  const u = new URL(`${oauthBase(env)}/authorize`);
  u.searchParams.set("client_id", String(env.MS_CLIENT_ID).trim());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", MS_SCOPES.join(" "));
  u.searchParams.set("state", state);
  u.searchParams.set("prompt", "select_account");
  if (loginHint) u.searchParams.set("login_hint", loginHint);
  return u.toString();
}

async function tokenCall(env, form) {
  let res;
  try {
    res = await fetch(`${oauthBase(env)}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: String(env.MS_CLIENT_ID).trim(),
        client_secret: String(env.MS_CLIENT_SECRET).trim(),
        scope: MS_SCOPES.join(" "),
        ...form,
      }).toString(),
      signal: AbortSignal.timeout(15000),
    });
  } catch { return { ok: false, status: 0, data: null }; }
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}
export const msExchangeCode = (env, { code, redirectUri }) =>
  tokenCall(env, { code, redirect_uri: redirectUri, grant_type: "authorization_code" });
export const msRefresh = (env, refreshToken) =>
  tokenCall(env, { refresh_token: refreshToken, grant_type: "refresh_token" });
// invalid_grant is a token the person revoked or that aged out: only
// connecting again fixes it.
export const msRefreshDead = (r) => r.status === 400 && r.data?.error === "invalid_grant";

// Whether every scope that matters came back. Microsoft lists them by their
// short names in `scope`; the identity ones are not checked.
export function msScopesGranted(scopeText) {
  const got = new Set(String(scopeText || "").split(/\s+/).map((s) => s.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase()));
  return ["mail.send", "calendars.readwrite"].every((s) => got.has(s));
}

export async function graph(env, accessToken, method, path, body = null) {
  let res;
  try {
    res = await fetch(`${graphBase(env)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
  } catch { return { ok: false, status: 0, data: null }; }
  const data = res.status === 202 || res.status === 204 ? null : await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

// Who signed in: their address, for the panel to say which account it is.
export const msMe = (env, at) => graph(env, at, "GET", "/me?$select=mail,userPrincipalName,displayName");

// SEND FROM THEIR OUTLOOK. Graph's sendMail takes the message as JSON and
// keeps a copy in their Sent Items. Custom headers must start with "x-" there,
// so List-Unsubscribe cannot ride along; the unsubscribe link is still in the
// body of every lead email, which is what CAN-SPAM asks for.
export function msMessage({ to, subject, text, html = null, replyTo = null }) {
  const msg = {
    subject: String(subject || ""),
    body: html ? { contentType: "HTML", content: html } : { contentType: "Text", content: String(text || "") },
    toRecipients: [{ emailAddress: { address: to } }],
  };
  if (replyTo) msg.replyTo = [{ emailAddress: { address: replyTo } }];
  return msg;
}
export const msSendMail = (env, at, message) =>
  graph(env, at, "POST", "/me/sendMail", { message, saveToSentItems: true });

// OUTLOOK CALENDAR. A calendar of SubSub's own per kind, the way the Google
// one is, so nothing the person made is ever touched.
export const msCreateCalendar = (env, at, name) => graph(env, at, "POST", "/me/calendars", { name });
export const msDeleteCalendar = (env, at, id) => graph(env, at, "DELETE", `/me/calendars/${encodeURIComponent(id)}`);
export const msInsertEvent = (env, at, calId, ev) => graph(env, at, "POST", `/me/calendars/${encodeURIComponent(calId)}/events`, ev);
export const msPatchEvent = (env, at, eventId, ev) => graph(env, at, "PATCH", `/me/events/${encodeURIComponent(eventId)}`, ev);
export const msDeleteEvent = (env, at, eventId) => graph(env, at, "DELETE", `/me/events/${encodeURIComponent(eventId)}`);

// A Google-shaped event (what eventFor / salesEventFor build) as a Graph
// Event. Times go as UTC, worked out by the caller, so no zone name has to be
// one Microsoft recognizes.
export function msEventFrom(ev, toUtc) {
  const out = {
    subject: ev.summary || "SubSub",
    body: { contentType: "Text", content: ev.description || "" },
    showAs: ev.transparency === "transparent" ? "free" : "busy",
  };
  if (ev.location) out.location = { displayName: ev.location };
  if (ev.start?.date) {
    out.isAllDay = true;
    out.start = { dateTime: `${ev.start.date}T00:00:00`, timeZone: "UTC" };
    out.end = { dateTime: `${ev.end.date}T00:00:00`, timeZone: "UTC" };
  } else {
    out.isAllDay = false;
    out.start = { dateTime: toUtc(ev.start), timeZone: "UTC" };
    out.end = { dateTime: toUtc(ev.end), timeZone: "UTC" };
  }
  return out;
}
