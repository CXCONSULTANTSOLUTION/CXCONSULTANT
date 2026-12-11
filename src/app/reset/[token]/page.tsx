'use client';
import { use, useState } from 'react';
import { send } from '@/components/client';

export default function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <div className="auth card"><h1>密码已设置 Password set</h1><a href="/login">去登录 Log in</a></div>;
  return (
    <div className="auth card">
      <h1>设置密码 Set your password</h1>
      <p className="muted">至少 10 位，包含字母和数字。At least 10 characters with letters and digits.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (f.get('newPassword') !== f.get('confirm')) return setErr('两次密码不一致 Passwords do not match');
          try { await send('/api/auth/reset', { token, newPassword: f.get('newPassword') }); setDone(true); } catch (x) { setErr((x as Error).message); }
        }}
      >
        <label>新密码 New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={10} /></label>
        <label>再输入一次 Confirm<input name="confirm" type="password" autoComplete="new-password" required /></label>
        {err && <div className="error">{err}</div>}
        <button>保存 Save</button>
      </form>
    </div>
  );
}
