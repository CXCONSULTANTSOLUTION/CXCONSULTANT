import { z } from 'zod';
import { api } from '@/server/auth/api';
import { csvResponse } from '@/server/csv';
import { getDb } from '@/server/db/client';
import { orderView } from '@/server/dto/views';
import { json } from '@/server/http';
import { REVIEW_LISTS, reviewList, reviewListAll, type ReviewListKey } from '@/server/services/reports';

export const GET = api({ roles: ['boss', 'finance'] }, async ({ req, user, params }) => {
  const key = z.enum(Object.keys(REVIEW_LISTS) as [ReviewListKey, ...ReviewListKey[]]).parse(params.key);
  const sp = new URL(req.url).searchParams;
  const db = getDb();
  if (sp.get('format') === 'csv') {
    const rows = await reviewListAll(db, user, key);
    return csvResponse(`review_${key}.csv`, ['order_no', 'date', 'customer', 'product', 'staff', 'agent', 'currency', 'sell', 'extra', 'cost', 'share', 'profit', 'balance', 'source'], rows.map((o) => [o.orderNo, o.orderDate, o.customerName, o.productName, o.staffName, o.agentName, o.currency, o.sellPrice, o.extraFee, o.cost, o.profitShare, o.profit, o.balance, o.source]));
  }
  const page = z.coerce.number().int().min(1).default(1).parse(sp.get('page') ?? undefined);
  const rows = await reviewList(db, user, key, page);
  return json({ key, label: REVIEW_LISTS[key].label, page, items: rows.map((o) => orderView(o, user.role)) });
});
