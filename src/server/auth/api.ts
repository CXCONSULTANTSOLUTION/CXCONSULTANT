import { assertSameOrigin, errorResponse, forbidden, HttpError, newRequestId, readCookie, unauthorized } from '../http';
import { getSessionUser, SESSION_COOKIE, type Role, type SessionUser } from './session';

export interface ApiContext {
  req: Request;
  user: SessionUser;
  requestId: string;
  params: Record<string, string>;
}

interface Options {
  /** roles allowed; omit = any logged-in user */
  roles?: Role[];
  /** allow users who still must change their password (only the change-password endpoint) */
  allowMustChange?: boolean;
}

type RouteCtx = { params: Promise<Record<string, string>> };

/**
 * Every API route goes through this wrapper: request id, CSRF check on writes,
 * session check, role check, and safe error responses.
 */
export function api(opts: Options, fn: (ctx: ApiContext) => Promise<Response>) {
  return async (req: Request, routeCtx?: RouteCtx): Promise<Response> => {
    const requestId = newRequestId();
    try {
      if (!['GET', 'HEAD'].includes(req.method)) assertSameOrigin(req);
      const user = await getSessionUser(readCookie(req, SESSION_COOKIE));
      if (!user) throw unauthorized();
      if (user.mustChangePassword && !opts.allowMustChange) throw new HttpError(403, '请先修改密码 Please change your password first');
      if (opts.roles && !opts.roles.includes(user.role)) throw forbidden();
      const params = routeCtx ? await routeCtx.params : {};
      const res = await fn({ req, user, requestId, params });
      res.headers.set('x-request-id', requestId);
      return res;
    } catch (err) {
      return errorResponse(err, requestId);
    }
  };
}

/** Public endpoints (login, password reset, health): CSRF check on writes, no session. */
export function publicApi(fn: (ctx: { req: Request; requestId: string }) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const requestId = newRequestId();
    try {
      if (!['GET', 'HEAD'].includes(req.method)) assertSameOrigin(req);
      const res = await fn({ req, requestId });
      res.headers.set('x-request-id', requestId);
      return res;
    } catch (err) {
      return errorResponse(err, requestId);
    }
  };
}

export const CAN_SEE_COST: ReadonlySet<Role> = new Set(['boss', 'finance']);
export const canSeeCost = (u: Pick<SessionUser, 'role'>) => CAN_SEE_COST.has(u.role);
