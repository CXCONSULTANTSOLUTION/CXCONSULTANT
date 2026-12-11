import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const unauthorized = () => new HttpError(401, '请先登录 Please log in');
export const forbidden = () => new HttpError(403, '没有权限 Not allowed');
export const notFound = () => new HttpError(404, '找不到 Not found');

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function newRequestId(): string {
  return randomUUID();
}

export function errorResponse(err: unknown, requestId: string): Response {
  if (err instanceof HttpError) {
    return json({ error: err.message, details: err.details, requestId }, { status: err.status, headers: { 'x-request-id': requestId } });
  }
  if (err instanceof ZodError) {
    return json(
      { error: '输入有误 Invalid input', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })), requestId },
      { status: 400, headers: { 'x-request-id': requestId } },
    );
  }
  // never leak internals; log with the request id so it can be found
  console.error(`[error] request=${requestId}`, err);
  return json({ error: '服务器错误 Server error', requestId }, { status: 500, headers: { 'x-request-id': requestId } });
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  return req.headers.get('x-real-ip') ?? 'unknown';
}

export function readCookie(req: Request, name: string): string | undefined {
  const raw = req.headers.get('cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/**
 * CSRF protection for state-changing requests: the Origin (or Referer) must be this site.
 * Combined with SameSite=Lax session cookies.
 */
export function assertSameOrigin(req: Request): void {
  const allowed = new Set<string>();
  const base = process.env.APP_BASE_URL;
  if (base) allowed.add(new URL(base).origin);
  allowed.add(new URL(req.url).origin);
  const origin = req.headers.get('origin') ?? (req.headers.get('referer') ? new URL(req.headers.get('referer')!).origin : null);
  if (!origin || !allowed.has(origin)) throw new HttpError(403, '请求来源无效 Invalid request origin');
}
