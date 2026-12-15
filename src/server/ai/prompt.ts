/**
 * Builds the reply-draft prompt from facts the staff member is allowed to see. Pure: the
 * service passes in only safe columns (never cost, agent share, profit, other customers or
 * full passport numbers), and this file never reads the database.
 */
import { z } from 'zod';
import { STAGES } from '../domain/stages';

export interface PromptPrice {
  name: string;
  status: 'active' | 'compliance_review' | 'not_offered';
  currency: 'RM' | 'RMB';
  approvedPrice: string | null;
  processingTime?: string | null;
  documents?: string[];
}

export interface PromptInput {
  rules: { id: string; rule: string; standard: string }[];
  prices: PromptPrice[];
  qa: { question: string; answer: string }[];
  order: { productName: string | null; stage: number; missingDocs?: string[]; receivedDocs?: string[] } | null;
  history: { direction: 'customer' | 'staff'; text: string }[];
  toneSignoff: string | null;
  customerText: string;
  hasImage: boolean;
}

const BASE_RULES = `你是 CX Solutions（马来西亚签证/准证代办）的客服助理。你只帮员工起草回复，员工会自己检查后发给客户。
规则（必须遵守）：
1. 只用下面提供的资料回答。资料里没有的，不要编造；说"我跟同事确认后回复您"。
2. 绝对不透露成本、代理、分成、利润或任何内部价格。只可以报"价格表"里有批准价格的产品。
3. 不猜金额、办理时间、政策或退款。
4. 不保证一定获批、不保证速度、不保证入境。客户问"能不能保证批"这类问题，你直接礼貌地解释没有人能保证结果、我们会把资料做好；这类问题不需要上报（escalate=false）。
5. 只在这些情况 escalate=true：产品没有批准价格、产品合规复核中或暂停服务、客户要求折扣或减价、客户要求退款、真正的投诉（tone=complaint）、你确实不知道答案。
6. 产品没有批准价格、合规复核中或暂停服务：不报价，说同事会确认。
7. 不要在聊天里要护照号码或护照扫描件；需要资料时说同事会安排安全的方式提交。
8. 用客户的语言回复（中文/English/Bahasa Melayu）。简短、亲切、纯文本，不要 markdown，不要列太长的清单。
9. customer_text：客户消息的原文；如果有截图，写出截图里客户说的话。
10. next_stage：如果这次对话说明订单应进入下一阶段，给阶段编号（0–11），否则 null。follow_up_days：建议几天后跟进，否则 null。`;

export function buildPrompt(i: PromptInput): { system: string; user: string } {
  const extra = i.rules.length
    ? '\n公司客服规则：\n' + i.rules.map((r) => `${r.id} ${r.rule}${r.standard ? `（标准：${r.standard}）` : ''}`).join('\n')
    : '';
  const signoff = i.toneSignoff?.trim() ? `\n员工的语气/落款：${i.toneSignoff.trim()}` : '';
  const system = BASE_RULES + extra + signoff;

  const priceLines = i.prices.map((p) => {
    const facts = [p.processingTime ? `办理时间参考：${p.processingTime}` : '', p.documents?.length ? `所需资料：${p.documents.slice(0, 12).join('、')}` : '']
      .filter(Boolean)
      .join('；');
    let price: string;
    if (p.status === 'compliance_review') price = '不要报价——合规复核中，同事会确认';
    else if (p.status === 'not_offered') price = '不要报价——暂停服务，同事会确认';
    else if (!p.approvedPrice) price = '不要报价——没有批准价格，同事会确认';
    else price = `${p.currency} ${Number(p.approvedPrice).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    return `- ${p.name}：${price}${facts ? `；${facts}` : ''}`;
  });
  const parts = [
    '【价格表】\n' + (priceLines.join('\n') || '（无）'),
    '【已批准的问答】\n' + (i.qa.map((q) => `问：${q.question}\n答：${q.answer}`).join('\n\n') || '（无）'),
  ];
  if (i.order) {
    const st = STAGES[i.order.stage] ?? '';
    const docs = [
      i.order.receivedDocs?.length ? `已收到资料：${i.order.receivedDocs.join('、')}` : '',
      i.order.missingDocs?.length ? `还缺资料：${i.order.missingDocs.join('、')}` : i.order.receivedDocs?.length ? '资料已经齐了' : '',
    ].filter(Boolean).join('；');
    parts.push(`【这个订单】产品：${i.order.productName ?? '未定'}；目前阶段：${String(i.order.stage + 1).padStart(2, '0')} ${st}（编号 ${i.order.stage}）${docs ? `；${docs}` : ''}`);
  }
  if (i.history.length) {
    parts.push('【之前的对话（旧→新）】\n' + i.history.map((m) => `${m.direction === 'customer' ? '客户' : '我们'}：${m.text}`).join('\n'));
  }
  parts.push(`【客户最新消息】\n${i.customerText || (i.hasImage ? '（见截图）' : '')}`);
  return { system, user: parts.join('\n\n') };
}

export const DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['customer_text', 'reply', 'product_guess', 'next_stage', 'follow_up_days', 'escalate', 'escalate_reason', 'tone'],
  properties: {
    customer_text: { type: 'string' },
    reply: { type: 'string' },
    product_guess: { type: ['string', 'null'] },
    next_stage: { type: ['integer', 'null'] },
    follow_up_days: { type: ['integer', 'null'] },
    escalate: { type: 'boolean' },
    escalate_reason: { type: ['string', 'null'] },
    tone: { type: 'string', enum: ['normal', 'complaint'] },
  },
} as const;

export const draftSchema = z.object({
  customer_text: z.string().max(8000),
  reply: z.string().trim().min(1).max(4000),
  product_guess: z.string().max(200).nullable(),
  next_stage: z.number().int().min(0).max(11).nullable(),
  follow_up_days: z.number().int().min(0).max(365).nullable(),
  escalate: z.boolean(),
  escalate_reason: z.string().max(500).nullable(),
  tone: z.enum(['normal', 'complaint']),
});
export type Draft = z.infer<typeof draftSchema>;

/** Parses the model's JSON; returns null when it is not valid. */
export function parseDraft(text: string): Draft | null {
  try {
    const r = draftSchema.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
