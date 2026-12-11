import type { DbOrTx } from '../db/client';
import { fxRates, settings } from '../db/schema';
import type { RateContext } from '../domain/orderMath';

export interface RateTable {
  defaultRate: string;
  byMonth: Map<string, string>;
  ctx(orderRate: string | null, orderDate: string): RateContext;
}

export async function loadRates(db: DbOrTx): Promise<RateTable> {
  const [s] = await db.select({ rate: settings.rmbRateDefault }).from(settings).limit(1);
  const rows = await db.select().from(fxRates);
  const byMonth = new Map(rows.map((r) => [r.month, r.rate]));
  const defaultRate = s?.rate ?? '1.65';
  return {
    defaultRate,
    byMonth,
    ctx: (orderRate, orderDate) => ({ orderRate, monthRate: byMonth.get(orderDate.slice(0, 7)), defaultRate }),
  };
}
