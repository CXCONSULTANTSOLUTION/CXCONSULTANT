import { requirePageUser } from '@/server/auth/page';
import { SupabaseImport } from '@/components/SupabaseImport';

export default async function SupabaseImportPage() {
  await requirePageUser(['boss']);
  return (
    <>
      <p className="rh-eyebrow">导入 Import</p>
      <h1>从小叮当系统导入 Import from the current system (Supabase)</h1>
      <p className="muted">上传 Supabase「Export as CSV」的文件。先预览，再导入。可以重复导入，不会重复建订单、开销或产品。</p>
      <SupabaseImport />
    </>
  );
}
