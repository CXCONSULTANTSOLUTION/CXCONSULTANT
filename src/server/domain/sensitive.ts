/**
 * R08 人工升级: overstay, blacklist, arrest/court and past refusals always go to the Boss, decided here by
 * fixed words so it does not depend on the AI noticing. When unsure it asks the Boss rather than staying silent.
 */
const TOPICS: { label: string; words: RegExp }[] = [
  { label: '逾期 Overstay', words: /逾期|超期|过期居留|非法居留|黑了身份|overstay\w*|over[\s-]stay\w*|lebih masa|tinggal lebih/gi },
  { label: '黑名单 Blacklist', words: /黑名单|黑名單|black[\s-]?list\w*|senarai hitam/gi },
  { label: '被捕/诉讼 Arrest or court', words: /被捕|被抓|逮捕|拘留|扣留|监牢|坐牢|监狱|保释|审案|诉讼|被起诉|被告(?![知诉])|arrest\w*|detained|detention|jail\w*|prison|on bail|lawsuit|court case|ditangkap|ditahan|penjara/gi },
  { label: '拒签/拒绝入境 Refusal', words: /被拒签|拒签过|有拒签|拒签记录|被拒绝入境|拒绝入境|遣返|refused entry|visa (was |got )?(refused|rejected)|deport\w*/gi },
];
/** right before the word: "未逾期", "没有黑名单", "no overstay" is not a case */
const NEGATED = /(未|没有?|沒有?|無|无|不是|并非|从未|不在|\b(no|not|never|without|tidak|tiada)\s+(been\s+|a\s+)?)$/i;

export function sensitiveTopics(...texts: (string | null | undefined)[]): string[] {
  const text = texts.filter(Boolean).join('\n');
  return TOPICS.filter((t) => [...text.matchAll(t.words)].some((m) => !NEGATED.test(text.slice(Math.max(0, m.index - 14), m.index)))).map((t) => t.label);
}
