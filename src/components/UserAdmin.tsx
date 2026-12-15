'use client';
import { useState } from 'react';
import { send } from './client';

type U = { id: number; name: string; username: string; role: string; staffName: string | null; agentId: number | null; active: boolean; mustChangePassword: boolean; lastLoginAt: string | null };

export function UserAdmin({ users, meId, agents }: { users: U[]; meId: number; agents: { id: number; name: string }[] }) {
  const [role, setRole] = useState('staff');
  const agentName = (id: number | null) => agents.find((a) => a.id === id)?.name ?? '';
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (fn: () => Promise<string>) => { try { setMsg({ ok: true, text: await fn() }); } catch (x) { setMsg({ ok: false, text: (x as Error).message }); } };
  return (
    <>
      {msg && <div className={`card ${msg.ok ? 'ok' : 'error'}`} style={{ whiteSpace: 'pre-wrap', userSelect: 'all' }}>{msg.text}</div>}
      <div className="tablewrap"><table>
        <thead><tr><th>名字</th><th>用户名 Username</th><th>角色 Role</th><th>对接人 / 代理 Staff / Agent</th><th>状态</th><th>最近登录</th><th /></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}>
            <td>{u.name}</td><td>{u.username}</td><td>{u.role}</td><td>{u.role === 'agent' ? `代理 ${agentName(u.agentId)}` : (u.staffName ?? '')}</td>
            <td>{u.active ? (u.mustChangePassword ? <span className="badge">待改密码 Must change password</span> : <span className="badge green">正常 Active</span>) : <span className="badge grey">停用 Off</span>}</td>
            <td>{u.lastLoginAt ?? '—'}</td>
            <td style={{ whiteSpace: 'nowrap' }}>
              <button className="secondary" onClick={() => act(async () => { const r = await send<{ link: string }>(`/api/users/${u.id}/reset-link`, {}); return `重设密码链接（24 小时有效，只显示一次）Reset link, valid 24h, shown once:\n${location.origin}${r.link.replace(/^https?:\/\/[^/]+/, '')}`; })}>重设链接 Reset link</button>{' '}
              {u.id !== meId && <button className="secondary" onClick={() => act(async () => { await send(`/api/users/${u.id}`, { active: !u.active }, 'PATCH'); setTimeout(() => location.reload(), 500); return '已更新 Updated'; })}>{u.active ? '停用 Turn off' : '启用 Turn on'}</button>}
            </td>
          </tr>
        ))}</tbody>
      </table></div>
      <h2>新账号 New account</h2>
      <form className="inline card" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); act(async () => {
        const r = await send<{ tempPassword: string; user: { username: string } }>('/api/users', { name: f.get('name'), username: f.get('username'), role, staffName: role === 'agent' ? undefined : f.get('staffName') || undefined, agentId: role === 'agent' ? Number(f.get('agentId')) : undefined });
        return `账号已建 Account created: ${r.user.username}\n临时密码 Temporary password (shown once): ${r.tempPassword}\n第一次登录需要改密码 They must change it at first login.`;
      }); }}>
        <label>名字 Name<input name="name" required /></label>
        <label>用户名 Username<input name="username" required /></label>
        <label>角色 Role<select name="role" value={role} onChange={(e) => setRole(e.target.value)}><option value="staff">员工 Staff</option><option value="finance">财务 Finance</option><option value="boss">老板 Boss</option><option value="agent">代理 Agent（只看自己的分成）</option></select></label>
        {role === 'agent'
          ? <label>哪个代理 Which agent<select name="agentId" required>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          : <label>对接人名字 Staff name<input name="staffName" placeholder="静香" /></label>}
        <button>建立 Create</button>
      </form>
    </>
  );
}
