'use client';
import { useState } from 'react';
import { send } from '@/components/client';

export default function LoginPage() {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="auth card">
      <h1>CX Solutions 登录 Log in</h1>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true); setErr('');
          try {
            const r = await send<{ mustChangePassword: boolean }>('/api/auth/login', { username: f.get('username'), password: f.get('password') });
            window.location.href = r.mustChangePassword ? '/change-password' : '/';
          } catch (x) { setErr((x as Error).message); setBusy(false); }
        }}
      >
        <label>用户名 Username<input name="username" autoComplete="username" required autoFocus /></label>
        <label>密码 Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {err && <div className="error">{err}</div>}
        <button disabled={busy}>登录 Log in</button>
      </form>
    </div>
  );
}
