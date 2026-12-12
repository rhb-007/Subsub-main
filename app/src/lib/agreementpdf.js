// A fully executed agreement as a PDF somebody can file, email or print.
//
// Drawn from the same rendered document the screen shows and the hash was
// taken of, plus the signature block with each signer's typed name, title and
// the exact minute in its stamped time zone. pdf-lib is imported only when a
// PDF is asked for, so it never weighs on the main bundle.
//
// The standard PDF fonts cover Windows-1252 only, so any character outside it
// is replaced rather than letting one stray symbol fail the whole file.

import { signedStamp } from "../../shared/signstamp.js";

const PAGE_W = 612, PAGE_H = 792, M = 56;
const W = PAGE_W - M * 2;

function safe(font, text) {
  const s = String(text ?? "").replace(/ /g, " ").replace(/[‐‑]/g, "-");
  let out = "";
  for (const ch of s) {
    try { font.encodeText(ch); out += ch; } catch { out += "?"; }
  }
  return out;
}

function wrap(font, size, text, width) {
  const lines = [];
  for (const para of String(text).split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
      if (line) lines.push(line);
      // A single word wider than the column (a long URL) is broken by force.
      let rest = w;
      while (font.widthOfTextAtSize(rest, size) > width) {
        let i = rest.length;
        while (i > 1 && font.widthOfTextAtSize(rest.slice(0, i), size) > width) i--;
        lines.push(rest.slice(0, i)); rest = rest.slice(i);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

export async function agreementPdf({ document: doc, agreement, locale }) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(doc.title || "Subcontractor agreement");
  pdf.setProducer("SubSub");
  pdf.setCreator("SubSub");
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const sig = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const ink = rgb(0.06, 0.09, 0.13), soft = rgb(0.32, 0.38, 0.44), line = rgb(0.75, 0.79, 0.83);

  let page, y;
  const newPage = () => { page = pdf.addPage([PAGE_W, PAGE_H]); y = PAGE_H - M; };
  const need = (h) => { if (y - h < M + 24) newPage(); };
  const text = (str, { font = reg, size = 10.5, color = ink, gap = 4, indent = 0 } = {}) => {
    const lh = size * 1.38;
    for (const l of wrap(font, size, safe(font, str), W - indent)) {
      need(lh);
      page.drawText(l, { x: M + indent, y: y - size, size, font, color });
      y -= lh;
    }
    y -= gap;
  };

  newPage();
  text(doc.title || "Subcontractor agreement", { font: bold, size: 16, gap: 10 });
  for (const sec of doc.sections || []) {
    need(40);
    text(sec.heading, { font: bold, size: 11.5, gap: 4 });
    for (const p of sec.paragraphs || []) text(p, { gap: 6 });
    y -= 4;
  }

  // THE SIGNATURE BLOCK. Each party: the signature as typed, a line, then the
  // name, the title, the exact minute with its time zone, and the address it
  // was signed from.
  const T = doc.partyTerms || { hiring: "Contractor", hired: "Subcontractor" };
  const p = agreement?.parties || {};
  const sg = agreement?.signers || {};
  const blocks = [
    { role: T.hiring, company: p.hiring?.name, by: agreement?.countersignedByName, at: agreement?.countersignedAt, ip: agreement?.countersignedIp, s: sg.hiring },
    { role: T.hired, company: p.sub?.name, by: agreement?.signedByName, at: agreement?.signedAt, ip: agreement?.signedIp, s: sg.sub },
  ];
  need(60);
  y -= 6;
  page.drawLine({ start: { x: M, y }, end: { x: M + W, y }, thickness: 0.6, color: line });
  y -= 16;
  text("Signatures", { font: bold, size: 12, gap: 8 });
  for (const b of blocks) {
    need(150);
    text(String(b.role || "").toUpperCase(), { font: bold, size: 8.5, color: soft, gap: 1 });
    text(b.company || "", { font: bold, size: 11, gap: 10 });
    const sigText = safe(sig, b.by || "");
    page.drawText(sigText, { x: M, y: y - 20, size: 20, font: sig, color: ink });
    y -= 26;
    page.drawLine({ start: { x: M, y }, end: { x: M + W * 0.62, y }, thickness: 0.8, color: ink });
    y -= 14;
    const rows = [
      ["Name", b.by || ""],
      ["Title", b.s?.title || ""],
      ["Signed", b.at ? signedStamp(b.at, b.s?.timeZone || agreement?.accountTimeZone, locale) : ""],
      ...(b.at && b.ip ? [["IP address", b.ip]] : []),
    ];
    for (const [k, v] of rows) {
      need(16);
      page.drawText(k, { x: M, y: y - 9.5, size: 9.5, font: bold, color: soft });
      page.drawText(safe(reg, v), { x: M + 66, y: y - 9.5, size: 10, font: reg, color: ink });
      y -= 16;
    }
    y -= 14;
  }

  // Footer on every page: page number and the fingerprint of what was signed,
  // so a printed copy can be checked against the record.
  const pages = pdf.getPages();
  const fp = agreement?.docSha256 ? `Document fingerprint (SHA-256): ${agreement.docSha256}` : "";
  pages.forEach((pg, i) => {
    pg.drawText(`Page ${i + 1} of ${pages.length}`, { x: PAGE_W - M - 70, y: 28, size: 8, font: reg, color: soft });
    if (fp) pg.drawText(safe(reg, fp), { x: M, y: 28, size: 6.5, font: reg, color: soft });
  });
  return pdf.save();
}
