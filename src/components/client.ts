'use client';
/** JSON request to our own API. Throws an Error with the server's message. */
export async function send<T = unknown>(url: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as { error?: string; issues?: { message: string }[] };
  if (!res.ok) throw new Error(data.issues?.map((i) => i.message).join('；') || data.error || `Error ${res.status}`);
  return data as T;
}
