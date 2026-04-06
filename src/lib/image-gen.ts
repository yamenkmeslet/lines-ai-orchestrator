/**
 * DALL-E image generation wrapper.
 * Used by image-planner.ts to generate AI hero/about images.
 * All failures return null — image generation is non-fatal.
 */

import OpenAI from 'openai';
import { modelResolutionEnvFromProcess, resolveImageModelPrimary } from '@the-lines/ai-models';
import { config } from '../config';

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    if (!config.openaiApiKey) {
      throw new Error('[image-gen] OPENAI_API_KEY is required for image generation');
    }
    client = new OpenAI({ apiKey: config.openaiApiKey });
  }
  return client;
}

export interface GeneratedImage {
  url: string;
  revisedPrompt?: string;
}

/**
 * Generate a single image using DALL-E 3.
 * Returns null on any failure.
 */
export async function generateImage(
  prompt: string,
  opts: {
    size?: '1024x1024' | '1792x1024' | '1024x1792';
    quality?: 'standard' | 'hd';
  } = {}
): Promise<GeneratedImage | null> {
  try {
    const openai = getClient();
    const result = await openai.images.generate({
      model: resolveImageModelPrimary(modelResolutionEnvFromProcess()),
      prompt,
      n: 1,
      size: opts.size ?? '1792x1024',
      quality: opts.quality ?? 'standard',
      response_format: 'url',
    });
    const image = result.data?.[0];
    if (!image?.url) return null;
    return { url: image.url, revisedPrompt: image.revised_prompt ?? undefined };
  } catch (err) {
    console.warn('[image-gen] generation failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

/**
 * Generate multiple images in parallel with a per-image timeout.
 * Returns a Map<sectionId, GeneratedImage | null>.
 */
export async function generateImagesParallel(
  requests: Array<{ sectionId: string; prompt: string }>,
  timeoutMs = 20_000
): Promise<Map<string, GeneratedImage | null>> {
  const results = new Map<string, GeneratedImage | null>();

  await Promise.all(
    requests.map(async ({ sectionId, prompt }) => {
      const race = await Promise.race([
        generateImage(prompt),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
      ]);
      results.set(sectionId, race);
    })
  );

  return results;
}
