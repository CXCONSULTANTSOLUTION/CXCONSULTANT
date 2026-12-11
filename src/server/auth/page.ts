import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionUser, SESSION_COOKIE, type Role, type SessionUser } from './session';

/** For server components: the logged-in user, or a redirect to /login. */
export async function requirePageUser(roles?: Role[]): Promise<SessionUser> {
  const store = await cookies();
  const user = await getSessionUser(store.get(SESSION_COOKIE)?.value);
  if (!user) redirect('/login');
  if (user.mustChangePassword) redirect('/change-password');
  if (roles && !roles.includes(user.role)) redirect('/');
  return user;
}

export async function optionalPageUser(): Promise<SessionUser | null> {
  const store = await cookies();
  return getSessionUser(store.get(SESSION_COOKIE)?.value);
}
