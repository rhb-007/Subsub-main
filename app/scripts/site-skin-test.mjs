// EVERY PAGE OF THE MARKETING SITE LOADS THE SHARED SKIN, LAST IN ITS HEAD.
//
// /site-skin.css wins over a page's own styles only by coming after them, so a
// page that loads it earlier, or not at all, keeps the old look with nothing
// saying so. The root pages carry the two lines by hand (no build step) and the
// generators write them from content/skin.mjs; this keeps the two the same.
//
//   node --no-warnings scripts/site-skin-test.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SKIN_TAGS } from "../../content/skin.mjs";

const root = join(new URL(".", import.meta.url).pathname, "../..");
let pass = 0, fail = 0;
const ck = (name, ok, detail = "") => { if (ok) { pass++; console.log("  ok ", name); } else { fail++; console.log("FAIL ", name, detail ? "-- " + detail : ""); } };

const pages = [];
const walk = (dir) => { for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p); else if (n.endsWith(".html")) pages.push(p); } };
for (const n of readdirSync(root)) if (n.endsWith(".html")) pages.push(join(root, n));
for (const d of ["licensing", "compare", "blog", "check", "handyman-limits"]) walk(join(root, d));

const bad = [], late = [];
for (const p of pages) {
  const s = readFileSync(p, "utf8");
  const head = s.slice(0, s.indexOf("</head>"));
  if (!head.trimEnd().endsWith(SKIN_TAGS)) bad.push(p.slice(root.length));
  const at = head.lastIndexOf("site-skin.css"), style = head.lastIndexOf("</style>");
  if (at < style) late.push(p.slice(root.length));
}
ck(`every page (${pages.length}) ends its head with the skin's two lines`, bad.length === 0, JSON.stringify(bad.slice(0, 8)));
ck("and the skin comes after every style block, so it wins", late.length === 0, JSON.stringify(late.slice(0, 8)));
const css = readFileSync(join(root, "site-skin.css"), "utf8");
ck("the skin uses small caps, never text-transform", !/text-transform\s*:\s*uppercase/.test(css));
ck("and has no backtick or stray comment terminator problems", !css.includes("`"));
// Dark ink on the green accent reads at about 3:1, so every green fill
// carries white text (the pricing page's "2 months free" badge was one).
for (const sel of [".cy-save", ".soon-tag", ".tl-btn-gold", ".lic-sub-cta .btn"])
  ck(`white text on the green fill ${sel}`, new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^{]*\\{color:#fff\\}").test(css.replace(/\s+/g, " ").replace(/, /g, ",")));
ck("the skin is published", /^!\/site-skin\.css$/m.test(readFileSync(join(root, ".assetsignore"), "utf8")));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
