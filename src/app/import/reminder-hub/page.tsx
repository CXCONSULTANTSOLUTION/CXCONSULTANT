import { requirePageUser } from '@/server/auth/page';
import { ReminderHubImport } from '@/components/ReminderHubImport';

export default async function ReminderHubImportPage() {
  await requirePageUser(['boss']);
  return (
    <>
      <p className="rh-eyebrow">导入 Import</p>
      <h1>从 Reminder Hub 导入 Import from Reminder Hub</h1>
      <p className="muted">只用 Reminder Hub「导出 CSV」的文件：里面只有护照后 4 位，没有完整护照号。客户按姓名 + 护照后 4 位对上；案子能对上现有订单的，只补上递交时间和证件到期日；对不上的才新建订单（押金和已付尾款记成 IMP- 收据）。可以重复导入，不会重复建。</p>
      <ReminderHubImport />
    </>
  );
}
