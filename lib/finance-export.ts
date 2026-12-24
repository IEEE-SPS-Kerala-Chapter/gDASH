import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { cellText, ist } from "@/lib/finance-cell";
import type { ExportCol } from "@/lib/finance-cell";
export type { ExportCol } from "@/lib/finance-cell";

/**
 * Report exports built in the browser: a real .xlsx (Office Open XML,
 * zipped with fflate) and a landscape PDF (pdf-lib). Money arrives in
 * paise and leaves as rupees. Each file carries the report title, when it
 * was generated and the filters applied (SRS §4.13).
 */

export type ExportInput = {
  title: string;
  eventName: string;
  generatedAt: string;
  filters: string[];
  columns: ExportCol[];
  rows: Record<string, string | number | null | undefined>[];
  totals?: Record<string, number>;
};

const xml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Characters XML 1.0 does not allow.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

function colName(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** One worksheet: header block, column titles, rows, totals. */
export function buildXlsx(input: ExportInput): Uint8Array {
  const rows: string[] = [];
  let r = 0;
  const textRow = (cells: string[], style = 0) => {
    r++;
    rows.push(
      `<row r="${r}">${cells
        .map((c, i) => `<c r="${colName(i)}${r}" t="inlineStr"${style ? ` s="${style}"` : ""}><is><t xml:space="preserve">${xml(c)}</t></is></c>`)
        .join("")}</row>`,
    );
  };
  textRow([input.title], 1);
  textRow([`${input.eventName} · Generated ${ist(input.generatedAt, true)} IST`]);
  textRow([input.filters.length ? `Filters: ${input.filters.join("; ")}` : "Filters: none"]);
  textRow([]);
  textRow(
    input.columns.map((c) => (c.type === "money" ? `${c.label} (₹)` : c.type === "percent" ? `${c.label} (%)` : c.label)),
    1,
  );
  const dataRow = (row: Record<string, string | number | null | undefined>, bold = false) => {
    r++;
    const cells = input.columns.map((c, i) => {
      const ref = `${colName(i)}${r}`;
      const v = row[c.key];
      if (v === null || v === undefined || v === "") return `<c r="${ref}"${bold ? ' s="1"' : ""}/>`;
      if (c.type === "money") return `<c r="${ref}" s="${bold ? 3 : 2}"><v>${(Number(v) / 100).toFixed(2)}</v></c>`;
      if (c.type === "number" || c.type === "percent") return `<c r="${ref}"${bold ? ' s="1"' : ""}><v>${Number(v)}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ""}><is><t xml:space="preserve">${xml(cellText(c, v))}</t></is></c>`;
    });
    rows.push(`<row r="${r}">${cells.join("")}</row>`);
  };
  for (const row of input.rows) dataRow(row);
  if (input.totals) dataRow({ [input.columns[0].key]: "Total", ...input.totals }, true);

  const widths = input.columns
    .map((c, i) => {
      const longest = Math.max(c.label.length + 4, ...input.rows.slice(0, 500).map((row) => cellText(c, row[c.key]).length));
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(10, longest + 2))}" customWidth="1"/>`;
    })
    .join("");

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows.join("")}</sheetData></worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs></styleSheet>`;
  const sheetName = xml(input.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
  return zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
    "xl/styles.xml": strToU8(styles),
  });
}

/** The standard PDF fonts only cover WinAnsi: swap what they can't draw. */
function pdfSafe(s: string): string {
  return s
    .replace(/₹/g, "Rs.")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-")
    .replace(/[→]/g, "->")
    .replace(/[•·]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = text;
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

export async function buildPdf(input: ExportInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(input.title);
  doc.setCreator("gIGNITE Finance");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const H = 595;
  const M = 32;
  const size = input.columns.length > 9 ? 7 : 8;
  const rowH = size + 6;

  // Column widths by content, scaled to the page.
  const want = input.columns.map((c) =>
    Math.min(
      220,
      Math.max(
        bold.widthOfTextAtSize(pdfSafe(c.type === "money" ? `${c.label} (Rs.)` : c.label), size) + 6,
        ...input.rows.slice(0, 300).map((r) => font.widthOfTextAtSize(pdfSafe(cellText(c, r[c.key])), size) + 6),
        ...(input.totals && c.key in input.totals ? [bold.widthOfTextAtSize(pdfSafe(cellText(c, input.totals[c.key])), size) + 6] : []),
      ),
    ),
  );
  const room = W - 2 * M;
  const sum = want.reduce((a, b) => a + b, 0);
  let widths = want.map((w) => w * Math.min(1, room / sum));
  if (sum < room) {
    // Spare width goes to the text columns, so long names are cut less.
    const text = input.columns.map((c) => c.type === "text");
    const textSum = want.reduce((a, w, i) => a + (text[i] ? w : 0), 0);
    widths = want.map((w, i) => (textSum && text[i] ? w + ((room - sum) * w) / textSum : w));
  }

  let page = doc.addPage([W, H]);
  let y = H - M;
  let pageNo = 1;
  const header = () => {
    page.drawText(pdfSafe(input.title), { x: M, y: y - 14, size: 14, font: bold });
    y -= 30;
    page.drawText(pdfSafe(`${input.eventName} - Generated ${ist(input.generatedAt, true)} IST - Page ${pageNo}`), { x: M, y, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
    y -= 12;
    if (pageNo === 1) {
      page.drawText(fit(font, pdfSafe(input.filters.length ? `Filters: ${input.filters.join("; ")}` : "Filters: none"), 8, W - 2 * M), {
        x: M,
        y,
        size: 8,
        font,
        color: rgb(0.35, 0.35, 0.35),
      });
      y -= 14;
    }
    let x = M;
    page.drawRectangle({ x: M, y: y - 4, width: W - 2 * M, height: rowH, color: rgb(0.93, 0.92, 0.96) });
    input.columns.forEach((c, i) => {
      const label = fit(bold, pdfSafe(c.type === "money" ? `${c.label} (Rs.)` : c.label), size, widths[i] - 4);
      const right = ["money", "number", "percent"].includes(c.type);
      page.drawText(label, { x: right ? x + widths[i] - 3 - bold.widthOfTextAtSize(label, size) : x + 2, y, size, font: bold });
      x += widths[i];
    });
    y -= rowH;
  };
  header();
  const drawRow = (row: Record<string, string | number | null | undefined>, f: PDFFont) => {
    if (y < M + rowH) {
      page = doc.addPage([W, H]);
      pageNo++;
      y = H - M;
      header();
    }
    let x = M;
    input.columns.forEach((c, i) => {
      const t = fit(f, pdfSafe(cellText(c, row[c.key])), size, widths[i] - 4);
      const right = ["money", "number", "percent"].includes(c.type);
      page.drawText(t, { x: right ? x + widths[i] - 3 - f.widthOfTextAtSize(t, size) : x + 2, y, size, font: f });
      x += widths[i];
    });
    page.drawLine({ start: { x: M, y: y - 4 }, end: { x: W - M, y: y - 4 }, thickness: 0.3, color: rgb(0.85, 0.85, 0.85) });
    y -= rowH;
  };
  for (const row of input.rows) drawRow(row, font);
  if (input.totals) drawRow({ [input.columns[0].key]: "Total", ...input.totals }, bold);
  if (!input.rows.length) page.drawText("No records.", { x: M, y, size: 9, font });
  return doc.save();
}

export function downloadBytes(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
