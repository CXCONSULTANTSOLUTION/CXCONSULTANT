import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listPriceList } from '@/server/services/catalog';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

type Row = Awaited<ReturnType<typeof listPriceList>>[number];

export default async function PricesPage() {
  await requirePageUser(['boss', 'staff', 'finance']);
  const rows = await listPriceList(getDb());
  const sections: { currency: 'RM' | 'RMB'; label: string }[] = [
    { currency: 'RM', label: '马币 RM' },
    { currency: 'RMB', label: '人民币 RMB' },
  ];
  return (
    <>
      <h1>价目表 Price list <span className="muted">· {rows.length}</span></h1>
      <p className="muted">
        可办项目的客户报价；标「参考 Ref」的为历史参考价，最终以正式报价为准。 Customer quotes for active services; rows marked 参考 Ref are indicative only.
      </p>
      {sections.map(({ currency, label }) => {
        const list = rows.filter((r) => r.currency === currency);
        if (!list.length) return null;
        const byCat = new Map<string, Row[]>();
        for (const r of list) {
          const k = r.category || '其他 Other';
          (byCat.get(k) ?? byCat.set(k, []).get(k)!).push(r);
        }
        return (
          <section key={currency}>
            <h2>{label} <span className="muted">· {list.length}</span></h2>
            {[...byCat.entries()].map(([cat, items]) => (
              <div key={cat}>
                <h3 className="muted" style={{ margin: '14px 0 4px' }}>{cat}</h3>
                <div className="tablewrap"><table>
                  <thead><tr><th>项目 Service</th><th className="num">价格 Price</th><th>办理时间 Time</th><th>条件 Conditions</th></tr></thead>
                  <tbody>{items.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td className="num">
                        {money(p.currency, p.approvedPrice ?? p.referencePrice)}
                        {!p.approvedPrice && p.referencePrice ? <span className="badge grey" style={{ marginLeft: 4 }}>参考 Ref</span> : null}
                      </td>
                      <td>{p.processingTime ?? ''}</td>
                      <td className="muted">{p.conditions ?? ''}</td>
                    </tr>
                  ))}</tbody>
                </table></div>
              </div>
            ))}
          </section>
        );
      })}
      {rows.length === 0 && <div className="card muted">还没有可报价的项目 No priced services yet</div>}
    </>
  );
}
