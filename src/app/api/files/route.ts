import { api } from '@/server/auth/api';
import { getDb } from '@/server/db/client';
import { files } from '@/server/db/schema';
import { HttpError, json } from '@/server/http';
import { writeAudit } from '@/server/services/audit';

const MAX = 5 * 1024 * 1024;
/** Accepted images, recognised by their first bytes (not by the name or the browser's type). */
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/** Screenshot upload for the AI assistant. Private: served only to the uploader and the Boss. */
export const POST = api({ roles: ['boss', 'staff'] }, async ({ req, user, requestId }) => {
  const form = await req.formData();
  const f = form.get('file');
  if (!(f instanceof Blob)) throw new HttpError(400, '没有文件 No file');
  if (f.size > MAX) throw new HttpError(413, '图片太大（最多 5MB）Image too large (max 5 MB)');
  const bytes = new Uint8Array(await f.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) throw new HttpError(400, '只支持 JPG、PNG、WEBP 图片 Only JPG, PNG or WEBP images');
  const [row] = await getDb().insert(files).values({ ownerUserId: user.id, mime, size: bytes.length, bytes: Buffer.from(bytes) }).returning({ id: files.id });
  await writeAudit(getDb(), { userId: user.id, entity: 'file', entityId: row!.id, action: 'upload', after: { mime, size: bytes.length }, requestId });
  return json({ id: row!.id, mime }, { status: 201 });
});
