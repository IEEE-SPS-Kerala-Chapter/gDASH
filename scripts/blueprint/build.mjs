// Builds dist/gIGNITE-Hackathon-Blueprint.pdf and dist/coverage.md.
// Run from the repo root:  node scripts/blueprint/build.mjs
//
// Two passes: the first lays out the whole book to learn which page every
// heading lands on; the second draws the contents page with those numbers.

import fs from "node:fs";
import path from "node:path";
import { Book, loadAssets, wrapRich } from "./engine.mjs";
import { CONTENT, SOURCE_ITEMS, BUILD_DATE } from "./content.mjs";

const OUT_DIR = path.join(process.cwd(), "dist");
const PDF_PATH = path.join(OUT_DIR, "gIGNITE-Hackathon-Blueprint.pdf");
const COVERAGE_PATH = path.join(OUT_DIR, "coverage.md");

// ---- number chapters' sections and collect contents entries -------------
let chapterNum = null;
let section = 0;
const tocEntries = [];
CONTENT.forEach((b, i) => {
  if (b.t === "front") {
    chapterNum = null;
    if (b.toc !== false) tocEntries.push({ level: 0, title: b.title, key: i });
  } else if (b.t === "chapter") {
    chapterNum = b.num;
    section = 0;
    b.label = b.appendix ? `Appendix ${b.num} · ${b.short}` : `Chapter ${b.num} · ${b.short}`;
    tocEntries.push({ level: 0, num: b.appendix ? b.num : String(b.num), title: b.appendix ? `Appendix ${b.num} — ${b.title}` : b.title, key: i });
    if (b.appendix) tocEntries[tocEntries.length - 1].num = "";
  } else if ((b.t === "h2" || (b.t === "image" && b.toc)) && chapterNum !== null && typeof chapterNum === "number") {
    section += 1;
    b.number = `${chapterNum}.${section}`;
    tocEntries.push({ level: 1, num: b.number, title: b.t === "image" ? b.title : b.text, key: i });
  }
});

function need(book, next, after) {
  if (!next) return 40;
  // A heading followed by a short intro paragraph must also keep the block after it.
  if (next.t === "p" && after && ["table", "list", "callout", "flow"].includes(after.t)) {
    return book.measureRich(next.text, book.cw, next.size ?? 10.5) + 7 + need(book, after);
  }
  switch (next.t) {
    case "table":
      return book.measureTableStart(next.cols, next.rows, next.opts?.size ?? 9.5, next.opts?.minRowH ?? 0);
    case "list":
      return book.measureListFirst(next.items, next.kind);
    case "p":
      return Math.min(book.measureRich(next.text, book.cw, next.size ?? 10.5), 2 * 15);
    case "callout":
      return book.calloutLayout(next.kind, next.body, next).h;
    case "h3":
      return 75;
    case "org":
      return 540;
    case "radio":
      return 190;
    case "flow":
      return next.steps.reduce((sum, st) => sum + book.measureRich(st, book.cw - 62, 10, undefined, 14) + 14, 0) + 18 * (next.steps.length - 1) + 30;
    case "tiles":
      return 170;
    default:
      return 40;
  }
}

async function render(pageMap) {
  const assets = await loadAssets();
  const book = await Book.create(assets, {
    title: "gIGNITE Hackathon Blueprint",
    subject: "Operating guide for the gIGNITE 24-hour hackathon at FISAT, Angamaly",
    footer: "gIGNITE Hackathon Blueprint · v1.0",
  });
  const headingPages = {};
  const coverage = [];
  for (let i = 0; i < CONTENT.length; i++) {
    const b = CONTENT[i];
    const next = CONTENT[i + 1];
    book.blockStart = null;
    switch (b.t) {
      case "cover":
        book.cover(b);
        break;
      case "front":
        book.label = b.short;
        book.chapterHead({ title: b.title, lead: b.lead });
        break;
      case "chapter":
        book.label = b.label;
        book.chapterHead({ eyebrow: b.appendix ? `Appendix ${b.num}` : `Chapter ${b.num}`, title: b.title, lead: b.lead });
        break;
      case "h2":
        if (b.newPage) book.newPage();
        book.h2(b.number ? `${b.number}   ${b.text}` : b.text, need(book, next, CONTENT[i + 2]));
        break;
      case "h3":
        book.h3(b.text, need(book, next, CONTENT[i + 2]));
        break;
      case "p":
        book.rich(b.text, { size: b.size ?? 10.5 });
        break;
      case "list":
        book.list(b.items, { kind: b.kind, indent: b.indent ?? 0 });
        break;
      case "table":
        book.table(b.cols, b.rows, b.opts);
        break;
      case "callout":
        book.callout(b.kind, b.body, { label: b.label, fields: b.fields });
        break;
      case "image":
        await book.imagePage({ ...b, title: b.number ? `${b.number}   ${b.title}` : b.title });
        break;
      case "org":
        book.orgChart(b);
        break;
      case "flow":
        book.flow(b.steps, { note: b.note });
        break;
      case "timeline":
        book.timeline24(b.events);
        break;
      case "radio":
        book.radioRef(b.codes, b.rule);
        break;
      case "tiles":
        book.statTiles(b.tiles);
        break;
      case "cards":
        book.pocketCards(b);
        break;
      case "toc":
        book.toc(tocEntries, (e) => pageMap?.[e.key]);
        break;
      default:
        throw new Error(`Unknown block ${b.t}`);
    }
    const start = book.blockStart ?? book.pageNo;
    headingPages[i] = start;
    if (b.src) for (const s of [].concat(b.src)) coverage.push({ src: s, from: start, to: book.pageNo, label: book.label });
  }
  book.finish();
  return { book, headingPages, coverage };
}

const pass1 = await render(null);
const pass2 = await render(pass1.headingPages);
// The contents page must not have shifted anything.
for (const e of tocEntries) {
  if (pass1.headingPages[e.key] !== pass2.headingPages[e.key]) throw new Error(`Page drift on "${e.title}"`);
}
fs.mkdirSync(OUT_DIR, { recursive: true });
const bytes = await pass2.book.doc.save();
fs.writeFileSync(PDF_PATH, bytes);

// ---- coverage.md ----------------------------------------------------------
const bySrc = new Map();
for (const c of pass2.coverage) {
  if (!bySrc.has(c.src)) bySrc.set(c.src, []);
  bySrc.get(c.src).push(c);
}
const unknown = [...bySrc.keys()].filter((k) => !SOURCE_ITEMS.includes(k));
const missing = SOURCE_ITEMS.filter((k) => !bySrc.has(k));
const fmt = (c) => (c.from === c.to ? `p. ${c.from}` : `pp. ${c.from}–${c.to}`);
let md = `# gIGNITE Hackathon Blueprint — coverage check\n\nBuilt ${BUILD_DATE} · ${pass2.book.pages.length} pages · \`dist/gIGNITE-Hackathon-Blueprint.pdf\`\n\n`;
md += `Every bullet of Section 6 (source content) and Section 5 (items to confirm) of the brief, with the page(s) where it appears in the book. Numbers refer to the brief's sections (6.1 Event … 6.12 Communication; 5.x items to confirm).\n\n`;
md += `**Result:** ${SOURCE_ITEMS.length - missing.length} of ${SOURCE_ITEMS.length} source items placed${missing.length ? `; **${missing.length} missing**` : "; none missing"}.\n\n`;
md += `| Source item | Page(s) in the book | Where |\n| --- | --- | --- |\n`;
for (const s of SOURCE_ITEMS) {
  const list = bySrc.get(s);
  if (!list) {
    md += `| ${s} | **MISSING** | |\n`;
    continue;
  }
  const seen = new Set();
  const parts = [];
  const where = [];
  for (const c of list) {
    const k = fmt(c);
    if (seen.has(k)) continue;
    seen.add(k);
    parts.push(k);
    if (!where.includes(c.label)) where.push(c.label);
  }
  md += `| ${s} | ${parts.join(", ")} | ${where.join("; ")} |\n`;
}
if (unknown.length) md += `\nUnmatched labels (fix in content.mjs): ${unknown.join(", ")}\n`;
fs.writeFileSync(COVERAGE_PATH, md);

console.log(`PDF: ${PDF_PATH} (${pass2.book.pages.length} pages)`);
console.log(`Coverage: ${COVERAGE_PATH} — missing ${missing.length}, unmatched ${unknown.length}`);
if (missing.length) console.log("MISSING:", missing.join(" | "));
if (unknown.length) console.log("UNMATCHED:", unknown.join(" | "));
void wrapRich;
