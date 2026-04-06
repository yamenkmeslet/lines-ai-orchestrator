/**
 * Shared model dispatch utility.
 * Extracted from batch-executor.ts and orchestrate.ts to eliminate duplication.
 */

import { modelResolutionEnvFromProcess, resolveOpenAiRepairFallbackModel } from '@the-lines/ai-models';
import { selectModel } from './model-router';
import { callOpenAI } from '../lib/openai';
import { callClaude } from '../lib/claude';
import { isAnthropicAvailabilityError } from '../lib/anthropic-errors';
import { config } from '../config';
import type { ModelPhase } from '../types';

/**
 * Call the selected AI model (non-streaming) for the given phase.
 * Selects provider and model automatically based on modelPref + phase.
 */
export async function callModel(
  systemPrompt: string,
  userPrompt: string,
  modelPref: string | undefined,
  phase: ModelPhase,
  opts: { maxTokens?: number } = {}
): Promise<string> {
  const resolved = selectModel(modelPref, phase);
  if (resolved.provider === 'claude') {
    return callClaude(
      systemPrompt,
      [{ role: 'user', content: userPrompt }],
      resolved.modelId,
      opts
    );
  }
  return callOpenAI(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    resolved.modelId,
    opts
  );
}

/**
 * Repair-only: try Claude (per model router); on billing/credit/access errors fall back to OpenAI.
 */
export async function callRepairCompletion(
  systemPrompt: string,
  userPrompt: string,
  modelPref: string | undefined,
  opts: { maxTokens?: number } = {}
): Promise<{ raw: string; usedOpenAiFallback: boolean }> {
  const resolved = selectModel(modelPref, 'repair');

  if (resolved.provider === 'openai') {
    const raw = await callOpenAI(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      resolved.modelId,
      opts
    );
    return { raw, usedOpenAiFallback: false };
  }

  try {
    const raw = await callClaude(
      systemPrompt,
      [{ role: 'user', content: userPrompt }],
      resolved.modelId,
      opts
    );
    return { raw, usedOpenAiFallback: false };
  } catch (err) {
    if (!isAnthropicAvailabilityError(err)) throw err;
    if (!config.openaiApiKey) {
      console.error('[repair] Claude failed; OPENAI_API_KEY not set — cannot fall back');
      throw err;
    }
    const repairFallbackModel = resolveOpenAiRepairFallbackModel(modelResolutionEnvFromProcess());
    console.warn(
      '[repair] Claude unavailable (billing/credits/access); falling back to OpenAI',
      repairFallbackModel
    );
    const raw = await callOpenAI(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      repairFallbackModel,
      opts
    );
    return { raw, usedOpenAiFallback: true };
  }
}
