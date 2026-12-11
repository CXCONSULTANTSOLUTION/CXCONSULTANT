'use client';
import { useState } from 'react';
import { send } from '@/components/client';

export default function ChangePasswordPage() {
  const [err, setErr] = useState('');
  return (
    <div className="auth card">
      <h1>修改密码 Change password</h1>
      <p className="muted">至少 10 位，包含字母和数字。At least 10 characters with letters and digits.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          if (f.get('newPassword') !== f.get('confirm')) return setErr('两次密码不一致 Passwords do not match');
          try {
            await send('/api/auth/change-password', { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') });
            window.location.href = '/';
          } catch (x) { setErr((x as Error).message); }
        }}
      >
        <label>当前密码 Current password<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
        <label>新密码 New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={10} /></label>
        <label>再输入一次 Confirm<input name="confirm" type="password" autoComplete="new-password" required /></label>
        {err && <div className="error">{err}</div>}
        <button>保存 Save</button>
      </form>
    </div>
  );
}
