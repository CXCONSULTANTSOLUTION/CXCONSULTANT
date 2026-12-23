/** Stored as 0–11; shown as 01–12. */
export const STAGES = [
  '初步咨询',
  '资格评估',
  '正式报价',
  '开单',
  '收押金',
  '资料收集',
  '提交',
  '跟单',
  '解决问题',
  '收尾款',
  '交付收尾',
  '后台复盘',
] as const;

export const STAGE_EN = [
  'Enquiry',
  'Eligibility',
  'Quotation',
  'Order opened',
  'Deposit',
  'Documents',
  'Submitted',
  'Tracking',
  'Problem solving',
  'Balance',
  'Delivery',
  'Review',
] as const;

export const MIN_STAGE = 0;
export const MAX_STAGE = 11;
export const DEPOSIT_STAGE = 4; // "05 收押金"
export const DELIVERY_STAGE = 10; // "11 交付收尾"

export function stageLabel(stage: number): string {
  const name = STAGES[stage];
  if (name === undefined) throw new RangeError(`stage out of range: ${stage}`);
  return `${String(stage + 1).padStart(2, '0')} ${name}`;
}

export function isValidStage(stage: number): boolean {
  return Number.isInteger(stage) && stage >= MIN_STAGE && stage <= MAX_STAGE;
}

export function moveStage(stage: number, delta: 1 | -1): number {
  return Math.min(MAX_STAGE, Math.max(MIN_STAGE, stage + delta));
}
