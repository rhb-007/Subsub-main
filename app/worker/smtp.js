// 117. SENDING THROUGH SOMEBODY'S OWN MAILBOX BY SMTP, over Cloudflare's TCP
// sockets. Port 465 is TLS from the first byte; 587 (or any other) starts in
// the clear and is upgraded with STARTTLS before anything is said, and a
// server that will not upgrade is refused rather than sent a password in the
// clear. Port 25 is never used: Cloudflare blocks it, and it is for servers
// talking to servers, not a person sending mail.
//
// `setSmtpConnect` exists so the suite can stand in for the socket; nothing
// calls it in production. The socket module is imported only when it is used,
// because it exists in a Worker and not in Node.

const enc = new TextEncoder();
const dec = new TextDecoder();

let testConnect = null;
export const setSmtpConnect = (fn) => { testConnect = fn; };
async function openSocket(env, host, port) {
  if (testConnect) return testConnect(host, port);
  const { connect } = await import(/* @vite-ignore */ "cloudflare:sockets");
  return connect({ hostname: host, port }, { secureTransport: port === 465 ? "on" : "starttls", allowHalfOpen: false });
}

// A line reader over a socket that may be swapped for its TLS self.
function session(sock) {
  let s = sock, reader = s.readable.getReader(), writer = s.writable.getWriter(), buf = "";
  const readReply = async (ms = 20000) => {
    const lines = [];
    const deadline = Date.now() + ms;
    for (;;) {
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        lines.push(line);
        if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) return { code: Number(line.slice(0, 3)), lines };
      }
      if (Date.now() > deadline) throw new Error("smtp_timeout");
      const { value, done } = await Promise.race([reader.read(),
        new Promise((_, rej) => setTimeout(() => rej(new Error("smtp_timeout")), Math.max(1, deadline - Date.now())))]);
      if (done) throw new Error("smtp_closed");
      buf += dec.decode(value, { stream: true });
    }
  };
  const send = async (line) => { await writer.write(enc.encode(`${line}\r\n`)); };
  const raw = async (data) => { await writer.write(enc.encode(data)); };
  const upgrade = async () => {
    reader.releaseLock(); writer.releaseLock();
    s = s.startTls();
    reader = s.readable.getReader(); writer = s.writable.getWriter(); buf = "";
  };
  const close = async () => { try { await s.close(); } catch { /* already gone */ } };
  return { readReply, send, raw, upgrade, close };
}

const expect = async (io, ok, what) => {
  const r = await io.readReply();
  if (!ok.includes(r.code)) {
    const e = new Error(`smtp_${what}`);
    e.code = r.code; e.text = r.lines.join(" ").slice(0, 200);
    throw e;
  }
  return r;
};
const b64 = (s) => { let bin = ""; for (const b of enc.encode(s)) bin += String.fromCharCode(b); return btoa(bin); };

// Dot-stuffing: a line that starts with a dot gets a second one, and the
// message ends with a line holding only a dot.
const stuffed = (mime) => mime.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..") + (mime.endsWith("\r\n") ? "" : "\r\n") + ".\r\n";

// Log in and, if `mime` is given, send it. {ok} or {ok:false, error, detail}.
// With no message it is the test run when somebody saves their details.
export async function smtpSend(env, { host, port, user, pass, from, to = null, mime = null, helo = "subsub.work" }) {
  let io;
  try {
    io = session(await openSocket(env, host, Number(port)));
    await expect(io, [220], "greeting");
    await io.send(`EHLO ${helo}`);
    let ehlo = await expect(io, [250], "ehlo");
    if (Number(port) !== 465) {
      if (!ehlo.lines.some((l) => /STARTTLS/i.test(l))) return { ok: false, error: "no_starttls" };
      await io.send("STARTTLS");
      await expect(io, [220], "starttls");
      await io.upgrade();
      await io.send(`EHLO ${helo}`);
      ehlo = await expect(io, [250], "ehlo");
    }
    const plain = ehlo.lines.some((l) => /AUTH[ =].*PLAIN/i.test(l));
    if (plain) {
      await io.send(`AUTH PLAIN ${b64(`\u0000${user}\u0000${pass}`)}`);
      await expect(io, [235], "auth");
    } else {
      await io.send("AUTH LOGIN");
      await expect(io, [334], "auth");
      await io.send(b64(user)); await expect(io, [334], "auth");
      await io.send(b64(pass)); await expect(io, [235], "auth");
    }
    if (mime) {
      await io.send(`MAIL FROM:<${from}>`); await expect(io, [250], "from");
      await io.send(`RCPT TO:<${to}>`); await expect(io, [250, 251], "rcpt");
      await io.send("DATA"); await expect(io, [354], "data");
      await io.raw(stuffed(mime)); await expect(io, [250], "sent");
    }
    await io.send("QUIT");
    return { ok: true };
  } catch (e) {
    const m = String(e?.message || "");
    const error = m === "smtp_auth" ? "login_refused" : m === "smtp_timeout" ? "timeout"
      : m.startsWith("smtp_") ? m.slice(5) === "rcpt" ? "recipient_refused" : "refused" : "unreachable";
    return { ok: false, error, detail: e?.text || m.slice(0, 120) };
  } finally {
    if (io) await io.close();
  }
}

// The ports a person may use. 465 and 587 are the two every provider
// documents; 2525 is a common fallback where 587 is blocked.
export const SMTP_PORTS = [465, 587, 2525];
