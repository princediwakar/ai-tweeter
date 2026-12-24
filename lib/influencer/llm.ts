import OpenAI from 'openai';

let cachedClient: OpenAI | null = null;

function getClient(): OpenAI {
  if (cachedClient) return cachedClient;
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error('DEEPSEEK_API_KEY is not configured');
  }
  cachedClient = new OpenAI({
    apiKey,
    baseURL: 'https://api.deepseek.com',
    timeout: 25000,
  });
  return cachedClient;
}

export interface LlmJsonOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
}

function isNonRetryableError(err: unknown): boolean {
  const e = err as { status?: number; response?: { status?: number }; message?: string };
  const status = e?.status ?? e?.response?.status;
  if (status && [400, 401, 402, 403, 404, 429].includes(status)) return true;
  const msg = String(e?.message || '');
  return /insufficient|quota|balance|billing|unauthorized|rate limit|api key/i.test(msg);
}

/**
 * Calls DeepSeek with thinking explicitly disabled so calls finish in ~1-3s
 * instead of burning 10k+ reasoning tokens on short social copy.
 */
export async function callDeepSeekJson<T>(options: LlmJsonOptions): Promise<{ data: T; usage?: unknown }> {
  const client = getClient();
  const model = options.model || process.env.DEEPSEEK_MODEL || 'deepseek-flash';

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await client.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: options.system },
          { role: 'user', content: options.user },
        ],
        temperature: options.temperature ?? 0.5,
        max_tokens: options.maxTokens ?? 1200,
        response_format: { type: 'json_object' },
        // DeepSeek V3/Flash reasoning models accept thinking: { type: 'disabled' }
        // (verified: drops reasoning_tokens from 10,401 -> 0 and latency from ~30s -> ~0.7s).
        thinking: { type: 'disabled' },
      } as OpenAI.ChatCompletionCreateParamsNonStreaming);

      const raw = response.choices[0]?.message?.content?.trim();
      if (!raw) {
        throw new Error(`DeepSeek returned empty content (finish_reason=${response.choices[0]?.finish_reason})`);
      }

      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const data = JSON.parse(cleaned) as T;
      return { data, usage: response.usage };
    } catch (err) {
      lastError = err;
      if (isNonRetryableError(err) || attempt === 1) {
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`LLM call failed: ${msg}`);
}
