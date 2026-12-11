'use client';
import { send } from './client';

export function LogoutButton() {
  return (
    <button className="secondary" style={{ padding: '3px 10px' }} onClick={async () => { await send('/api/auth/logout', {}).catch(() => null); window.location.href = '/login'; }}>
      退出 Log out
    </button>
  );
}
