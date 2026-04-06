import {
  DEFAULT_CLAUDE_GENERATE_MODEL,
  DEFAULT_CLAUDE_PLAN_MODEL,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_IMAGE_MODEL_PRIMARY,
  DEFAULT_LEGACY_AUTO_OPENAI_MODEL,
  DEFAULT_OPENAI_CHAT_MAX_MODEL,
  DEFAULT_OPENAI_REPAIR_FALLBACK_MODEL,
  DEFAULT_SOCIAL_CHAT_FALLBACK,
  DEFAULT_SOCIAL_CHAT_PRIMARY,
  DEFAULT_VIDEO_MODEL_PRIMARY,
  DEFAULT_CANVAS_CHAT_MODEL,
  DEFAULT_DASHBOARD_AI_CHAT_MODEL,
} from './constants';
import { normalizeChatModelPreference } from './normalize';
import type {
  ModelPhase,
  ModelProvider,
  ModelResolutionEnv,
  ResolvedModel,
  SiteAiModelAlias,
  ProviderAvailability,
} from './types';

function isPlanLikePhase(phase: ModelPhase): boolean {
  return phase === 'plan' || phase === 'repair';
}

function resolveOpenAiMax(env: ModelResolutionEnv, phase: ModelPhase): ResolvedModel {
  return {
    provider: 'openai',
    modelId: env.OPENAI_CHAT_MAX_MODEL?.trim() || DEFAULT_OPENAI_CHAT_MAX_MODEL,
    phase,
  };
}

function resolveClaudeMax(
  phase: ModelPhase,
  env: ModelResolutionEnv
): { provider: 'claude'; modelId: string; phase: ModelPhase } {
  const maxAll = env.ANTHROPIC_CHAT_MAX_MODEL?.trim();
  if (maxAll) {
    return { provider: 'claude', modelId: maxAll, phase };
  }
  if (isPlanLikePhase(phase)) {
    const id = env.ANTHROPIC_CHAT_PLAN_MODEL?.trim() || DEFAULT_CLAUDE_PLAN_MODEL;
    return { provider: 'claude', modelId: id, phase };
  }
  const id = env.ANTHROPIC_CHAT_GENERATE_MODEL?.trim() || DEFAULT_CLAUDE_GENERATE_MODEL;
  return { provider: 'claude', modelId: id, phase };
}

function resolveLegacyAuto(
  phase: ModelPhase,
  env: ModelResolutionEnv,
  availability: ProviderAvailability
): ResolvedModel {
  if (!availability.hasAnthropic) {
    return {
      provider: 'openai',
      modelId: env.OPENAI_CHAT_MAX_MODEL?.trim() || DEFAULT_LEGACY_AUTO_OPENAI_MODEL,
      phase,
    };
  }
  return resolveClaudeMax(phase, env);
}

/**
 * Resolve Site AI / orchestrator chat-code routing for a phase.
 * @param modelPref - Raw client preference (alias, deprecated id, `auto`, etc.)
 */
export function resolveChatCodeModel(
  phase: ModelPhase,
  modelPref: string | undefined,
  env: ModelResolutionEnv,
  availability: ProviderAvailability
): ResolvedModel {
  const normalized = normalizeChatModelPreference(modelPref);

  if (normalized.kind === 'legacy_auto') {
    return resolveLegacyAuto(phase, env, availability);
  }

  const alias: SiteAiModelAlias = normalized.alias;

  if (alias === 'openai_max') {
    if (!availability.hasOpenAI) {
      if (!availability.hasAnthropic) {
        throw new Error('No AI provider available. Set OPENAI_API_KEY or ANTHROPIC_API_KEY.');
      }
      console.warn('[ai-models] OPENAI_API_KEY not set — falling back to Claude for openai_max preference');
      return resolveClaudeMax(phase, env);
    }
    return resolveOpenAiMax(env, phase);
  }

  // claude_max
  if (!availability.hasAnthropic) {
    if (!availability.hasOpenAI) {
      throw new Error('No AI provider available. Set OPENAI_API_KEY or ANTHROPIC_API_KEY.');
    }
    console.warn('[ai-models] ANTHROPIC_API_KEY not set — falling back to OpenAI for claude_max preference');
    return resolveOpenAiMax(env, phase);
  }
  return resolveClaudeMax(phase, env);
}

/** OpenAI model used when Claude repair fails (billing / credits). */
export function resolveOpenAiRepairFallbackModel(env: ModelResolutionEnv): string {
  return env.OPENAI_CHAT_REPAIR_FALLBACK_MODEL?.trim() || DEFAULT_OPENAI_REPAIR_FALLBACK_MODEL;
}

export function resolveSocialChatModel(
  tier: 'primary' | 'fallback',
  env: ModelResolutionEnv
): { provider: ModelProvider; modelId: string } {
  if (tier === 'primary') {
    return {
      provider: 'openai',
      modelId: env.SOCIAL_CHAT_MODEL_PRIMARY?.trim() || DEFAULT_SOCIAL_CHAT_PRIMARY,
    };
  }
  return {
    provider: 'openai',
    modelId: env.SOCIAL_CHAT_MODEL_FALLBACK?.trim() || DEFAULT_SOCIAL_CHAT_FALLBACK,
  };
}

export function resolveImageModelPrimary(env: ModelResolutionEnv): string {
  return env.IMAGE_MODEL_PRIMARY?.trim() || DEFAULT_IMAGE_MODEL_PRIMARY;
}

export function resolveVideoModelPrimary(env: ModelResolutionEnv): string {
  return env.VIDEO_MODEL_PRIMARY?.trim() || DEFAULT_VIDEO_MODEL_PRIMARY;
}

export function resolveEmbeddingModel(env: ModelResolutionEnv): string {
  return env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL;
}

/**
 * Canvas / ai-site JSON generation (Next fallback path). Prefer CANVAS_CHAT_MODEL_PRIMARY, then OPENAI_MODEL (host convention).
 */
export function resolveCanvasChatModel(env: ModelResolutionEnv & { OPENAI_MODEL?: string }): string {
  const primary = env.CANVAS_CHAT_MODEL_PRIMARY?.trim();
  if (primary) return primary;
  const openaiModel = env.OPENAI_MODEL?.trim();
  if (openaiModel) return openaiModel;
  return DEFAULT_CANVAS_CHAT_MODEL;
}

/** Owner dashboard → Supabase ai-chat (was: OPENAI_MODEL || gpt-4o). */
export function resolveDashboardAiChatModel(
  env: ModelResolutionEnv & { OPENAI_MODEL?: string; DASHBOARD_AI_CHAT_MODEL?: string }
): string {
  const explicit = env.DASHBOARD_AI_CHAT_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = env.OPENAI_MODEL?.trim();
  if (legacy) return legacy;
  return DEFAULT_DASHBOARD_AI_CHAT_MODEL;
}

/** Public site widget → cost-aware default (social primary) unless WEBSITE_AI_CHAT_MODEL set. */
export function resolvePublicWebsiteAiChatModel(
  env: ModelResolutionEnv & { OPENAI_MODEL?: string; WEBSITE_AI_CHAT_MODEL?: string }
): string {
  const w = env.WEBSITE_AI_CHAT_MODEL?.trim();
  if (w) return w;
  return resolveSocialChatModel('primary', env).modelId;
}
