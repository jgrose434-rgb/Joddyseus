// resume-pdf.ts: builds a real PDF file from src/resume-data.ts, with no outside library.
// Text only, Helvetica, letter paper: easy for an applicant system to read.

import { resume } from "./resume-data.ts";

type Line = { text: string; size: number; bold: boolean; spaceBefore: number; indent: number; rule?: boolean };

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 50;
const MAX_W = PAGE_W - MARGIN * 2;
const TOP = 742;
const BOTTOM = 44;

function escapeText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Rough width of Helvetica text. Good enough to wrap lines well. */
function widthOf(text: string, size: number, bold: boolean): number {
  return text.length * size * (bold ? 0.55 : 0.5);
}

function wrap(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  if (widthOf(text, size, bold) <= maxWidth) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (widthOf(next, size, bold) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildLines(): Line[] {
  const lines: Line[] = [];
  const add = (text: string, size = 9.6, bold = false, spaceBefore = 0, indent = 0) => {
    lines.push({ text, size, bold, spaceBefore, indent });
  };
  const block = (text: string, size = 9.6, indent = 0, bullet = false) => {
    const parts = wrap(text, size, false, MAX_W - indent - (bullet ? 10 : 0));
    parts.forEach((part, index) => {
      add(bullet && index === 0 ? `- ${part}` : bullet ? `  ${part}` : part, size, false, 0, indent);
    });
  };
  const rule = (spaceBefore = 0) => lines.push({ text: "", size: 0, bold: false, spaceBefore, indent: 0, rule: true });
  const head = (text: string) => {
    add(text.toUpperCase(), 9, true, 9);
  };

  add(resume.name, 22, true);
  add(resume.roleLine.replace(/ · /g, " | "), 10, false, 2);
  add(`${resume.contact[0]}  |  ${resume.email}`, 9.2, false, 4);
  add(`${resume.contact[2]}  |  ${resume.contact[3]}`, 9.2, false, 2);
  rule(8);

  head("Summary");
  block(resume.summary);

  head("Experience");
  for (const job of resume.jobs) {
    add(job.title, 10.2, true, 6);
    add(`${job.where}  |  ${job.when.replace(/ – /g, " - ")}`, 8.8, false, 1);
    for (const bullet of job.bullets) block(bullet, 9.6, 4, true);
  }

  head("Skills");
  block(resume.skills.join(" | "));

  head("Training and tickets");
  for (const item of resume.training) block(`${item.label} - ${item.value}.`, 9.6, 4, true);

  head("Details");
  for (const item of resume.details) block(`${item.label}: ${item.value}.`, 9.6, 4, true);

  return lines;
}

export function buildResumePdf(): Uint8Array {
  const lines = buildLines();

  // Place the lines on pages.
  const pages: { line: Line; y: number }[][] = [];
  let page: { line: Line; y: number }[] = [];
  let y = TOP;

  for (const line of lines) {
    y -= line.spaceBefore;
    const height = line.rule ? 8 : line.size * 1.26;
    if (y - height < BOTTOM) {
      pages.push(page);
      page = [];
      y = TOP;
    }
    page.push({ line, y });
    y -= height;
  }
  pages.push(page);

  const contentOf = (pageLines: { line: Line; y: number }[]) => {
    let out = "";
    for (const { line, y: py } of pageLines) {
      if (line.rule) {
        out += `q 0.75 G 0.7 w ${MARGIN} ${(py + 2).toFixed(2)} m ${PAGE_W - MARGIN} ${(py + 2).toFixed(2)} l S Q\n`;
        continue;
      }
      const font = line.bold ? "/F2" : "/F1";
      const x = MARGIN + line.indent;
      out += `BT ${font} ${line.size} Tf 1 0 0 1 ${x.toFixed(2)} ${py.toFixed(2)} Tm (${escapeText(line.text)}) Tj ET\n`;
    }
    return out;
  };

  // Object numbers: 1 catalog, 2 pages, 3 font, 4 font bold, then content + page pairs.
  const objects: string[] = [];
  const pageObjectNumbers: number[] = [];
  let number = 5;

  for (const pageLines of pages) {
    const contentNumber = number;
    const content = contentOf(pageLines);
    objects.push(
      `${contentNumber} 0 obj\n<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream\nendobj\n`,
    );
    const pageNumber = number + 1;
    pageObjectNumbers.push(pageNumber);
    objects.push(
      `${pageNumber} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNumber} 0 R >>\nendobj\n`,
    );
    number += 2;
  }

  const header = "%PDF-1.4\n";
  const catalog = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
  const pagesObj =
    `2 0 obj\n<< /Type /Pages /Count ${pages.length} /Kids [${pageObjectNumbers.map((n) => `${n} 0 R`).join(" ")}] >>\nendobj\n`;
  const font1 = `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`;
  const font2 = `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`;

  let body = header + catalog + pagesObj + font1 + font2;
  const offsets: number[] = [];
  let running = Buffer.byteLength(body, "latin1");

  for (const object of objects) {
    offsets.push(running);
    body += object;
    running += Buffer.byteLength(object, "latin1");
  }

  // xref table: objects 1 to (4 + objects.length)
  const total = 4 + objects.length;
  let xref = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  const four: number[] = [];
  let at = Buffer.byteLength(header, "latin1");
  four.push(at);
  at += Buffer.byteLength(catalog, "latin1");
  four.push(at);
  at += Buffer.byteLength(pagesObj, "latin1");
  four.push(at);
  at += Buffer.byteLength(font1, "latin1");
  four.push(at);
  for (const offset of four) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;

  const startxref = Buffer.byteLength(body + xref, "latin1") - Buffer.byteLength(xref, "latin1");
  const trailer = `trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`;

  const full = body + xref + trailer;
  return new Uint8Array(Buffer.from(full, "latin1")) as Uint8Array;
}
