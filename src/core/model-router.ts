/**
 * Model routing: delegates to @the-lines/ai-models registry (aliases, env overrides, fallbacks).
 *
 * Site AI sends stable aliases: openai_max | claude_max (legacy: auto, gpt-4.1, claude-*, etc.).
 */

import {
  modelResolutionEnvFromProcess,
  resolveChatCodeModel,
} from '@the-lines/ai-models';
import { config } from '../config';
import type { ModelPhase, ResolvedModel } from '../types';

export function selectModel(modelPref: string | undefined, phase: ModelPhase): ResolvedModel {
  const env = modelResolutionEnvFromProcess();
  const availability = {
    hasOpenAI: Boolean(config.openaiApiKey),
    hasAnthropic: Boolean(config.anthropicApiKey),
  };
  const resolved = resolveChatCodeModel(phase, modelPref, env, availability);
  console.log(`[model-router] ${phase} → ${resolved.provider}/${resolved.modelId}`);
  return resolved;
}
