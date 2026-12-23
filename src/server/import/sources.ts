/**
 * Parse the three sources into one normalized shape:
 *  - CX_2026.xlsx month tabs (Feb–Jun 2026), header names vary by month → mapped by name
 *  - the current system's export "客户数据_YYYY-MM-DD.xls" (HTML table, Jul 2026 onwards)
 *  - the knowledge base workbook and CX_2026.xlsx's 项目 price-list tab
 * Full passport numbers are reduced to the last 4 characters here and never leave this module.
 */
import { cleanPartyName, cleanStaffName, cleanText, isBlank, nameKey, parseDate, parseNumber, passportLast4 } from './normalize';
import type { Cell, SheetRows } from './readers';

export type SourceName = 'cx2026' | 'export';

export interface SourceOrder {
  source: SourceName;
  sheet: string;
  rowNo: number;
  importKey: string;
  customerName: string;
  passportLast4: string | null;
  contact: string | null;
  staffRaw: string;
  agentRaw: string;
  supplierRaw: string;
  productRaw: string;
  orderDate: string;
  notes: string | null;
  currency: 'RM' | 'RMB';
  sell: number;
  extra: number;
  deposit: number;
  cost: number;
  adjCost: number;
  share: number;
  rate: number | null;
  payMethod: string | null;
  payDate: string | null;
  cancelled: boolean;
  passExpiry: string | null;
  progress: string | null;
  stage: number;
  flags: string[];
  /**
   * Figures as the old sheet / current system calculated them, in the order's own currency,
   * for reconciliation. profit = the profit it reports for the order (CX_2026: Profit − Profit
   * sharing; current system: 利润, which does not deduct the share or count the extra fee).
   */
  sys: {
    sell: number | null;
    cost: number | null;
    profit: number | null;
    balance: number | null;
  };
  /** original row without the passport column */
  raw: Record<string, unknown>;
}

const CX_MONTH_TABS = ['3月前', 'MAR', 'APR', 'MAY', 'JUNE', 'JULY', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** canonical field → header names used in the different months */
const CX_HEADERS: Record<string, string[]> = {
  customer: ['顾客姓名', '客户名字', '客户姓名'],
  passport: ['护照号码', '护照号'],
  staff: ['对接人', '跟进人'],
  agent: ['代理名字'],
  product: ['项目名称'],
  date: ['日期', '提交日期'],
  notes: ['备注'],
  contact: ['顾客联系方式'],
  supplier: ['PASS TO'],
  sell: ['SELL PRICE'],
  extra: ['EXTRA FEE'],
  deposit: ['押金'],
  owed: ['余额', '待付款'],
  adjCost: ['ADJ COST'],
  balance: ['BALANCE'],
  currency: ['COST TYPE'],
  sheetSell: ['卖价'],
  cost: ['本钱'],
  profit: ['PROFIT'],
  share: ['PROFIT SHARING'],
  rate: ['EXCHANGE RATE'],
  profitRmb: ['TOTAL PROFIT (RMB)'],
  profitRm: ['TOTAL PROFIT (RM)'],
  payMethod: ['支付方式'],
  payDate: ['支付日期'],
  statusClear: ['STATUS CLEAR'],
  clearMonth: ['CLEAR MONTH'],
  valid: ['VALID'],
};

/** Map header cells to canonical fields by name. The MAR tab repeats 顾客姓名 for the passport column. */
export function mapHeaders(header: Cell[], spec: Record<string, string[]>): Map<string, number> {
  const idx = new Map<string, number>();
  header.forEach((h, i) => {
    const key = nameKey(cleanText(h));
    if (!key) return;
    for (const [field, names] of Object.entries(spec)) {
      if (names.some((n) => nameKey(n) === key)) {
        if (!idx.has(field)) idx.set(field, i);
        else if (field === 'customer' && !idx.has('passport')) idx.set('passport', i);
        return;
      }
    }
  });
  return idx;
}

const num = (v: Cell | undefined) => parseNumber(v ?? null);
const txt = (v: Cell | undefined) => cleanText(v ?? null);

function monthFallback(sheet: string): string {
  const m: Record<string, string> = { '3月前': '2026-02-01', MAR: '2026-03-01', APR: '2026-04-01', MAY: '2026-05-01', JUNE: '2026-06-01' };
  return m[sheet] ?? '2026-01-01';
}

export function parseCx2026(sheets: Map<string, SheetRows>): { orders: SourceOrder[]; headerReport: Record<string, string[]> } {
  const orders: SourceOrder[] = [];
  const headerReport: Record<string, string[]> = {};
  for (const tab of CX_MONTH_TABS) {
    const rows = sheets.get(tab);
    if (!rows || rows.length < 2) continue;
    const header = rows[0]!;
    const idx = mapHeaders(header, CX_HEADERS);
    headerReport[tab] = [...Object.keys(CX_HEADERS)].filter((f) => !idx.has(f));
    const get = (r: Cell[], f: string) => (idx.has(f) ? r[idx.get(f)!] : undefined);
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i]!;
      const customerName = txt(get(r, 'customer'));
      if (isBlank(customerName)) continue; // JULY–DEC tabs hold ~960 formula rows of zeros
      const flags: string[] = [];
      let orderDate = parseDate(get(r, 'date') ?? null);
      if (!orderDate) {
        orderDate = monthFallback(tab);
        flags.push('date_unreadable');
      }
      const curRaw = txt(get(r, 'currency')).toUpperCase();
      const currency: 'RM' | 'RMB' = curRaw === 'RMB' ? 'RMB' : 'RM';
      if (curRaw !== 'RM' && curRaw !== 'RMB') flags.push('currency_missing');
      const sellCell = num(get(r, 'sell'));
      const sheetSell = num(get(r, 'sheetSell'));
      let sell = sellCell ?? 0;
      if (sellCell === null && sheetSell !== null && sheetSell !== 0) {
        sell = sheetSell;
        flags.push('sell_from_卖价');
      }
      if (!sell) flags.push('no_sell_price');
      const rateRaw = num(get(r, 'rate'));
      let rate: number | null = null;
      if (rateRaw !== null && rateRaw !== 0) {
        if (rateRaw > 1 && rateRaw < 3) rate = rateRaw;
        else flags.push('rate_invalid');
      }
      const deposit = num(get(r, 'deposit')) ?? 0;
      const payDate = parseDate(get(r, 'payDate') ?? null);
      const validCell = get(r, 'valid');
      const validTxt = txt(validCell).toUpperCase();
      const cancelled = validTxt.includes('CANCEL');
      const stage = payDate ? 10 : deposit > 0 ? 4 : 3;
      const raw: Record<string, unknown> = {};
      header.forEach((h, c) => {
        if (c === idx.get('passport')) return;
        const name = txt(h) || `col${c + 1}`;
        const v = r[c];
        if (v !== null && v !== undefined && v !== '') raw[name] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
      });
      orders.push({
        source: 'cx2026',
        sheet: tab,
        rowNo: i + 1,
        importKey: `cx2026:${tab}:${i + 1}`,
        customerName: customerName.toUpperCase(),
        passportLast4: passportLast4(get(r, 'passport') ?? null),
        contact: txt(get(r, 'contact')) || null,
        staffRaw: txt(get(r, 'staff')),
        agentRaw: txt(get(r, 'agent')),
        supplierRaw: txt(get(r, 'supplier')),
        productRaw: txt(get(r, 'product')),
        orderDate,
        notes: txt(get(r, 'notes')) || null,
        currency,
        sell,
        extra: num(get(r, 'extra')) ?? 0,
        deposit,
        cost: num(get(r, 'cost')) ?? 0,
        adjCost: num(get(r, 'adjCost')) ?? 0,
        share: num(get(r, 'share')) ?? 0,
        rate,
        payMethod: txt(get(r, 'payMethod')) || null,
        payDate,
        cancelled,
        passExpiry: cancelled ? null : parseDate(validCell ?? null),
        progress: null,
        stage,
        flags,
        sys: {
          sell: sheetSell,
          cost: num(get(r, 'cost')),
          profit: num(get(r, 'profit')) === null ? null : num(get(r, 'profit'))! - (num(get(r, 'share')) ?? 0),
          balance: num(get(r, 'balance')),
        },
        raw,
      });
    }
  }
  return { orders, headerReport };
}

/**
 * The current system's export (客户数据_*.xls) and the same table exported straight from its
 * Supabase database (customers.csv, English column names). NO in the export is customer_no in
 * Supabase, so both give the same import key and never create an order twice.
 */
const EXPORT_HEADERS: Record<string, string[]> = {
  no: ['NO', 'customer_no'],
  customer: ['客户姓名', 'name'],
  passport: ['护照号', 'passport'],
  staff: ['跟进人', 'followup'],
  product: ['项目内容', 'project'],
  agent: ['代理名字', 'agent'],
  date: ['提交日期', 'submit_date'],
  supplier: ['PASS TO', 'pass_to'],
  extra: ['EXTRA FEE', 'extra_fee'],
  deposit: ['押金', 'deposit'],
  currency: ['COST TYPE', 'cost_type'],
  sell: ['卖价', 'price'],
  cost: ['本钱', 'cost'],
  profit: ['利润'],
  share: ['分成利润', 'share_profit'],
  notes: ['备注', 'note'],
  payMethod: ['支付方式', 'payment'],
  passExpiry: ['签证有效期', 'visa_date'],
  valid: ['VALID'],
  progress: ['当前进度', 'progress'],
  status: ['状态', 'status'],
};
/** Supabase-only columns (absent from the .xls export; not reported as missing). */
const SUPABASE_EXTRA: Record<string, string[]> = {
  deleted: ['deleted_at'],
  remark: ['remark'],
  paidAt: ['payment_confirmed_at'],
  cancelledAt: ['cancelled_at'],
};

/** 当前进度 of the current system → stage (0–11). */
export const PROGRESS_STAGE: Record<string, number> = {
  待处理: 3, // 04 开单
  待递交: 5, // 06 资料收集
  待补资料: 5,
  审批中: 7, // 08 跟单
  未贴签: 8, // 09 解决问题
  待付款: 9, // 10 收尾款
  已完成: 10, // 11 交付收尾
  已取消: 3,
};

export function parseExport(rows: SheetRows, fileLabel: string): { orders: SourceOrder[]; missingHeaders: string[] } {
  const header = rows[0] ?? [];
  const idx = mapHeaders(header, EXPORT_HEADERS);
  const extraIdx = mapHeaders(header, SUPABASE_EXTRA);
  const fromSupabase = extraIdx.size > 0 || idx.has('no') && txt(header[idx.get('no')!]).toLowerCase() === 'customer_no';
  // columns the Supabase table never had
  const notExpected = fromSupabase ? ['profit', 'valid'] : [];
  const missingHeaders = Object.keys(EXPORT_HEADERS).filter((f) => !idx.has(f) && !notExpected.includes(f));
  const getX = (r: Cell[], f: string) => (extraIdx.has(f) ? r[extraIdx.get(f)!] : undefined);
  const get = (r: Cell[], f: string) => (idx.has(f) ? r[idx.get(f)!] : undefined);
  const orders: SourceOrder[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const customerName = txt(get(r, 'customer'));
    if (isBlank(customerName)) continue;
    // deleted in the current system: leave it out
    if (txt(getX(r, 'deleted'))) continue;
    const flags: string[] = [];
    const no = txt(get(r, 'no')) || String(i);
    let orderDate = parseDate(get(r, 'date') ?? null);
    if (!orderDate) {
      orderDate = '2026-07-01';
      flags.push('date_unreadable');
    }
    const curRaw = txt(get(r, 'currency')).toUpperCase();
    const currency: 'RM' | 'RMB' = curRaw === 'RMB' ? 'RMB' : 'RM';
    if (curRaw !== 'RM' && curRaw !== 'RMB') flags.push('currency_missing');
    const sell = num(get(r, 'sell')) ?? 0;
    if (!sell) flags.push('no_sell_price');
    const progress = txt(get(r, 'progress')) || null;
    const status = txt(get(r, 'status'));
    const cancelled = status === '已取消' || progress === '已取消' || !!txt(getX(r, 'cancelledAt'));
    const raw: Record<string, unknown> = {};
    header.forEach((h, c) => {
      if (c === idx.get('passport')) return;
      const v = r[c];
      if (v !== null && v !== undefined && v !== '') raw[txt(h) || `col${c + 1}`] = v;
    });
    raw['_file'] = fileLabel;
    orders.push({
      source: 'export',
      sheet: orderDate.slice(0, 7),
      rowNo: i + 1,
      importKey: `export:${no}`,
      customerName: customerName.toUpperCase(),
      passportLast4: passportLast4(get(r, 'passport') ?? null),
      contact: null,
      staffRaw: txt(get(r, 'staff')),
      agentRaw: txt(get(r, 'agent')),
      supplierRaw: txt(get(r, 'supplier')),
      productRaw: txt(get(r, 'product')),
      orderDate,
      notes: [txt(get(r, 'notes')), txt(getX(r, 'remark'))].filter(Boolean).join(' · ') || null,
      currency,
      sell,
      extra: num(get(r, 'extra')) ?? 0,
      deposit: num(get(r, 'deposit')) ?? 0,
      cost: num(get(r, 'cost')) ?? 0,
      adjCost: 0,
      share: num(get(r, 'share')) ?? 0,
      rate: null,
      payMethod: txt(get(r, 'payMethod')) || null,
      // Supabase records when the balance was confirmed paid: that becomes the balance payment
      payDate: parseDate(getX(r, 'paidAt') ?? null),
      cancelled,
      passExpiry: parseDate(get(r, 'passExpiry') ?? null),
      progress,
      stage: progress && progress in PROGRESS_STAGE ? PROGRESS_STAGE[progress]! : 3,
      flags,
      sys: {
        sell,
        cost: num(get(r, 'cost')),
        profit: num(get(r, 'profit')),
        balance: null,
      },
      raw,
    });
  }
  return { orders, missingHeaders };
}

/* ---------------- knowledge base ---------------- */

export interface KbProduct {
  name: string;
  code?: string;
  category?: string;
  status?: 'active' | 'compliance_review' | 'not_offered';
  kbStatus?: string;
  referenceCost?: number | null;
  referencePrice?: number | null;
  currency?: 'RM' | 'RMB';
  documents?: string[];
  processingTime?: string | null;
  conditions?: string | null;
  notes: string[];
  source: string;
}

export interface KbQa {
  code: string;
  category: string;
  question: string;
  answer: string;
  visibility: string;
}

export interface KbRule {
  id: string;
  rule: string;
  standard: string;
}

const splitDocs = (s: string, sep: RegExp) =>
  s
    .split(sep)
    .map((x) => x.trim())
    .filter(Boolean);

/** CX_2026.xlsx "项目" tab: price list. 价格 = cost (RMB or RM), 参考价格 = reference selling price. */
export function parseProjectTab(rows: SheetRows | undefined): KbProduct[] {
  if (!rows) return [];
  const out: KbProduct[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i]!;
    const name = txt(r[1]);
    if (!name) continue;
    const costRmb = num(r[2]);
    const costRm = num(r[3]);
    const docs = txt(r[4]);
    const notes = [
      txt(r[0]) && `办理流程: ${txt(r[0])}`,
      txt(r[6]) && `加急: ${txt(r[6])}`,
      num(r[7]) !== null && `加急费用: ${num(r[7])}`,
      txt(r[8]) && `好处: ${txt(r[8])}`,
      txt(r[9]) && `参考价格(原文): ${txt(r[9])}`,
    ].filter(Boolean) as string[];
    out.push({
      name,
      currency: costRm === null && costRmb !== null ? 'RMB' : 'RM',
      referenceCost: costRm ?? costRmb,
      referencePrice: num(r[9]),
      documents: docs ? splitDocs(docs, /[+＋、]/) : [],
      processingTime: txt(r[5]) || null,
      notes,
      source: 'CX_2026.xlsx/项目',
    });
  }
  return out;
}

export const KB_REFERENCE_SHEETS = ['05_资料清单', '06_历史通告', '09_版本更新'] as const;
export interface KbSheet {
  sheet: string;
  header: string[];
  rows: string[][];
}

export function parseKnowledgeBase(sheets: Map<string, SheetRows>): {
  products: KbProduct[];
  details: KbProduct[];
  prices: KbProduct[];
  qa: KbQa[];
  rules: KbRule[];
  sheets: KbSheet[];
} {
  const products: KbProduct[] = [];
  for (const r of (sheets.get('01_原始70项') ?? []).slice(1)) {
    const name = txt(r[2]);
    if (!name) continue;
    const kbStatus = txt(r[7]);
    const origCost = num(r[5]);
    const notes = [`知识库状态: ${kbStatus || '—'}`, txt(r[8]) && `使用限制: ${txt(r[8])}`, txt(r[6]) && `原备注: ${txt(r[6])}`];
    // R14: zero / negative / blank cost keeps its original value as a note only
    if (origCost !== null && origCost <= 0) notes.push(`原本钱 RM ${origCost}（含义待核，不作成本）`);
    products.push({
      name,
      code: txt(r[0]) || undefined,
      category: txt(r[3]) || undefined,
      kbStatus,
      // R05/R06: paused services are not offered; 合规复核 is never quoted and each new order goes to the Boss
      status: kbStatus === '暂停服务' || txt(r[4]) === '暂停服务' ? 'not_offered' : kbStatus === '合规复核' ? 'compliance_review' : 'active',
      referenceCost: origCost !== null && origCost > 0 ? origCost : null,
      notes: notes.filter(Boolean) as string[],
      source: 'KB/01_原始70项',
    });
  }
  const details: KbProduct[] = [];
  for (const r of (sheets.get('02_产品知识库') ?? []).slice(1)) {
    const name = txt(r[1]);
    if (!name) continue;
    details.push({
      name,
      code: txt(r[0]) || undefined,
      processingTime: txt(r[4]) || null,
      conditions: txt(r[5]) || null,
      documents: txt(r[6]) ? splitDocs(txt(r[6]), /[、,，;；]/) : [],
      notes: [
        txt(r[2]) && `英文: ${txt(r[2])}`,
        txt(r[3]) && `期限: ${txt(r[3])}`,
        txt(r[7]) && `办理渠道: ${txt(r[7])}`,
        txt(r[8]) && `知识库确认状态: ${txt(r[8])}`,
      ].filter(Boolean) as string[],
      source: 'KB/02_产品知识库',
    });
  }
  const prices: KbProduct[] = [];
  for (const r of (sheets.get('03_价格版本') ?? []).slice(1)) {
    const name = txt(r[1]);
    const amount = num(r[2]);
    if (!name || amount === null) continue;
    prices.push({
      name,
      referencePrice: amount,
      notes: [`历史参考价 RM ${amount}（${txt(r[3])}；${txt(r[5])}${txt(r[6]) ? '；' + txt(r[6]) : ''}）`],
      source: 'KB/03_价格版本',
    });
  }
  const qa: KbQa[] = [];
  for (const r of (sheets.get('04_客户QA') ?? []).slice(1)) {
    const code = txt(r[0]);
    const question = txt(r[2]);
    const answer = txt(r[3]);
    if (!code || !question || !answer) continue;
    qa.push({ code, category: txt(r[1]), question, answer, visibility: txt(r[4]) });
  }
  const rules: KbRule[] = [];
  for (const r of (sheets.get('08_AI客服规则') ?? []).slice(1)) {
    const id = txt(r[0]);
    if (!/^R\d+/.test(id)) continue;
    rules.push({ id, rule: txt(r[1]), standard: txt(r[2]) });
  }
  const ref: KbSheet[] = [];
  for (const sheet of KB_REFERENCE_SHEETS) {
    const [head, ...body] = sheets.get(sheet) ?? [];
    if (!head) continue;
    const header = head.map((c) => txt(c));
    // a row needs its first cell; sheet 09 ends with an empty template row
    const rows = body.map((r) => header.map((_, i) => txt(r[i]))).filter((r) => r[0]);
    ref.push({ sheet, header, rows });
  }
  return { products, details, prices, qa, rules, sheets: ref };
}

export { cleanPartyName, cleanStaffName };
