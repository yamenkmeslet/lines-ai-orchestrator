import Anthropic from '@anthropic-ai/sdk';
import { config } from '../config';

let _client: Anthropic | null = null;

function getClient(): Anthropic {
  if (!_client) {
    _client = new Anthropic({ apiKey: config.anthropicApiKey });
  }
  return _client;
}

export interface ClaudeMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Single-call Claude completion. Retries once on 529 (overloaded).
 */
export async function callClaude(
  systemPrompt: string,
  messages: ClaudeMessage[],
  model: string,
  opts: { maxTokens?: number } = {}
): Promise<string> {
  const client = getClient();
  const attempt = async (): Promise<string> => {
    const res = await client.messages.create({
      model,
      system: systemPrompt,
      messages,
      max_tokens: opts.maxTokens ?? 8192,
    });
    const block = res.content[0];
    return block?.type === 'text' ? block.text : '';
  };

  try {
    return await attempt();
  } catch (err) {
    const e = err as { status?: number; message?: string };
    if (e?.status === 529 || e?.status === 503) {
      console.warn('[model-router] Claude overloaded, retrying in 5s...');
      await sleep(5000);
      return attempt();
    }
    throw err;
  }
}

/**
 * Streaming Claude completion. Yields text chunks.
 */
export async function* callClaudeStream(
  systemPrompt: string,
  messages: ClaudeMessage[],
  model: string,
  opts: { maxTokens?: number } = {}
): AsyncGenerator<string> {
  const client = getClient();
  const stream = await client.messages.stream({
    model,
    system: systemPrompt,
    messages,
    max_tokens: opts.maxTokens ?? 8192,
  });
  for await (const event of stream) {
    if (
      event.type === 'content_block_delta' &&
      event.delta.type === 'text_delta'
    ) {
      yield event.delta.text;
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
