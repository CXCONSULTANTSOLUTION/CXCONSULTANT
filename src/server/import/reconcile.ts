/**
 * Reconciliation: per source × month × currency, compare what the old sheet / current system
 * reported with what the app calculates. RM and RMB are reported separately, never combined.
 */
import { d, Decimal } from '../domain/money';
import { orderProfit } from '../domain/orderMath';
import type { SourceOrder } from './sources';

export interface ReconLine {
  source: string;
  month: string;
  currency: 'RM' | 'RMB';
  cases: number;
  cancelled: number;
  sheetSell: string;
  appSell: string;
  appTotal: string;
  sheetCost: string;
  appCost: string;
  sheetProfit: string;
  appProfit: string;
  profitDiff: string;
  appReceived: string;
  appOwed: string;
}

export interface ReconDiff {
  importKey: string;
  source: string;
  sheet: string;
  row: number;
  currency: 'RM' | 'RMB';
  sheetProfit: string | null;
  appProfit: string;
  diff: string;
  reasons: string[];
}

export interface Reconciliation {
  lines: ReconLine[];
  totals: { source: string; currency: 'RM' | 'RMB'; cases: number; sheetProfit: string; appProfit: string }[];
  diffs: ReconDiff[];
  reasonCounts: Record<string, number>;
  countCheck: { source: string; sheetRows: number; inDatabase: number; ok: boolean }[];
}

export const REASON_LABELS: Record<string, string> = {
  cancelled: '已取消：App 利润为 0 Cancelled order: app profit is 0',
  extra_fee: 'Extra Fee 计入订单总额 Extra fee counted in the order total (old figure ignored it)',
  share_deducted: '已扣代理分成 Agent profit share deducted (current system does not deduct it)',
  adj_cost: 'Adj Cost 从订单总额扣除 Adj Cost deducted from the order total (as in the sheet\'s BALANCE)',
  sell_from_sheet: 'Sell Price 空白，用了卖价 Sell Price blank, used 卖价',
  sheet_sell_differs: '卖价与 Sell Price 不同 Typed 卖价 differs from Sell Price',
  no_sheet_profit: '原表没有利润 Sheet has no profit figure',
  no_cost: '没有填成本：整笔售价算作利润，请补成本 No cost entered: whole price counts as profit, please fill in the cost',
  other: '其他（请核对）Other (please check)',
};

function appValues(o: SourceOrder) {
  const extra = d(o.extra).minus(o.adjCost);
  const total = d(o.sell).plus(extra);
  const cost = d(o.cost);
  const profit = d(orderProfit({ currency: o.currency, sellPrice: o.sell, extraFee: extra, cost, profitShare: o.share, cancelled: o.cancelled }));
  let received = d(o.deposit > 0 ? o.deposit : 0);
  if (o.payDate) {
    const bal = total.minus(o.deposit);
    if (bal.greaterThan(0)) received = received.plus(bal);
  }
  const owed = o.cancelled ? d(0) : total.minus(received);
  return { total, cost, profit, received, owed };
}

function explain(o: SourceOrder, appProfit: Decimal): string[] {
  const reasons: string[] = [];
  const noCost = !o.cancelled && o.cost === 0 && o.sell + o.extra > 0;
  if (o.sys.profit === null) return noCost ? ['no_sheet_profit', 'no_cost'] : ['no_sheet_profit'];
  if (noCost) reasons.push('no_cost');
  if (o.cancelled) reasons.push('cancelled');
  const sysSell = o.sys.sell ?? o.sell;
  // the old figure ignored the extra fee when its 卖价 equals Sell Price (or always, in the current system)
  if (o.extra !== 0 && (o.source === 'export' || Math.abs(sysSell - o.sell) < 0.005)) reasons.push('extra_fee');
  if (o.source === 'export' && o.share !== 0) reasons.push('share_deducted');
  if (o.adjCost !== 0) reasons.push('adj_cost');
  if (o.flags.includes('sell_from_卖价')) reasons.push('sell_from_sheet');
  else if (o.source === 'cx2026' && o.sys.sell !== null && Math.abs(o.sys.sell - o.sell) > 0.005 && Math.abs(o.sys.sell - (o.sell + o.extra)) > 0.005) {
    reasons.push('sheet_sell_differs');
  }
  // check that the listed reasons account for the whole difference
  let expected = d(o.sys.profit);
  if (reasons.includes('cancelled')) expected = d(0);
  else {
    if (reasons.includes('extra_fee')) expected = expected.plus(o.extra);
    if (reasons.includes('share_deducted')) expected = expected.minus(o.share);
    if (reasons.includes('adj_cost')) expected = expected.minus(o.adjCost);
    if (reasons.includes('sheet_sell_differs') || reasons.includes('sell_from_sheet')) expected = expected.minus(sysSell).plus(o.sell);
  }
  if (expected.minus(appProfit).abs().greaterThan(0.01)) reasons.push('other');
  return reasons;
}

export function reconcile(sourceOrders: SourceOrder[], inDb: Record<string, number>): Reconciliation {
  type Acc = { cases: number; cancelled: number; sheetSell: Decimal; appSell: Decimal; appTotal: Decimal; sheetCost: Decimal; appCost: Decimal; sheetProfit: Decimal; appProfit: Decimal; received: Decimal; owed: Decimal };
  const acc = new Map<string, Acc>();
  const diffs: ReconDiff[] = [];
  const reasonCounts: Record<string, number> = {};
  for (const o of sourceOrders) {
    const month = o.orderDate.slice(0, 7);
    const key = `${o.source}|${month}|${o.currency}`;
    let a = acc.get(key);
    if (!a) {
      const z = () => new Decimal(0);
      acc.set(key, (a = { cases: 0, cancelled: 0, sheetSell: z(), appSell: z(), appTotal: z(), sheetCost: z(), appCost: z(), sheetProfit: z(), appProfit: z(), received: z(), owed: z() }));
    }
    const v = appValues(o);
    a.cases++;
    if (o.cancelled) a.cancelled++;
    a.sheetSell = a.sheetSell.plus(o.sys.sell ?? 0);
    a.appSell = a.appSell.plus(o.sell);
    a.appTotal = a.appTotal.plus(v.total);
    a.sheetCost = a.sheetCost.plus(o.sys.cost ?? 0);
    a.appCost = a.appCost.plus(v.cost);
    a.sheetProfit = a.sheetProfit.plus(o.sys.profit ?? 0);
    a.appProfit = a.appProfit.plus(v.profit);
    a.received = a.received.plus(v.received);
    a.owed = a.owed.plus(v.owed);
    const sheetProfit = o.sys.profit === null ? null : d(o.sys.profit);
    if (sheetProfit === null || sheetProfit.minus(v.profit).abs().greaterThan(0.005)) {
      const reasons = explain(o, v.profit);
      for (const r of reasons) reasonCounts[r] = (reasonCounts[r] ?? 0) + 1;
      diffs.push({
        importKey: o.importKey,
        source: o.source,
        sheet: o.sheet,
        row: o.rowNo,
        currency: o.currency,
        sheetProfit: sheetProfit?.toFixed(2) ?? null,
        appProfit: v.profit.toFixed(2),
        diff: sheetProfit === null ? '' : v.profit.minus(sheetProfit).toFixed(2),
        reasons,
      });
    }
  }
  const lines: ReconLine[] = [...acc.entries()]
    .map(([k, a]) => {
      const [source, month, currency] = k.split('|') as [string, string, 'RM' | 'RMB'];
      return {
        source,
        month,
        currency,
        cases: a.cases,
        cancelled: a.cancelled,
        sheetSell: a.sheetSell.toFixed(2),
        appSell: a.appSell.toFixed(2),
        appTotal: a.appTotal.toFixed(2),
        sheetCost: a.sheetCost.toFixed(2),
        appCost: a.appCost.toFixed(2),
        sheetProfit: a.sheetProfit.toFixed(2),
        appProfit: a.appProfit.toFixed(2),
        profitDiff: a.appProfit.minus(a.sheetProfit).toFixed(2),
        appReceived: a.received.toFixed(2),
        appOwed: a.owed.toFixed(2),
      };
    })
    .sort((x, y) => x.source.localeCompare(y.source) || x.month.localeCompare(y.month) || x.currency.localeCompare(y.currency));
  const totalsMap = new Map<string, { cases: number; sheet: Decimal; app: Decimal }>();
  for (const l of lines) {
    const k = `${l.source}|${l.currency}`;
    const t = totalsMap.get(k) ?? { cases: 0, sheet: new Decimal(0), app: new Decimal(0) };
    t.cases += l.cases;
    t.sheet = t.sheet.plus(l.sheetProfit);
    t.app = t.app.plus(l.appProfit);
    totalsMap.set(k, t);
  }
  const totals = [...totalsMap.entries()].map(([k, t]) => {
    const [source, currency] = k.split('|') as [string, 'RM' | 'RMB'];
    return { source, currency, cases: t.cases, sheetProfit: t.sheet.toFixed(2), appProfit: t.app.toFixed(2) };
  });
  const bySource = new Map<string, number>();
  for (const o of sourceOrders) bySource.set(o.source, (bySource.get(o.source) ?? 0) + 1);
  const countCheck = [...bySource.entries()].map(([source, n]) => ({ source, sheetRows: n, inDatabase: inDb[source] ?? 0, ok: n === (inDb[source] ?? 0) }));
  return { lines, totals, diffs, reasonCounts, countCheck };
}
