import { describe, expect, it } from 'vitest';
import { sensitiveTopics } from '@/server/domain/sensitive';
import { parseKnowledgeBase } from '@/server/import/sources';

describe('sensitiveTopics', () => {
  it.each(['我逾期了', '护照超期居留', 'I overstayed 3 days', '我在黑名单吗', 'am I blacklisted?', '朋友被捕了', '之前被拒签', 'saya senarai hitam', '没有逾期，但是被抓过'])('asks the Boss: %s', (t) => expect(sensitiveTopics(t)).not.toHaveLength(0));
  it.each(['人不去未逾期SP', '我没有逾期', '没有黑名单', 'no overstay', 'not blacklisted', '我被告知要等', '会不会拒签？', '多久批？', ''])('does not: %s', (t) => expect(sensitiveTopics(t)).toHaveLength(0));
});

it('reads reference sheets 05, 06 and 09 and drops the empty template row', () => {
  const { sheets } = parseKnowledgeBase(new Map([
    ['05_资料清单', [['适用业务', '资料类别'], ['换护照', '证件资料']]],
    ['09_版本更新', [['更新日期', '状态'], ['2026-12-06', '待确认'], ['', '待确认']]],
  ]));
  expect(sheets).toEqual([
    { sheet: '05_资料清单', header: ['适用业务', '资料类别'], rows: [['换护照', '证件资料']] },
    { sheet: '09_版本更新', header: ['更新日期', '状态'], rows: [['2026-12-06', '待确认']] },
  ]);
});
