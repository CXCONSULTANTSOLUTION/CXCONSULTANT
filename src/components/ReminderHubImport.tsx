'use client';
import { useState } from 'react';
import { send } from './client';

type Item = { line: number; name: string; last4: string | null; project: string; submitAt: string; action: 'already' | 'match' | 'new'; customer: 'existing' | 'new'; orderNo: string | null; note: string };
type Result = { apply: boolean; rows: number; errors: string[]; counts: { already: number; match: number; new: number; newCustomers: number; payments: number }; plan: Item[] };

const LABEL = { already: ['已导入过', 't-green'], match: ['对上现有订单', 't-blue'], new: ['新建订单', 't-amber'] } as const;

export function ReminderHubImport() {
  const [csv, setCsv] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (apply: boolean) => {
    if (!csv) return;
    if (apply && !confirm('确定导入？导入的收款不能删除，只能冲销。Import now?')) return;
    setBusy(true); setErr('');
    try { setRes(await send<Result>('/api/import/reminder-hub', { csv, apply })); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="card">
        <ol style={{ marginTop: 0 }}>
          <li>在旧的 Reminder Hub 登录，筛选选「全部」，按「导出 CSV」。In the old Reminder Hub choose "全部" and press Export CSV.</li>
          <li>在这里选那个文件，先按「预览」看会做什么。Choose the file here and press Preview.</li>
          <li>没问题再按「导入」。Then press Import.</li>
        </ol>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); void go(false); }}>
          <label>Reminder Hub CSV<input type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; setRes(null); if (f) { setName(f.name); setCsv(await f.text()); } }} /></label>
          <button disabled={!csv || busy}>{busy ? '…' : '预览 Preview'}</button>
          {res && !res.apply && res.counts.new + res.counts.match > 0 && <button type="button" className="secondary" disabled={busy} onClick={() => go(true)}>导入 Import {name}</button>}
        </form>
        {err && <div className="error">{err}</div>}
      </div>
      {res && (
        <>
          <div className="rh-status" style={{ marginBottom: 16 }}>
            <div className="rh-stats" style={{ gridTemplateColumns: 'repeat(5,minmax(0,1fr))' }}>
              <div className="rh-stat"><span className="rh-num">{res.rows}</span><span className="rh-lbl">行 Rows</span></div>
              <div className="rh-stat"><span className="rh-num">{res.counts.match}</span><span className="rh-lbl">对上现有订单 Matched</span></div>
              <div className="rh-stat"><span className="rh-num">{res.counts.new}</span><span className="rh-lbl">新建订单 New orders</span></div>
              <div className="rh-stat"><span className="rh-num">{res.counts.newCustomers}</span><span className="rh-lbl">新客户 New customers</span></div>
              <div className="rh-stat"><span className="rh-num">{res.counts.already}</span><span className="rh-lbl">已导入过 Already</span></div>
            </div>
            <div className="rh-next">{res.apply ? <b>✅ 已导入 Imported · {res.counts.payments} 笔收款 payments (IMP- 收据)</b> : <span>这是预览，还没有改任何东西 Preview only — nothing changed yet · 会记录 {res.counts.payments} 笔收款</span>}</div>
          </div>
          {res.errors.length > 0 && <div className="card error">{res.errors.map((e) => <div key={e}>{e}</div>)}</div>}
          <div className="tablewrap"><table>
            <thead><tr><th>行</th><th>提交时间</th><th>姓名</th><th>护照</th><th>项目</th><th>结果</th><th>订单</th><th>说明</th></tr></thead>
            <tbody>{res.plan.map((p) => (
              <tr key={p.line}>
                <td>{p.line}</td><td className="nowrap">{p.submitAt}</td><td>{p.name}{p.customer === 'new' && <span className="badge amber" style={{ marginLeft: 4 }}>新客户</span>}</td>
                <td>{p.last4 ? `••••${p.last4}` : ''}</td><td className="prod">{p.project}</td>
                <td><span className={`rh-tag ${LABEL[p.action][1]}`}>{LABEL[p.action][0]}</span></td><td className="nowrap">{p.orderNo ?? ''}</td><td>{p.note}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </>
  );
}
