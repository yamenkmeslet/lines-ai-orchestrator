/** Orchestrator / code-gen phase used for routing. */
export type ModelPhase = 'plan' | 'generate' | 'ask' | 'repair';

export type ModelProvider = 'openai' | 'claude';

export interface ResolvedModel {
  provider: ModelProvider;
  modelId: string;
  phase: ModelPhase;
}

/** Stable aliases accepted from Site AI / code editor UI and API. */
export type SiteAiModelAlias = 'openai_max' | 'claude_max';

/** Environment keys documented in ENV_SETUP.md — all optional overrides. */
export interface ModelResolutionEnv {
  OPENAI_CHAT_MAX_MODEL?: string;
  ANTHROPIC_CHAT_MAX_MODEL?: string;
  ANTHROPIC_CHAT_PLAN_MODEL?: string;
  ANTHROPIC_CHAT_GENERATE_MODEL?: string;
  OPENAI_CHAT_REPAIR_FALLBACK_MODEL?: string;
  SOCIAL_CHAT_MODEL_PRIMARY?: string;
  SOCIAL_CHAT_MODEL_FALLBACK?: string;
  IMAGE_MODEL_PRIMARY?: string;
  VIDEO_MODEL_PRIMARY?: string;
  EMBEDDING_MODEL?: string;
  CANVAS_CHAT_MODEL_PRIMARY?: string;
  /** Dashboard platform AI chat (ai-chat edge); overrides OPENAI_MODEL for that surface. */
  DASHBOARD_AI_CHAT_MODEL?: string;
  /** Public website widget assistant; defaults to social primary if unset. */
  WEBSITE_AI_CHAT_MODEL?: string;
}

export interface ProviderAvailability {
  hasOpenAI: boolean;
  hasAnthropic: boolean;
}

export type NormalizedChatPreference =
  | { kind: 'alias'; alias: SiteAiModelAlias }
  | { kind: 'legacy_auto' };
