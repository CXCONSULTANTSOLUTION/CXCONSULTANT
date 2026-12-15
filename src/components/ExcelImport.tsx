'use client';
import { useState } from 'react';

type Res = {
  files: string[]; seconds: number; nameMapAdded: number; warnings: string[]; nameMapCsv: string;
  countCheck: { source: string; sheetRows: number; inDatabase: number; ok: boolean }[];
  totals: { source: string; currency: string; cases: number; sheetProfit: string; appProfit: string }[];
  newAccounts: { username: string; name: string; role: string; tempPassword: string }[];
};

export function ExcelImport() {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState<Res | null>(null);
  const run = async () => {
    if (!files.length || !confirm('开始导入？可以重复导入，不会重复建单。Start the import?')) return;
    setBusy(true); setErr(''); setRes(null);
    try {
      const fd = new FormData();
      for (const f of files) fd.append('files', f);
      const r = await fetch('/api/import/excel', { method: 'POST', body: fd, credentials: 'same-origin' });
      const data = (await r.json()) as Res & { error?: string };
      if (!r.ok) throw new Error(data.error ?? `Error ${r.status}`);
      setRes(data);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="card">
        <ol style={{ marginTop: 0 }}>
          <li>一起选这些文件 Choose together：<b>CX_2026.xlsx</b>、<b>CX_SOLUTION_签证业务中央知识库_V1.2.xlsx</b>、<b>客户数据_….xls</b>（可以多个）。</li>
          <li>第二次导入时，可以把改过的 <b>name_map.csv</b> 一起选上。On later runs, add your edited name_map.csv.</li>
          <li>按「导入」，大约 1–3 分钟，不要关页面。Takes 1–3 minutes.</li>
        </ol>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <label>文件 Files<input type="file" multiple accept=".xlsx,.xls,.csv" onChange={(e) => setFiles([...(e.target.files ?? [])])} /></label>
          <button disabled={!files.length || busy}>{busy ? '导入中… Importing…' : '导入 Import'}</button>
        </form>
        {files.length > 0 && <div className="muted">{files.map((f) => f.name).join(' · ')}</div>}
        {err && <div className="error">{err}</div>}
      </div>
      {res && (
        <>
          <div className="rh-status"><div className="rh-next"><b>✅ 导入完成 Done in {res.seconds}s</b> · {res.files.join(' · ')}</div></div>
          {res.newAccounts.length > 0 && (
            <div className="card" style={{ borderColor: 'var(--coral)', borderWidth: 2 }}>
              <b>新建了员工账号，临时密码只显示这一次 New staff accounts — temporary passwords shown once:</b>
              <table><tbody>{res.newAccounts.map((a) => <tr key={a.username}><td>{a.name}</td><td>{a.username}</td><td><code style={{ userSelect: 'all' }}>{a.tempPassword}</code></td></tr>)}</tbody></table>
              <div className="muted">发给员工，他们第一次登录要改密码。Give these out; they must change them at first login.</div>
            </div>
          )}
          <h2>核对 Check</h2>
          <div className="tablewrap"><table>
            <thead><tr><th>来源 Source</th><th className="num">表里行数</th><th className="num">系统里</th><th /></tr></thead>
            <tbody>{res.countCheck.map((c) => <tr key={c.source}><td>{c.source}</td><td className="num">{c.sheetRows}</td><td className="num">{c.inDatabase}</td><td>{c.ok ? <span className="badge green">OK</span> : <span className="badge red">不一致</span>}</td></tr>)}</tbody>
          </table></div>
          {res.warnings.length > 0 && <div className="card warn">{res.warnings.map((w) => <div key={w}>⚠️ {w}</div>)}</div>}
          <p>
            {res.nameMapAdded > 0 && <span className="warn">有 {res.nameMapAdded} 个新名字，下载 name_map.csv 检查拼写（maps_to 栏），改好再一起导入一次。 </span>}
            {res.nameMapCsv && <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(res.nameMapCsv)}`} download="name_map.csv">下载 name_map.csv</a>}
            {' · '}<a href="/review">看导入核对 See import review →</a>
          </p>
        </>
      )}
    </>
  );
}
