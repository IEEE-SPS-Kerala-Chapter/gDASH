// Layout engine for the gIGNITE Hackathon Blueprint book.
//
// It uses the gIGNITE PDF house style from lib/team-report.ts (pdf-lib,
// Urbanist + Sora fonts, partner logos over the orange → magenta → blue
// brand strip, a thin brand rule and footer line at the bottom) and adds what
// a book needs: running headers, page X of Y, a contents page, tables that
// repeat their header row, callouts, checkboxes, radio-code chips, diagrams
// and mixed portrait/landscape pages.

import fs from "node:fs";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

const ROOT = process.cwd();
export const A4 = [595.28, 841.89];
const M = 48; // house-style margin
const HEADER_H = 74; // house-style logo bar + brand strip
const TOP_GAP = 96; // content starts this far below the top edge (house header + running header)
const BOTTOM = 60; // content stops above the footer rule

const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

// House colours (lib/team-report.ts) plus the judging report's status colours.
export const C = {
  ink: hex("#2C1D44"),
  muted: hex("#6A7282"),
  magenta: hex("#C756D9"),
  rule: hex("#E1DCEF"),
  headFill: hex("#F4F1FA"),
  zebra: hex("#FAF8FD"),
  white: rgb(1, 1, 1),
  orange: hex("#F47920"),
  blue: hex("#3182FC"),
  green: hex("#1F8A4C"),
  amber: hex("#B7790B"),
  red: hex("#C53030"),
  doneFill: hex("#EFEFF2"),
  grey: hex("#9AA1AE"),
  night: hex("#F1EEF8"),
};

const CALLOUTS = {
  rule: { label: "Rule", bar: C.blue, fill: hex("#EEF4FF"), text: hex("#1D4ED8") },
  decision: { label: "Decision", bar: C.magenta, fill: hex("#F9EFFB"), text: hex("#9B3AAD") },
  tbc: { label: "To be confirmed", bar: C.amber, fill: hex("#FFF6E5"), text: C.amber },
  safety: { label: "Safety", bar: C.red, fill: hex("#FDEEEE"), text: C.red },
  note: { label: "Note", bar: C.muted, fill: hex("#F4F5F7"), text: C.muted },
};

export const CHIPS = {
  "Code Blue": { fill: hex("#1D4ED8"), text: C.white },
  "Code Red": { fill: hex("#C53030"), text: C.white },
  "Code Black": { fill: hex("#111111"), text: C.white },
  "Code Yellow": { fill: hex("#F2C200"), text: C.ink },
  "Code Green": { fill: hex("#1F8A4C"), text: C.white },
  DONE: { fill: hex("#6A7282"), text: C.white },
};

// ---------------------------------------------------------------------------
// Brand strip (copied from lib/team-report.ts so the look matches exactly).

const BRAND_STOPS = [
  [0xf4, 0x79, 0x20],
  [0xc7, 0x56, 0xd9],
  [0x31, 0x82, 0xfc],
];
export function brandColorAt(t) {
  const scaled = Math.min(Math.max(t, 0), 1) * (BRAND_STOPS.length - 1);
  const i = Math.min(Math.floor(scaled), BRAND_STOPS.length - 2);
  const f = scaled - i;
  const [a, b] = [BRAND_STOPS[i], BRAND_STOPS[i + 1]];
  return rgb(...[0, 1, 2].map((k) => (a[k] + (b[k] - a[k]) * f) / 255));
}
function drawBrandStrip(page, x, y, width, height) {
  const slices = 80;
  const w = width / slices;
  for (let i = 0; i < slices; i++) page.drawRectangle({ x: x + i * w, y, width: w + 0.4, height, color: brandColorAt(i / (slices - 1)) });
}
function drawBrandStripV(page, x, yBottom, width, height) {
  const slices = 80;
  const h = height / slices;
  for (let i = 0; i < slices; i++) page.drawRectangle({ x, y: yBottom + height - (i + 1) * h, width, height: h + 0.4, color: brandColorAt(i / (slices - 1)) });
}
function drawLogo(page, image, x, top, height, align) {
  const width = (image.width / image.height) * height;
  const left = align === "left" ? x : align === "center" ? x - width / 2 : x - width;
  page.drawImage(image, { x: left, y: top - height, width, height });
}

// Rounded rectangle; (x, y) is the bottom-left corner.
function rrect(page, x, y, w, h, r, opts) {
  r = Math.min(r, h / 2, w / 2);
  const p = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(p, { x, y: y + h, ...opts });
}

// ---------------------------------------------------------------------------
// Fonts, with a per-character fallback for glyphs Urbanist lacks (₹).

let F; // { regular, semi, bold, display, fb }
let HAS; // (cp) => boolean, for Urbanist

function segs(text, font) {
  const out = [];
  let cur = "";
  let curFb = false;
  for (const ch of text) {
    const fb = font !== F.fb && !HAS(ch.codePointAt(0));
    if (cur && fb !== curFb) {
      out.push({ t: cur, f: curFb ? F.fb : font });
      cur = "";
    }
    cur += ch;
    curFb = fb;
  }
  if (cur) out.push({ t: cur, f: curFb ? F.fb : font });
  return out;
}
export function tw(text, font, size) {
  return segs(text, font).reduce((s, g) => s + g.f.widthOfTextAtSize(g.t, size), 0);
}
export function dt(page, text, x, y, size, font, color) {
  for (const g of segs(text, font)) {
    page.drawText(g.t, { x, y, size, font: g.f, color });
    x += g.f.widthOfTextAtSize(g.t, size);
  }
  return x;
}

// ---------------------------------------------------------------------------
// Rich text: **bold**, !!amber bold (to be confirmed)!!, [[Code Blue]] chips.

function parseRich(s) {
  const toks = [];
  for (const part of String(s).split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\]|!![^!]+!!)/)) {
    if (!part) continue;
    let st = "n";
    let inner = part;
    if (part.startsWith("**")) (st = "b"), (inner = part.slice(2, -2));
    else if (part.startsWith("!!")) (st = "t"), (inner = part.slice(2, -2));
    else if (part.startsWith("[[")) {
      toks.push({ k: "c", text: part.slice(2, -2) });
      continue;
    }
    for (const piece of inner.split(/(\s+)/)) {
      if (!piece) continue;
      if (/^\s+$/.test(piece)) toks.push({ k: "s" });
      else toks.push({ k: "w", text: piece, st });
    }
  }
  return toks;
}
const styleFont = (st, base) => (st === "n" ? base : F.bold);
const chipW = (text, size) => tw(text, F.bold, size - 1.5) + 8;

export function wrapRich(text, width, size, base) {
  base ??= F.regular;
  const spaceW = base.widthOfTextAtSize(" ", size);
  const lines = [];
  let line = [];
  let x = 0;
  let pendingSpace = false;
  const push = () => {
    lines.push({ items: line, w: x });
    line = [];
    x = 0;
  };
  for (const tok of parseRich(text)) {
    if (tok.k === "s") {
      pendingSpace = true;
      continue;
    }
    let w = tok.k === "c" ? chipW(tok.text, size) : tw(tok.text, styleFont(tok.st, base), size);
    const lead = line.length && pendingSpace ? spaceW : 0;
    if (line.length && x + lead + w > width) push();
    if (tok.k === "w" && w > width) {
      // A single word wider than the column: break it by characters.
      let rest = tok.text;
      const font = styleFont(tok.st, base);
      while (tw(rest, font, size) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && tw(rest.slice(0, cut), font, size) > width) cut--;
        line.push({ x, tok: { ...tok, text: rest.slice(0, cut) } });
        x += tw(rest.slice(0, cut), font, size);
        push();
        rest = rest.slice(cut);
      }
      tok.text = rest;
      w = tw(rest, font, size);
    }
    const lead2 = line.length && pendingSpace ? spaceW : 0;
    line.push({ x: x + lead2, tok });
    x += lead2 + w;
    pendingSpace = false;
  }
  if (line.length || !lines.length) push();
  return lines;
}
export function drawRichLine(page, line, x, y, size, color, base) {
  base ??= F.regular;
  for (const it of line.items) {
    const t = it.tok;
    if (t.k === "c") {
      const chip = CHIPS[t.text] ?? CHIPS.DONE;
      const w = chipW(t.text, size);
      rrect(page, x + it.x, y - 2.6, w, size + 2.4, 3, { color: chip.fill });
      dt(page, t.text, x + it.x + 4, y, size - 1.5, F.bold, chip.text);
    } else {
      const col = t.st === "t" ? C.amber : color;
      dt(page, t.text, x + it.x, y, size, styleFont(t.st, base), col);
    }
  }
}

// ---------------------------------------------------------------------------

export async function loadAssets() {
  const font = (f) => fs.readFileSync(path.join(ROOT, "lib/email/fonts", f));
  const img = (f) => fs.readFileSync(path.join(ROOT, f));
  const fkReg = fontkit.create(font("Urbanist-Regular.ttf"));
  const fbCandidates = ["/System/Library/Fonts/Geneva.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf"];
  let fbPath = null;
  for (const p of fbCandidates) {
    if (fs.existsSync(p) && fontkit.create(fs.readFileSync(p)).hasGlyphForCodePoint(0x20b9)) {
      fbPath = p;
      break;
    }
  }
  if (!fbPath) throw new Error("No fallback font with the ₹ glyph found");
  return {
    has: (cp) => cp < 0x80 || fkReg.hasGlyphForCodePoint(cp),
    fonts: {
      regular: font("Urbanist-Regular.ttf"),
      semi: font("Urbanist-SemiBold.ttf"),
      bold: font("Urbanist-Bold.ttf"),
      display: font("Sora-SemiBold.ttf"),
      fb: fs.readFileSync(fbPath),
    },
    logos: {
      gadgeon: img("public/gadgeon-logo.png"),
      fisat: img("public/fisat-sb-logo.png"),
      ieee: img("public/ieee_sps_kc_logo.png"),
      gignite: img("public/gignite-logo.png"),
    },
  };
}

export class Book {
  static async create(assets, meta) {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    F = {};
    for (const [k, b] of Object.entries(assets.fonts)) F[k] = await doc.embedFont(b, { subset: true });
    HAS = assets.has;
    const logos = {};
    for (const [k, b] of Object.entries(assets.logos)) logos[k] = await doc.embedPng(b);
    doc.setTitle(meta.title);
    doc.setSubject(meta.subject);
    doc.setAuthor("gIGNITE core team");
    doc.setCreator("gIGNITE");
    return new Book(doc, logos, meta);
  }

  constructor(doc, logos, meta) {
    this.doc = doc;
    this.logos = logos;
    this.meta = meta;
    this.F = F;
    this.pages = [];
    this.label = "";
    this.blockStart = null;
  }

  get H() {
    return this.page.getHeight();
  }
  get W() {
    return this.page.getWidth();
  }

  newPage({ landscape = false, margin = M, running = true } = {}) {
    const size = landscape ? [A4[1], A4[0]] : A4;
    const page = this.doc.addPage(size);
    this.page = page;
    this.m = margin;
    this.cw = size[0] - margin * 2;
    const [W, H] = size;
    // House header: partner logos over the brand strip.
    const logoTop = H - 20;
    drawLogo(page, this.logos.gadgeon, M, logoTop, 30, "left");
    drawLogo(page, this.logos.fisat, W / 2, logoTop, 30, "center");
    drawLogo(page, this.logos.ieee, W - M, logoTop, 28, "right");
    drawBrandStrip(page, 0, H - HEADER_H + 14, W, 3.5);
    // Running header.
    if (running && this.label) {
      dt(page, this.label, M, H - HEADER_H - 2, 9, F.semi, C.muted);
      const right = "gIGNITE Hackathon Blueprint";
      dt(page, right, W - M - tw(right, F.regular, 9), H - HEADER_H - 2, 9, F.regular, C.muted);
    }
    // House footer rule (text is added in finish()).
    drawBrandStrip(page, M, 38, W - M * 2, 1.2);
    this.pages.push({ page });
    this.y = H - TOP_GAP;
    this.pageOpts = { landscape, margin, running };
    if (this.blockStart === null) this.blockStart = this.pages.length;
    return page;
  }

  get pageNo() {
    return this.pages.length;
  }
  get avail() {
    return this.y - BOTTOM;
  }
  get fullHeight() {
    return this.H - TOP_GAP - BOTTOM;
  }

  ensure(h) {
    if (this.y - h < BOTTOM) this.newPage(this.pageOpts);
    if (this.blockStart === null) this.blockStart = this.pages.length;
  }

  finish() {
    const total = this.pages.length;
    this.pages.forEach(({ page }, i) => {
      const W = page.getWidth();
      dt(page, this.meta.footer, M, 24, 9, F.regular, C.muted);
      const pn = `Page ${i + 1} of ${total}`;
      dt(page, pn, W - M - tw(pn, F.semi, 9), 24, 9, F.semi, C.ink);
    });
  }

  // ---- text blocks --------------------------------------------------------

  rich(text, { size = 10.5, base = F.regular, color = C.ink, indent = 0, width, lh, gapAfter = 7 } = {}) {
    lh ??= size * 1.42;
    width ??= this.cw - indent;
    for (const line of wrapRich(text, width, size, base)) {
      this.ensure(lh);
      drawRichLine(this.page, line, this.m + indent, this.y - size, size, color, base);
      this.y -= lh;
    }
    this.y -= gapAfter;
  }

  measureRich(text, width, size = 10.5, base, lh) {
    return wrapRich(text, width, size, base).length * (lh ?? size * 1.42);
  }

  list(items, { kind = "bullet", size = 10.5, gapAfter = 8, indent = 0 } = {}) {
    const lh = size * 1.42;
    const ind = kind === "check" ? 20 : kind === "num" ? 20 : 14;
    items.forEach((item, i) => {
      const lines = wrapRich(item, this.cw - ind - indent, size);
      const h = lines.length * lh + 3;
      this.ensure(Math.min(h, this.fullHeight));
      const x0 = this.m + indent;
      const top = this.y;
      if (kind === "bullet") {
        this.page.drawCircle({ x: x0 + 4, y: top - size * 0.62, size: 1.9, color: C.magenta });
      } else if (kind === "num") {
        dt(this.page, `${i + 1}.`, x0, top - size, size, F.bold, C.magenta);
      } else if (kind === "check") {
        this.page.drawRectangle({ x: x0 + 0.5, y: top - size - 0.6, width: 10, height: 10, borderColor: C.ink, borderWidth: 0.9 });
      }
      lines.forEach((line) => {
        this.ensure(lh);
        drawRichLine(this.page, line, x0 + ind, this.y - size, size, C.ink);
        this.y -= lh;
      });
      this.y -= kind === "check" ? 4 : 2.5;
    });
    this.y -= gapAfter;
  }

  measureListFirst(items, kind = "bullet", size = 10.5) {
    const ind = kind === "bullet" ? 14 : 20;
    return wrapRich(items[0] ?? "", this.cw - ind, size).length * size * 1.42 + 4;
  }

  // ---- headings ------------------------------------------------------------

  chapterHead({ eyebrow, title, lead }) {
    this.newPage();
    if (eyebrow) {
      dt(this.page, eyebrow.toUpperCase(), this.m, this.y - 10, 9.5, F.bold, C.magenta);
      this.y -= 20;
    }
    for (const line of wrapRich(title, this.cw, 24, F.display)) {
      drawRichLine(this.page, line, this.m, this.y - 24, 24, C.ink, F.display);
      this.y -= 31;
    }
    drawBrandStrip(this.page, this.m, this.y - 6, 72, 3);
    this.y -= 20;
    if (lead) this.rich(lead, { size: 12, base: F.semi, color: C.muted, gapAfter: 12 });
  }

  h2(text, need = 60) {
    const lines = wrapRich(text, this.cw, 14.5, F.display);
    this.ensure(lines.length * 20 + 14 + need);
    this.y -= 10;
    for (const line of lines) {
      drawRichLine(this.page, line, this.m, this.y - 14.5, 14.5, C.ink, F.display);
      this.y -= 20;
    }
    this.y -= 4;
  }

  h3(text, need = 50) {
    const lines = wrapRich(text, this.cw, 11.5, F.bold);
    this.ensure(lines.length * 16 + 8 + need);
    this.y -= 4;
    for (const line of lines) {
      drawRichLine(this.page, line, this.m, this.y - 11.5, 11.5, C.magenta, F.bold);
      this.y -= 16;
    }
    this.y -= 2;
  }

  // ---- tables --------------------------------------------------------------

  tableLayout(cols, rows, size) {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * this.cw);
    const pad = 5;
    const lh = size * 1.36;
    const cell = (text, i, base) => wrapRich(text ?? "", widths[i] - pad * 2, size, base);
    const head = cols.map((c, i) => cell(c.label, i, F.bold));
    const headH = Math.max(...head.map((l) => l.length)) * lh + pad * 2;
    const body = rows.map((r) => {
      const cells = Array.isArray(r) ? r : r.cells;
      const lines = cells.map((c, i) => cell(c, i));
      return { row: r, lines, h: Math.max(...lines.map((l) => l.length)) * lh + pad * 2 };
    });
    return { widths, pad, lh, head, headH, body };
  }

  measureTableStart(cols, rows, size = 9.5, minRowH = 0) {
    const all = this.tableLayout(cols, rows, size);
    const wholeH = all.headH + all.body.reduce((t, b) => t + Math.max(b.h, minRowH), 0) + 4;
    if (wholeH <= this.fullHeight * 0.5) return wholeH;
    const L = this.tableLayout(cols, rows.slice(0, 1), size);
    return L.headH + Math.max(L.body[0]?.h ?? 0, minRowH) + 4;
  }

  table(cols, rows, { size = 9.5, minRowH = 0, zebra = true, gapAfter = 12 } = {}) {
    const L = this.tableLayout(cols, rows, size);
    const drawCells = (lines, top, h, color, base, fill) => {
      if (fill) this.page.drawRectangle({ x: this.m, y: top - h, width: this.cw, height: h, color: fill });
      let x = this.m;
      lines.forEach((cellLines, i) => {
        cellLines.forEach((line, j) => drawRichLine(this.page, line, x + L.pad, top - L.pad - size - j * L.lh + 1.5, size, color, base));
        x += L.widths[i];
      });
      this.page.drawLine({ start: { x: this.m, y: top - h }, end: { x: this.m + this.cw, y: top - h }, thickness: 0.6, color: C.rule });
    };
    const drawHeader = (cont) => {
      if (cont) {
        dt(this.page, "(continued)", this.m, this.y - 9, 9, F.regular, C.muted);
        this.y -= 14;
      }
      drawCells(L.head, this.y, L.headH, C.ink, F.bold, C.headFill);
      this.page.drawLine({ start: { x: this.m, y: this.y }, end: { x: this.m + this.cw, y: this.y }, thickness: 1.2, color: C.magenta });
      this.y -= L.headH;
    };
    const firstH = Math.max(L.body[0]?.h ?? 0, minRowH);
    const wholeH = L.headH + L.body.reduce((t, b) => t + Math.max(b.h, minRowH), 0) + 4;
    // Short tables stay in one piece; long ones split between rows.
    this.ensure(wholeH <= this.fullHeight * 0.5 ? wholeH : L.headH + firstH + 4);
    drawHeader(false);
    L.body.forEach((b, i) => {
      const h = Math.max(b.h, minRowH);
      if (this.y - h < BOTTOM) {
        this.newPage(this.pageOpts);
        drawHeader(true);
      }
      const done = !Array.isArray(b.row) && b.row.done;
      const fill = done ? C.doneFill : zebra && i % 2 === 1 ? C.zebra : null;
      drawCells(b.lines, this.y, h, done ? C.muted : C.ink, F.regular, fill);
      this.y -= h;
    });
    this.y -= gapAfter;
  }

  // ---- callouts ------------------------------------------------------------

  calloutLayout(kind, body, opts = {}) {
    const st = CALLOUTS[kind];
    const pad = 10;
    const innerW = this.cw - 4 - pad * 2;
    const size = opts.size ?? 10;
    const lh = size * 1.42;
    const parts = (Array.isArray(body) ? body : [body]).map((b) => {
      const bullet = Array.isArray(body);
      return { bullet, lines: wrapRich(b, innerW - (bullet ? 12 : 0), size) };
    });
    let h = pad + 14 + parts.reduce((s, p) => s + p.lines.length * lh + 2, 0) + pad - 2;
    if (opts.fields) h += 30;
    return { st, pad, innerW, size, lh, parts, h };
  }

  callout(kind, body, opts = {}) {
    const L = this.calloutLayout(kind, body, opts);
    this.ensure(L.h + 4);
    const top = this.y;
    this.page.drawRectangle({ x: this.m, y: top - L.h, width: this.cw, height: L.h, color: L.st.fill });
    this.page.drawRectangle({ x: this.m, y: top - L.h, width: 4, height: L.h, color: L.st.bar });
    const label = (opts.label ?? L.st.label).toUpperCase();
    dt(this.page, label, this.m + 4 + L.pad, top - L.pad - 9, 9, F.bold, L.st.text);
    let y = top - L.pad - 14;
    for (const p of L.parts) {
      p.lines.forEach((line, j) => {
        if (p.bullet && j === 0) this.page.drawCircle({ x: this.m + 4 + L.pad + 3.5, y: y - L.size * 0.62, size: 1.8, color: L.st.bar });
        drawRichLine(this.page, line, this.m + 4 + L.pad + (p.bullet ? 12 : 0), y - L.size, L.size, C.ink);
        y -= L.lh;
      });
      y -= 2;
    }
    if (opts.fields) {
      y -= 18;
      let x = this.m + 4 + L.pad;
      const fieldW = [L.innerW * 0.5, L.innerW * 0.27, L.innerW * 0.23];
      opts.fields.forEach((f, i) => {
        const lw = tw(f + ":", F.semi, 9.5);
        dt(this.page, f + ":", x, y, 9.5, F.semi, C.ink);
        this.page.drawLine({ start: { x: x + lw + 4, y: y - 2 }, end: { x: x + fieldW[i] - 10, y: y - 2 }, thickness: 0.7, color: C.ink });
        x += fieldW[i];
      });
    }
    this.y = top - L.h - 10;
  }

  // ---- images --------------------------------------------------------------

  async imagePage({ file, landscape, title, caption }) {
    this.newPage({ landscape, margin: 28 });
    const bytes = fs.readFileSync(path.join(ROOT, file));
    const img = await this.doc.embedPng(bytes);
    dt(this.page, title, this.m, this.y - 13, 13, F.display, C.ink);
    this.y -= 24;
    const maxW = this.cw;
    const maxH = this.y - BOTTOM - 18;
    const s = Math.min(maxW / img.width, maxH / img.height);
    const w = img.width * s;
    const h = img.height * s;
    const x = this.m + (maxW - w) / 2;
    this.page.drawImage(img, { x, y: this.y - h, width: w, height: h });
    this.y -= h + 13;
    const cw = tw(caption, F.semi, 10);
    dt(this.page, caption, this.m + (maxW - cw) / 2, this.y, 10, F.semi, C.muted);
    this.y = BOTTOM; // the map keeps the page to itself
    this.pageOpts = { landscape: false, margin: M, running: true };
  }

  // ---- diagrams ------------------------------------------------------------

  box(x, yTop, w, h, { fill = C.white, border = C.rule, bw = 1, dash, r = 5 } = {}) {
    rrect(this.page, x, yTop - h, w, h, r, { color: fill, borderColor: border, borderWidth: bw, borderDashArray: dash });
  }
  line(x1, y1, x2, y2, { color = C.muted, t = 1, dash } = {}) {
    this.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: t, color, dashArray: dash });
  }
  arrowDown(x, yFrom, yTo, color = C.magenta) {
    this.line(x, yFrom, x, yTo + 5, { color, t: 1.4 });
    this.page.drawSvgPath(`M -4 0 L 4 0 L 0 6 Z`, { x, y: yTo + 6, color });
  }
  centered(text, cx, y, size, font, color) {
    dt(this.page, text, cx - tw(text, font, size) / 2, y, size, font, color);
  }
  centeredWrap(text, cx, y, width, size, font, color, lh = size * 1.3) {
    const lines = wrapRich(text, width, size, font);
    lines.forEach((l, i) => drawRichLine(this.page, l, cx - l.w / 2, y - i * lh, size, color, font));
    return lines.length * lh;
  }

  orgChart({ core, ops, mentor, committees }) {
    const H = 540;
    this.ensure(H);
    const m = this.m;
    const cw = this.cw;
    let y = this.y - 4;
    // Core team
    const coreW = 330;
    const coreX = m + (cw - coreW) / 2;
    const coreH = 60;
    this.box(coreX, y, coreW, coreH, { fill: C.ink, border: C.ink });
    this.centered("gIGNITE core team", coreX + coreW / 2, y - 18, 12, F.display, C.white);
    this.centeredWrap(core, coreX + coreW / 2, y - 34, coreW - 20, 9, F.regular, hex("#D2CDE6"), 12);
    const coreBottom = y - coreH;
    // Level 2
    y = coreBottom - 34;
    const opsW = 290;
    const opsH = 66;
    const menW = 190;
    const menH = 96;
    const opsX = m;
    const menX = m + cw - menW;
    const busY = coreBottom - 17;
    this.line(coreX + coreW / 2, coreBottom, coreX + coreW / 2, busY, { color: C.ink, t: 1.2 });
    this.line(opsX + opsW / 2, busY, coreX + coreW / 2, busY, { color: C.ink, t: 1.2 });
    this.arrowDown(opsX + opsW / 2, busY, y, C.ink);
    this.box(opsX, y, opsW, opsH, { fill: C.headFill, border: C.magenta, bw: 1.4 });
    this.centered("Operations committee", opsX + opsW / 2, y - 17, 11.5, F.display, C.ink);
    this.centeredWrap(ops, opsX + opsW / 2, y - 32, opsW - 16, 9, F.regular, C.ink, 12);
    this.box(menX, y, menW, menH, { fill: hex("#F9EFFB"), border: C.magenta, bw: 1.4 });
    this.centered("Mentor committee", menX + menW / 2, y - 16, 11.5, F.display, C.ink);
    this.centered("(separate entity)", menX + menW / 2, y - 29, 9, F.semi, C.magenta);
    this.centeredWrap(mentor, menX + menW / 2, y - 42, menW - 14, 9, F.regular, C.ink, 11.5);
    const l2Bottom = y - opsH;
    const menBottom = y - menH;
    // Committees container
    const gTop = menBottom - 40;
    const cols = 4;
    const gap = 8;
    const pad = 10;
    const bw = (cw - pad * 2 - gap * (cols - 1)) / cols;
    const bh = 76;
    const rows = Math.ceil(committees.length / cols);
    const contH = 30 + rows * bh + (rows - 1) * gap + pad;
    this.arrowDown(opsX + opsW / 2, l2Bottom, gTop, C.ink);
    this.box(m, gTop, cw, contH, { fill: C.zebra, border: C.rule, bw: 1, r: 8 });
    dt(this.page, `${committees.length} committees come under the Operations committee`, m + pad, gTop - 18, 10, F.bold, C.ink);
    committees.forEach((name, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const bx = m + pad + c * (bw + gap);
      const by = gTop - 28 - r * (bh + gap);
      const isIdeation = /Ideation/.test(name);
      this.box(bx, by, bw, bh, { fill: C.white, border: isIdeation ? C.magenta : C.rule, bw: isIdeation ? 1.3 : 1 });
      this.centeredWrap(`**${name}**`, bx + bw / 2, by - 13, bw - 8, 9.5, F.bold, C.ink, 11);
      const nameLines = wrapRich(name, bw - 8, 9.5, F.bold).length;
      this.centeredWrap("Gadgeon professional + IEEE SPS KC professional + student lead", bx + bw / 2, by - 15 - nameLines * 11, bw - 10, 9, F.regular, C.muted, 11);
      if (isIdeation) {
        const cx = bx + bw / 2;
        this.line(cx, by, cx, menBottom, { color: C.magenta, t: 1.3, dash: [4, 3] });
        const label = "assists";
        const lx = cx + 4;
        dt(this.page, label, lx, (by + menBottom) / 2 - 3, 9, F.bold, C.magenta);
      }
    });
    this.y = gTop - contH - 12;
  }

  flow(steps, { note } = {}) {
    const size = 10;
    const lh = 14;
    const w = this.cw - 40;
    const items = steps.map((s) => ({ s, lines: wrapRich(s, w - 22, size) }));
    const heights = items.map((it) => it.lines.length * lh + 14);
    const total = heights.reduce((a, b) => a + b, 0) + 18 * (steps.length - 1) + (note ? 30 : 0);
    this.ensure(Math.min(total, this.fullHeight));
    let prev = null; // { page, y } of the previous circle's bottom
    items.forEach((it, i) => {
      const h = heights[i];
      this.ensure(h);
      const x = this.m + 40;
      const top = this.y;
      this.box(x, top, w, h, { fill: i % 2 ? C.zebra : C.headFill, border: C.rule });
      const col = brandColorAt(i / (steps.length - 1));
      const cy = top - h / 2;
      if (prev && prev.page === this.page) this.arrowDown(this.m + 16, prev.y - 2, cy + 15, col);
      this.page.drawCircle({ x: this.m + 16, y: cy, size: 13, color: col });
      this.centered(String(i + 1), this.m + 16, cy - 4.5, 13, F.display, C.white);
      it.lines.forEach((line, j) => drawRichLine(this.page, line, x + 11, top - 9 - size - j * lh + 1, size, C.ink));
      prev = { page: this.page, y: cy - 13 };
      this.y -= h + (i < steps.length - 1 ? 18 : 0);
    });
    if (note) {
      this.y -= 8;
      this.rich(note, { size: 9.5, base: F.semi, color: C.muted });
    }
    this.y -= 6;
  }

  statTiles(tiles) {
    const cols = 4;
    const gap = 10;
    const w = (this.cw - gap * (cols - 1)) / cols;
    const h = 74;
    const rows = Math.ceil(tiles.length / cols);
    this.ensure(rows * (h + gap));
    tiles.forEach(([value, label], i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const x = this.m + c * (w + gap);
      const top = this.y - r * (h + gap);
      this.box(x, top, w, h, { fill: C.headFill, border: C.rule });
      drawBrandStrip(this.page, x + 10, top - 8, w - 20, 2);
      dt(this.page, value, x + 10, top - 34, 20, F.display, C.ink);
      wrapRich(label, w - 20, 9, F.semi).forEach((l, j) => drawRichLine(this.page, l, x + 10, top - 50 - j * 11, 9, C.muted, F.semi));
    });
    this.y -= rows * (h + gap) + 4;
  }

  timeline24(events) {
    // Vertical clock from 12:00 PM Day 1 (t = 0) to 12:00 PM Day 2 (t = 24).
    const legendH = 26;
    const top = this.y - 8;
    const bottom = BOTTOM + legendH + 10;
    const ph = (top - bottom) / 24;
    const Y = (t) => top - t * ph;
    const m = this.m;
    const trackX = m + 58;
    const barX = trackX + 10;
    const labelX = m + 112;
    // Night operations band
    // Hour ticks
    const hourLabel = (t) => {
      const h = (12 + t) % 24;
      if (h === 0) return "12 AM";
      if (h === 12) return t === 0 ? "12 PM D1" : "12 PM D2";
      return h < 12 ? `${h} AM` : `${h - 12} PM`;
    };
    for (let t = 0; t <= 24; t++) {
      this.line(trackX - 6, Y(t), trackX, Y(t), { color: C.grey, t: 0.6 });
      const lab = hourLabel(t);
      dt(this.page, lab, trackX - 10 - tw(lab, F.semi, 9), Y(t) - 3, 9, F.semi, t === 12 ? C.ink : C.muted);
    }
    drawBrandStripV(this.page, trackX, Y(24), 4, Y(0) - Y(24));
    const CAT = { food: C.orange, mentor: C.magenta, ops: C.blue, quiet: C.grey };
    // Labels with collision avoidance.
    let lastY = Infinity;
    const sorted = [...events].sort((a, b) => a.t - b.t);
    for (const ev of sorted) {
      const col = CAT[ev.cat];
      const y0 = Y(ev.t);
      if (ev.end != null) {
        this.page.drawRectangle({ x: barX, y: Y(ev.end), width: 9, height: y0 - Y(ev.end), color: col, opacity: 0.85 });
      } else {
        this.page.drawCircle({ x: trackX + 2, y: y0, size: 4.2, color: col, borderColor: C.white, borderWidth: 1 });
      }
      let ly = Math.min(y0 - 3.5, lastY - 12.5);
      lastY = ly;
      const anchorX = ev.end != null ? barX + 9 : trackX + 6;
      this.line(anchorX, y0, labelX - 4, ly + 3.5, { color: col, t: 0.6 });
      let x = dt(this.page, ev.time, labelX, ly, 9.5, F.bold, C.ink);
      x += 6;
      dt(this.page, ev.text, x, ly, 9.5, F.regular, C.ink);
    }
    // Legend
    let lx = m;
    const ly = BOTTOM + 8;
    for (const [k, label] of [
      ["food", "Food"],
      ["mentor", "Mentoring and evaluation"],
      ["ops", "Operations and milestones"],
      ["quiet", "Quiet hours"],
    ]) {
      this.page.drawRectangle({ x: lx, y: ly, width: 10, height: 10, color: CAT[k] });
      lx = dt(this.page, label, lx + 14, ly + 1.5, 9, F.semi, C.ink) + 18;
    }
    this.y = BOTTOM;
  }

  radioRef(codes, rule) {
    const rowH = 24;
    const h = 30 + codes.length * rowH + 36;
    this.ensure(h);
    const top = this.y;
    this.box(this.m, top, this.cw, h, { fill: C.white, border: C.ink, bw: 1.2 });
    this.page.drawRectangle({ x: this.m, y: top - 26, width: this.cw, height: 26, color: C.ink });
    dt(this.page, "RADIO CODES · QUICK REFERENCE", this.m + 12, top - 17, 10, F.bold, C.white);
    codes.forEach(([code, meaning], i) => {
      const y = top - 26 - (i + 1) * rowH + 8;
      const line = wrapRich(`[[${code}]]`, 200, 11)[0];
      drawRichLine(this.page, line, this.m + 12, y, 11, C.ink);
      dt(this.page, meaning, this.m + 120, y, 10.5, F.regular, C.ink);
      if (i < codes.length - 1) this.line(this.m + 10, y - 8, this.m + this.cw - 10, y - 8, { color: C.rule, t: 0.6 });
    });
    const ry = top - 26 - codes.length * rowH - 14;
    wrapRich(rule, this.cw - 24, 9.5, F.semi).forEach((l, j) => drawRichLine(this.page, l, this.m + 12, ry - j * 13, 9.5, C.red, F.semi));
    this.y = top - h - 12;
  }

  pocketCards({ rules, codes, extras }) {
    // A6 landscape (148 × 105 mm), two per A4 page, fronts then backs.
    const w = 419.5;
    const h = 297.6;
    const drawCard = (yTop, front) => {
      const x = (this.W - w) / 2;
      this.page.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: C.muted, borderWidth: 0.8, borderDashArray: [5, 4] });
      drawBrandStrip(this.page, x + 1, yTop - 6, w - 2, 4);
      const ix = x + 16;
      const iw = w - 32;
      let y = yTop - 26;
      if (front) {
        dt(this.page, "gIGNITE volunteer pocket card", ix, y, 13, F.display, C.ink);
        const s = "Front · the 10 rules";
        dt(this.page, s, x + w - 16 - tw(s, F.semi, 8.5), y + 2, 8.5, F.semi, C.muted);
        y -= 18;
        rules.forEach((r, i) => {
          const lines = wrapRich(r, iw - 18, 10.5);
          dt(this.page, `${i + 1}.`, ix, y - 10.5, 10.5, F.bold, C.magenta);
          lines.forEach((l) => {
            drawRichLine(this.page, l, ix + 18, y - 10.5, 10.5, C.ink);
            y -= 13.6;
          });
          y -= 2.6;
        });
      } else {
        dt(this.page, "Radio codes", ix, y, 13, F.display, C.ink);
        const s = "Back";
        dt(this.page, s, x + w - 16 - tw(s, F.semi, 8.5), y + 2, 8.5, F.semi, C.muted);
        y -= 12;
        codes.forEach(([code, meaning]) => {
          const line = wrapRich(`[[${code}]]`, 200, 11)[0];
          drawRichLine(this.page, line, ix, y - 14, 12, C.ink);
          dt(this.page, meaning, ix + 104, y - 14, 11, F.regular, C.ink);
          y -= 26;
        });
        y -= 2;
        extras.forEach((e) => {
          wrapRich(e, iw, 10).forEach((l) => {
            drawRichLine(this.page, l, ix, y - 10, 10, C.ink);
            y -= 14;
          });
          y -= 6;
        });
      }
    };
    for (const front of [true, false]) {
      this.newPage();
      const note = front
        ? "Cut along the dashed lines. Print this page and the next double-sided (flip on the long edge) so the radio codes land on the back of each card. A6 size."
        : "Back of the cards: radio codes. Lines up with the front when printed double-sided (flip on the long edge).";
      wrapRich(note, this.cw, 9, F.semi).forEach((l) => {
        drawRichLine(this.page, l, this.m, this.y - 9, 9, C.muted, F.semi);
        this.y -= 12.5;
      });
      this.y -= 8;
      const top1 = this.y;
      drawCard(top1, front);
      drawCard(top1 - h - 22, front);
      this.y = top1 - 2 * h - 30;
    }
  }

  toc(entries, pageOf) {
    for (const e of entries) {
      const lvl0 = e.level === 0;
      const size = lvl0 ? 11 : 9.5;
      const lh = lvl0 ? 20 : 14.5;
      this.ensure(lh + (lvl0 ? 16 : 0));
      if (lvl0) this.y -= 5;
      const font = lvl0 ? F.bold : F.regular;
      const indent = lvl0 ? 0 : 26;
      const x = this.m + indent;
      const num = e.num ? `${e.num}` : "";
      if (num) dt(this.page, num, x, this.y - size, size, font, lvl0 ? C.magenta : C.muted);
      const tx = x + (num ? (lvl0 ? 26 : 28) : 0);
      const pn = String(pageOf(e) ?? "00");
      const pnW = tw(pn, F.semi, size);
      const maxTitle = this.m + this.cw - pnW - 24 - tx;
      let title = e.title;
      while (tw(title, font, size) > maxTitle) title = title.slice(0, -2) + "…";
      const end = dt(this.page, title, tx, this.y - size, size, font, C.ink);
      // dotted leader
      const dot = tw(".", F.regular, size);
      let dx = end + 6;
      const stop = this.m + this.cw - pnW - 6;
      let dots = "";
      while (dx + dot * (dots.length + 1) < stop) dots += ".";
      dt(this.page, dots, dx, this.y - size, size, F.regular, C.grey);
      dt(this.page, pn, this.m + this.cw - pnW, this.y - size, size, F.semi, C.ink);
      this.y -= lh;
    }
  }

  cover({ title, subtitle, lines, version, date, rows: extraRows = [] }) {
    this.newPage({ running: false });
    const m = this.m;
    this.y -= 40;
    const logo = this.logos.gignite;
    const lh = 62;
    const lw = (logo.width / logo.height) * lh;
    this.page.drawImage(logo, { x: m, y: this.y - lh, width: lw, height: lh });
    this.y -= lh + 50;
    for (const l of wrapRich(title, this.cw, 36, F.display)) {
      drawRichLine(this.page, l, m, this.y - 36, 36, C.ink, F.display);
      this.y -= 46;
    }
    drawBrandStrip(this.page, m, this.y - 4, 120, 4);
    this.y -= 26;
    this.rich(subtitle, { size: 16, base: F.semi, color: C.ink, gapAfter: 26 });
    for (const l of lines) this.rich(l, { size: 12, color: C.ink, gapAfter: 10 });
    this.y = 250;
    this.page.drawRectangle({ x: m, y: 128, width: this.cw, height: 122, color: C.headFill });
    this.page.drawRectangle({ x: m, y: 128, width: 4, height: 122, color: C.magenta });
    const rows = [
      ["Version", version],
      ["Date of build", date],
      ...extraRows,
    ];
    let y = 226;
    for (const [k, v] of rows) {
      dt(this.page, k, m + 18, y, 10.5, F.semi, C.muted);
      dt(this.page, v, m + 120, y, 10.5, F.bold, C.ink);
      y -= 20;
    }
  }
}
