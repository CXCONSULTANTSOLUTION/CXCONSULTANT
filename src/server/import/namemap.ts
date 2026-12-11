/**
 * data/name_map.csv: how the free-typed names in the sheets map to staff, agents, suppliers and
 * products. Generated on the first run with suggested merges; the Boss edits `maps_to` and re-runs.
 * Empty maps_to = "none" (e.g. no agent). Rows are never removed; new names are appended.
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { cleanPartyName, cleanStaffName, nameKey } from './normalize';

export type MapType = 'staff' | 'agent' | 'supplier' | 'product';

export interface MapRow {
  type: MapType;
  raw: string;
  mapsTo: string;
  count: number;
  note: string;
}

const HEADER = 'type,raw,maps_to,count,note';

function csvField(v: string | number): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x !== ''));
}

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  return '﻿' + [header.join(','), ...rows.map((r) => r.map((v) => csvField(v ?? '')).join(','))].join('\n') + '\n';
}

/** Staff names: 叮当 is ADAM (the Boss); fix known typos. */
const STAFF_ALIASES: Record<string, string> = { 叮当: 'ADAM', 胖小朱: '胖小珠', ADM: 'ADAM' };
export const KNOWN_STAFF = ['ADAM', '静香', '哆啦美', '胖小珠', 'YUPPY', 'BELINDA'];

/**
 * Old price-list (项目) names → the knowledge base / current system names, where they are clearly
 * the same service. Everything else keeps its own name; the Boss can edit name_map.csv.
 */
export const PRODUCT_SUGGESTIONS: Record<string, string> = {
  '半年东马PVP 专业人士证': '东马半年专业人士证（人要飞东马贴纸）',
  '一年东马工作签(EP)': '东马一年工作签EP（人要飞东马贴纸）',
  '一年东马附属(DP)': '东马一年附属证DP(人要飞东马贴纸）',
  '一年西马工作签(EP1/2)': '西马一年EP（排队预定名额）',
  '一年西马专业人士证(PVP)': '西马一年PVP（排队预定名额）',
  半年演绎证: '西马半年演绎证',
  '学生证1+1': '西马学生证（1年+1年）',
  '西马学生证两年(1年+1年)': '西马学生证（1年+1年）',
  老人签: '西马-半年老人签（60岁以上)',
  查系统黑名单: '查出入境/黑名单',
  VIP商务快速通道: 'VIP快速通道（提前3天）',
  IAA驾照: 'IAA国际驾照10年/20年',
  换中国护照: '人在马来西亚中国人 代办新护照/旅行证',
  女佣证续签: '西马女佣证续签一年 L1',
  // knowledge base 02 / 03 names
  东马一年EP: '东马一年工作签EP（人要飞东马贴纸）',
  东马半年PVP: '东马半年专业人士证（人要飞东马贴纸）',
  '东马半年PVP（本人赴东马）': '东马半年专业人士证（人要飞东马贴纸）',
  东马半年续签: '东马半年续签（6个月）',
  东马半年PVP续签: '东马半年续签（6个月）',
  东马一年续签: '东马一年续签（1年）',
  东马一年附属证DP: '东马一年附属证DP(人要飞东马贴纸）',
  西马一年EP: '西马一年EP（排队预定名额）',
  西马一年PVP: '西马一年PVP（排队预定名额）',
  '西马学生证1+1': '西马学生证（1年+1年）',
  '中国护照换发/旅行证': '人在马来西亚中国人 代办新护照/旅行证',
  越南护照换发: '人在马来西亚越南人🇻🇳 代办新护照/换护照',
  第二家园: '第二家园 SECOND HOME',
  PVIP: 'PVIP 20年 富豪证',
  APEC商务旅行卡: 'APEC卡 5年（马来西人）',
  'APEC(马来西亚)': 'APEC卡 5年（马来西人）',
  印尼护照EVISA: '马来西亚EVISA（印尼护照90天）',
  印尼护照EVISA三个月: '马来西亚EVISA（印尼护照90天）',
  外国护照EVISA: '马来西亚EVISA（外国护照)',
};

const SUPPLIER_SUGGESTIONS: Record<string, string> = { 马泰非: '马泰菲', LAODA: '老大' };

/** Default target for a name seen for the first time. */
export function defaultMapping(type: MapType, raw: string, canonicalProducts: Map<string, string>): { mapsTo: string; note: string } {
  const r = raw.trim();
  if (!r || ['NONE', 'NULL', '-', '0'].includes(r.toUpperCase())) return { mapsTo: '', note: 'blank' };
  if (type === 'staff') {
    const c = cleanStaffName(r);
    const target = STAFF_ALIASES[c] ?? c;
    return { mapsTo: target, note: KNOWN_STAFF.includes(target) ? '' : 'not a known staff member: fix or leave empty' };
  }
  if (type === 'agent' || type === 'supplier') {
    const c = cleanPartyName(r);
    const target = type === 'supplier' ? (SUPPLIER_SUGGESTIONS[c] ?? c) : c;
    const note = [
      target !== r.toUpperCase() ? 'cleaned (brackets / chat-group suffix removed)' : '',
      type === 'supplier' && target === 'C' ? 'is C the same as CHUA? edit if so' : '',
      ['CEO', '客户'].includes(target) ? 'direct customer? leave empty for "no agent"' : '',
    ]
      .filter(Boolean)
      .join('; ');
    return { mapsTo: target, note };
  }
  const key = nameKey(r);
  const suggestion = Object.entries(PRODUCT_SUGGESTIONS).find(([k]) => nameKey(k) === key)?.[1];
  if (suggestion) return { mapsTo: canonicalProducts.get(nameKey(suggestion)) ?? suggestion, note: 'suggested: same service in the knowledge base' };
  return { mapsTo: canonicalProducts.get(key) ?? r.normalize('NFKC').trim(), note: '' };
}

export class NameMap {
  private rows = new Map<string, MapRow>();
  added = 0;

  private k(type: MapType, raw: string) {
    return `${type}\u0000${raw.trim()}`;
  }

  static async load(path: string): Promise<NameMap> {
    const m = new NameMap();
    if (!existsSync(path)) return m;
    const rows = parseCsv(await readFile(path, 'utf8'));
    for (const r of rows.slice(1)) {
      const [type, raw = '', mapsTo = '', count = '0', note = ''] = r;
      if (!type || !['staff', 'agent', 'supplier', 'product'].includes(type)) continue;
      m.rows.set(m.k(type as MapType, raw), { type: type as MapType, raw: raw.trim(), mapsTo: mapsTo.trim(), count: Number(count) || 0, note });
    }
    return m;
  }

  /** Resolve a raw name; unseen names get a default mapping and are added to the file. */
  resolve(type: MapType, raw: string, canonicalProducts: Map<string, string>): string {
    const key = this.k(type, raw);
    let row = this.rows.get(key);
    if (!row) {
      const def = defaultMapping(type, raw, canonicalProducts);
      row = { type, raw: raw.trim(), mapsTo: def.mapsTo, count: 0, note: def.note };
      this.rows.set(key, row);
      this.added++;
    }
    row.count++;
    return row.mapsTo;
  }

  resetCounts() {
    for (const r of this.rows.values()) r.count = 0;
  }

  all(): MapRow[] {
    const order: MapType[] = ['staff', 'agent', 'supplier', 'product'];
    return [...this.rows.values()].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || b.count - a.count || a.raw.localeCompare(b.raw));
  }

  async save(path: string) {
    await writeFile(path, toCsv(HEADER.split(','), this.all().map((r) => [r.type, r.raw, r.mapsTo, r.count, r.note])));
  }
}
