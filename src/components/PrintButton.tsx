'use client';
export function PrintButton() {
  return <button onClick={() => window.print()}>打印 / 存 PDF Print or save as PDF</button>;
}
