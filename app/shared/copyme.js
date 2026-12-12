// Which requests send a subcontractor an email, so "also send a copy to my
// email" rides along on them. Read by the browser (lib/api.js) and the tests;
// the server reads the address off the session, never from here.
const COPY_PATHS = [
  /^\/subs\/[^/]+\/agreement$/, /^\/agreements\/[^/]+\/resend$/, /^\/notify\/documents$/,
  /^\/notify\/auto-schedule$/, /^\/invites$/, /^\/invites\/[^/]+\/resend$/, /^\/subs\/[^/]+\/invite$/,
  /^\/connect-requests$/, /^\/passport\/[^/]+\/connect$/, /^\/subs\/[^/]+\/application$/, /^\/jobs\/[^/]+\/assign$/,
  /^\/passport\/[^/]+\/access$/, /^\/crew-events(\/[^/]+(\/cancel)?)?$/,
  /^\/releases\/[^/]+\/waiver$/, /^\/waivers\/[^/]+\/resend$/,
];
export const sendsToSub = (path, method) =>
  !!method && method !== "GET" && method !== "DELETE" && COPY_PATHS.some((re) => re.test(String(path).split("?")[0]));
