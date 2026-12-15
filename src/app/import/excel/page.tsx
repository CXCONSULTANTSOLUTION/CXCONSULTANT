import { requirePageUser } from '@/server/auth/page';
import { ExcelImport } from '@/components/ExcelImport';

export default async function ExcelImportPage() {
  await requirePageUser(['boss']);
  return (
    <>
      <p className="rh-eyebrow">导入 Import</p>
      <h1>导入 Excel Import the spreadsheets</h1>
      <p className="muted">和以前的 Excel 一样的导入：订单、收款、客户、产品、知识库。可以重复导入：已经在系统里改过的订单不会被覆盖。只存护照后 4 位。</p>
      <ExcelImport />
    </>
  );
}
