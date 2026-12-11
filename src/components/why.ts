/** Plain reason an order lost money (same currency only). */
export function lossReason(o: { sellPrice: string; extraFee: string; cost: string; profitShare: string }): string {
  const total = Number(o.sellPrice) + Number(o.extraFee);
  const cost = Number(o.cost);
  const share = Number(o.profitShare);
  if (total === 0) return '没有售价 No sell price entered';
  if (cost > total) return '成本高于售价 Cost is higher than the price';
  if (share > 0 && total - cost >= 0) return '代理分成超过利润 Agent share is more than the margin';
  return '成本 + 分成高于售价 Cost plus agent share is higher than the price';
}
