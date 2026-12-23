import { requirePageUser } from '@/server/auth/page';
import { getDb } from '@/server/db/client';
import { listProducts } from '@/server/services/catalog';
import { money } from '@/components/fmt';

export const dynamic = 'force-dynamic';

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requirePageUser(['boss', 'staff', 'finance']);
  const q = (await searchParams).q?.slice(0, 100) || undefined;
  const items = await listProducts(getDb(), user, q);
  return (
    <>
      <h1>产品 Products <span className="muted">· {items.length}</span></h1>
      <form className="inline"><label>搜索 Search<input name="q" defaultValue={q} /></label><button className="secondary">查看</button></form>
      <div className="tablewrap"><table>
        <thead><tr><th>产品 Product</th><th>类别</th><th>状态</th><th className="num">参考价 Reference price</th>{'referenceCost' in (items[0] ?? {}) && <th className="num">参考成本 Cost</th>}<th>办理时间</th><th>所需资料 Documents</th></tr></thead>
        <tbody>{items.map((p) => (
          <tr key={p.id}>
            <td>{p.name}</td><td>{p.category ?? ''}</td>
            <td>{p.status === 'not_offered' ? <span className="badge red">暂停 Not offered</span> : p.status === 'compliance_review' ? <span className="badge amber">合规复核 Under review</span> : <span className="badge green">可办 Active</span>}</td>
            <td className="num">{money(p.currency, p.approvedPrice ?? p.referencePrice)}</td>
            {'referenceCost' in p && <td className="num">{money(p.currency, p.referenceCost as string | null)}</td>}
            <td>{p.processingTime ?? ''}</td><td className="muted">{p.documentsTemplate.join(' + ')}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
