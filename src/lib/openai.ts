import OpenAI from 'openai';
import { config } from '../config';

let _client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!_client) {
    _client = new OpenAI({ apiKey: config.openaiApiKey });
  }
  return _client;
}

export interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Single-call OpenAI completion. Retries once on 429.
 */
export async function callOpenAI(
  messages: OpenAiMessage[],
  model: string,
  opts: { maxTokens?: number; temperature?: number } = {}
): Promise<string> {
  const client = getClient();
  const attempt = async (): Promise<string> => {
    const res = await client.chat.completions.create({
      model,
      messages,
      max_tokens: opts.maxTokens ?? 8192,
      temperature: opts.temperature ?? 0.3,
    });
    return res.choices[0]?.message?.content ?? '';
  };

  try {
    return await attempt();
  } catch (err) {
    const e = err as { status?: number; message?: string };
    if (e?.status === 429) {
      console.warn('[model-router] OpenAI rate limited, retrying in 5s...');
      await sleep(5000);
      return attempt();
    }
    throw err;
  }
}

/**
 * Streaming OpenAI completion. Yields text chunks.
 */
export async function* callOpenAIStream(
  messages: OpenAiMessage[],
  model: string,
  opts: { maxTokens?: number; temperature?: number } = {}
): AsyncGenerator<string> {
  const client = getClient();
  const stream = await client.chat.completions.create({
    model,
    messages,
    max_tokens: opts.maxTokens ?? 8192,
    temperature: opts.temperature ?? 0.3,
    stream: true,
  });
  for await (const chunk of stream) {
    const delta = chunk.choices[0]?.delta?.content;
    if (delta) yield delta;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
