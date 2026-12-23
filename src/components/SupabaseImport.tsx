'use client';
import { useState } from 'react';

type Dup = { importKey: string; no: string; customer: string; product: string; orderDate: string; sell: string; currency: string; existingOrderNo: string; existingOrderDate: string };
type Plan = {
  customers?: { rows: number; deleted: number; updates: number; news: number; nameMismatch: number; sampleMismatch: string[]; missingColumns: string[]; possibleDuplicates: Dup[] };
  projects?: { rows: number; deleted: number; matched: number; news: number; rmb: number };
  finance?: { rows: number; deleted: number; expenses: number; unpaid: number; skippedProfitSide: number; skippedOther: number; already: number; byCategory: Record<string, number>; skippedList: string[] };
  claims?: { rows: number; deleted: number; claims: number; already: number; skipped: number };
};
type Res = { apply: boolean; plan: Plan; customers: { created?: number; updated?: number; linkedCustomers?: number; paymentsAdded?: number; seconds?: number }; warnings: string[]; files: string[] };
const rm = (n: number) => `RM ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function SupabaseImport() {
  const [files, setFiles] = useState<File[]>([]);
  const [res, setRes] = useState<Res | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [anyway, setAnyway] = useState<string[]>([]);
  const go = async (apply: boolean) => {
    if (!files.length) return;
    if (apply && !confirm('确定导入？可以重复导入，不会重复建。Import now?')) return;
    setBusy(true); setErr('');
    try {
      const fd = new FormData();
      for (const f of files) fd.append('files', f);
      fd.append('apply', apply ? '1' : '0');
      for (const k of anyway) fd.append('importAnyway', k);
      const r = await fetch('/api/import/supabase', { method: 'POST', body: fd, credentials: 'same-origin' });
      const data = (await r.json()) as Res & { error?: string };
      if (!r.ok) throw new Error(data.error ?? `Error ${r.status}`);
      setRes(data);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const p = res?.plan;
  return (
    <>
      <div className="card">
        <ol style={{ marginTop: 0 }}>
          <li>Supabase → <b>Table Editor</b> → 打开表 → 右上 <b>Export → Export as CSV</b>：<b>customers</b>、<b>projects</b>、<b>finance</b>、<b>claims</b>。</li>
          <li><b>customers</b> 先用 Excel 把 passport 栏改成只留后 4 位（或删掉这栏）。Mask the passport column first.</li>
          <li>文件名要以表名开头（例如 customers_rows.csv）。一起选上，先按「预览」。</li>
        </ol>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); void go(false); }}>
          <label>CSV 文件 Files<input type="file" multiple accept=".csv,text/csv" onChange={(e) => { setRes(null); setAnyway([]); setFiles([...(e.target.files ?? [])]); }} /></label>
          <button disabled={!files.length || busy}>{busy ? '…' : '预览 Preview'}</button>
          {res && !res.apply && <button type="button" className="secondary" disabled={busy} onClick={() => go(true)}>导入 Import</button>}
        </form>
        {files.length > 0 && <div className="muted">{files.map((f) => f.name).join(' · ')}</div>}
        {err && <div className="error">{err}</div>}
      </div>
      {res && (
        <>
          <div className="rh-status"><div className="rh-next">{res.apply ? <b>✅ 已导入 Imported{res.customers.seconds !== undefined ? ` · 订单 新建 ${res.customers.created} / 更新 ${res.customers.updated} · 补收款 payments added ${res.customers.paymentsAdded ?? 0}` : ''}</b> : <b>这是预览，还没有改任何东西 Preview only — nothing changed yet</b>}</div></div>
          {res.warnings.map((w) => <div key={w} className="card warn">⚠️ {w}</div>)}
          {p?.customers && (
            <>
              <h2>客户和订单 customers.csv</h2>
              <div className="tablewrap"><table><tbody>
                <tr><td>行数 Rows</td><td className="num">{p.customers.rows}</td></tr>
                <tr><td>已删除，不导入 Deleted, skipped</td><td className="num">{p.customers.deleted}</td></tr>
                <tr><td>系统里已有（同一个 NO）→ 更新 Already in the app → update</td><td className="num">{p.customers.updates}</td></tr>
                <tr><td>新的订单 New orders</td><td className="num"><b>{p.customers.news}</b></td></tr>
                <tr><td>号码一样但名字不一样 Same NO, different name</td><td className="num">{p.customers.nameMismatch > 0 ? <span className="out">{p.customers.nameMismatch}</span> : 0}</td></tr>
              </tbody></table></div>
              {p.customers.sampleMismatch.length > 0 && <div className="muted">{p.customers.sampleMismatch.join(' · ')}</div>}
              {p.customers.possibleDuplicates.length > 0 && (
                <div className="card warn">
                  <b>⚠️ {p.customers.possibleDuplicates.length} 张单可能已经在系统里，不会导入。不是同一单才打勾。These look like orders already in the app and are left out. Tick only the ones that are different orders.</b>
                  <div className="tablewrap"><table><thead><tr><th>照样导入 Import</th><th>NO</th><th>客户 Customer</th><th>项目 Service</th><th>日期 Date</th><th className="num">卖价 Price</th><th>系统里的单 In the app</th></tr></thead><tbody>
                    {p.customers.possibleDuplicates.map((x) => (
                      <tr key={x.importKey}>
                        <td><input type="checkbox" aria-label={`照样导入 Import NO ${x.no}`} disabled={res.apply} checked={anyway.includes(x.importKey)} onChange={(e) => setAnyway(e.target.checked ? [...anyway, x.importKey] : anyway.filter((k) => k !== x.importKey))} /></td>
                        <td>{x.no}</td><td>{x.customer}</td><td>{x.product}</td><td>{x.orderDate}</td><td className="num">{x.currency} {x.sell}</td><td>{x.existingOrderNo} · {x.existingOrderDate}</td>
                      </tr>
                    ))}
                  </tbody></table></div>
                </div>
              )}
              {p.customers.missingColumns.length > 0 && <div className="warn">缺少栏位 Missing columns: {p.customers.missingColumns.join(', ')}</div>}
              <p className="muted">在系统里改过的订单不会被覆盖；只存护照后 4 位。Orders edited in the app are kept; only passport last 4 is stored.</p>
            </>
          )}
          {p?.projects && (
            <>
              <h2>项目价格 projects.csv</h2>
              <p>{p.projects.rows} 行 · 已删除 {p.projects.deleted} · 对上现有产品 <b>{p.projects.matched}</b> · 新产品 <b>{p.projects.news}</b> · 人民币本钱 {p.projects.rmb}（负数 = RMB）</p>
            </>
          )}
          {p?.finance && (
            <>
              <h2>财务 finance.csv</h2>
              <p>{p.finance.rows} 行 · 已删除 {p.finance.deleted} · 记成开销 <b>{p.finance.expenses}</b> · 未付 → 提醒 {p.finance.unpaid} · 已导入过 {p.finance.already} · <span className="warn">没导入 {p.finance.skippedProfitSide + p.finance.skippedOther}</span></p>
              {Object.keys(p.finance.byCategory).length > 0 && (
                <div className="tablewrap"><table><thead><tr><th>分类 Category</th><th className="num">金额</th></tr></thead><tbody>
                  {Object.entries(p.finance.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{rm(v)}</td></tr>)}
                </tbody></table></div>
              )}
              {p.finance.skippedList.length > 0 && (
                <details style={{ marginTop: 8 }}><summary>没导入的（代理分成、本钱已经算在订单利润里，避免重复）Not imported ({p.finance.skippedList.length})</summary>
                  <ul>{p.finance.skippedList.map((x) => <li key={x}>{x}</li>)}</ul>
                </details>
              )}
              <p className="muted">财务表没有币种，按 RM 记。Finance has no currency column; recorded as RM.</p>
            </>
          )}
          {p?.claims && (
            <>
              <h2>报销 claims.csv</h2>
              <p>{p.claims.rows} 行 · 已删除 {p.claims.deleted} · 记成开销「报销 Claims」<b>{p.claims.claims}</b> · 已导入过 {p.claims.already} · 金额不对 {p.claims.skipped}</p>
            </>
          )}
        </>
      )}
    </>
  );
}
