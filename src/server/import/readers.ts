import { readFile } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

export type Cell = string | number | boolean | Date | null;
export type SheetRows = Cell[][];

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v || 'result' in v) {
      const r = (v as { result?: unknown }).result;
      if (r === undefined || r === null) return null;
      if (typeof r === 'object' && 'error' in r) return null;
      return r as Cell;
    }
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String((v as { text: unknown }).text);
    if ('error' in v) return null;
  }
  return String(v);
}

/** All sheets of an .xlsx file as rows of plain values (formula cells give their cached result). */
export async function readXlsx(file: string): Promise<Map<string, SheetRows>> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(file);
  } catch {
    // some tools write absolute relationship targets ("/xl/workbook.xml"); make them relative
    await wb.xlsx.load((await normalizeRelationships(await readFile(file))) as unknown as ArrayBuffer);
  }
  const out = new Map<string, SheetRows>();
  wb.eachSheet((ws) => {
    const rows: SheetRows = [];
    ws.eachRow({ includeEmpty: true }, (row, rowNo) => {
      const vals: Cell[] = [];
      const n = Math.max(row.cellCount, ws.columnCount);
      for (let c = 1; c <= n; c++) vals.push(cellValue(row.getCell(c).value));
      rows[rowNo - 1] = vals;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    out.set(ws.name, rows);
  });
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The current system's "Excel" export is an HTML table saved as .xls.
 * Returns its rows as text cells (first row = headers).
 */
export async function readHtmlTable(path: string): Promise<SheetRows> {
  const html = await readFile(path, 'utf8');
  const rows: SheetRows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
  for (const tr of html.matchAll(trRe)) {
    const cells: Cell[] = [];
    for (const td of tr[1]!.matchAll(cellRe)) {
      const text = decode(td[1]!.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).trim();
      cells.push(text === '' ? null : text);
    }
    rows.push(cells);
  }
  return rows;
}

/**
 * Make files written by some tools readable by exceljs: strip the UTF-8 byte-order mark from XML
 * parts and rewrite absolute Target="/xl/..." paths in .rels parts to paths relative to the part's folder.
 */
export async function normalizeRelationships(buf: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf);
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name]!.dir || !/\.(xml|rels)$/.test(name)) continue;
    let content = await zip.file(name)!.async('string');
    const original = content;
    if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
    // OpenXML SDK writes spreadsheetml with an "x:" prefix (<x:workbook xmlns:x=...>); exceljs expects the default namespace
    if (/<x:[a-zA-Z]/.test(content) && content.includes('xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"')) {
      content = content
        .replace(/<(\/?)x:/g, '<$1')
        .replace('xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"');
    }
    if (content !== original) zip.file(name, content);
  }
  for (const name of Object.keys(zip.files)) {
    if (!name.endsWith('.rels')) continue;
    // "xl/_rels/workbook.xml.rels" describes parts relative to "xl/"
    const baseDir = path.posix.dirname(path.posix.dirname(name));
    const xml = await zip.file(name)!.async('string');
    const fixed = xml.replace(/Target="\/([^"]+)"/g, (_m, abs: string) => {
      const rel = path.posix.relative(baseDir === '.' ? '' : baseDir, abs);
      return `Target="${rel}"`;
    });
    if (fixed !== xml) zip.file(name, fixed);
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}
