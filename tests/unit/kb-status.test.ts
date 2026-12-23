import { describe, expect, it } from 'vitest';
import { NameMap } from '@/server/import/namemap';
import { buildProductPatches } from '@/server/import/loader';
import { parseKnowledgeBase } from '@/server/import/sources';

const row = (name: string, table: string, kb: string) => ['CX-1', 1, name, '', table, 100, '', kb, '', '', ''];

describe('knowledge base status', () => {
  const { products } = parseKnowledgeBase(new Map([['01_原始70项', [[], row('A', '已启用', '合规复核'), row('B', '暂停服务', '合规复核'), row('C', '已启用', '待确认'), row('D', '已启用', '待确认'), row('D', '已启用', '合规复核')]]]));
  it('marks 合规复核 for review and paused as not offered', () => {
    expect(products.map((p) => p.status)).toEqual(['compliance_review', 'not_offered', 'active', 'active', 'compliance_review']);
  });
  it('keeps the strictest status when a name repeats', () => {
    expect(buildProductPatches(products, [], [], [], new NameMap(), new Map()).get('D')?.status).toBe('compliance_review');
  });
});
