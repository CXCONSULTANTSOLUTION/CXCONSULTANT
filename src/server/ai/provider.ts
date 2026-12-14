/**
 * The AI provider. Server-side only: the key is read from OPENAI_API_KEY and never sent to
 * the browser. Tests replace the provider with setAiProvider().
 */
import { HttpError } from '../http';

export interface AiRequest {
  system: string;
  user: string;
  /** data: URL of an image (screenshot) for the vision model */
  imageDataUrl?: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
}

export interface AiResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export type AiProvider = (req: AiRequest) => Promise<AiResult>;

export const aiModel = () => process.env.AI_MODEL?.trim() || 'gpt-5-mini';

const openAi: AiProvider = async (r) => {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new HttpError(503, 'AI 还没设置 (OPENAI_API_KEY) AI is not set up yet');
  const model = aiModel();
  const userContent: unknown[] = [{ type: 'text', text: r.user }];
  if (r.imageDataUrl) userContent.push({ type: 'image_url', image_url: { url: r.imageDataUrl } });
  // OPENAI_BASE_URL is optional (an OpenAI-compatible gateway); default is OpenAI itself
  const base = (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/$/, '');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: r.system },
        { role: 'user', content: userContent },
      ],
      response_format: { type: 'json_schema', json_schema: { name: r.schemaName, strict: true, schema: r.jsonSchema } },
      max_completion_tokens: 4000,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) {
    // the body can echo the request; log only the status
    console.error(`[ai] OpenAI error status=${res.status}`);
    throw new HttpError(502, `AI 服务出错 (${res.status})，请再试 AI service error, please try again`);
  }
  const data = (await res.json()) as { model?: string; choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    model: data.model ?? model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
};

let current: AiProvider = openAi;
export const getAiProvider = (): AiProvider => current;
export function setAiProvider(p: AiProvider | null): void {
  current = p ?? openAi;
}
