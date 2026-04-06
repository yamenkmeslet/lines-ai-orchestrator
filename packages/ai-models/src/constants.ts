/** Default canonical OpenAI model for Site AI “OpenAI Max” when env unset. */
export const DEFAULT_OPENAI_CHAT_MAX_MODEL = 'gpt-4.1';

/** Default Claude models when ANTHROPIC_CHAT_MAX_MODEL is not set (phase split). */
export const DEFAULT_CLAUDE_PLAN_MODEL = 'claude-opus-4-6';
export const DEFAULT_CLAUDE_GENERATE_MODEL = 'claude-sonnet-4-6';

/** OpenAI model used when Claude repair fails with billing/credits (matches prior orchestrator behavior). */
export const DEFAULT_OPENAI_REPAIR_FALLBACK_MODEL = 'gpt-4o';

/** Legacy “auto” path when Anthropic is unavailable. */
export const DEFAULT_LEGACY_AUTO_OPENAI_MODEL = 'gpt-4o';

/**
 * Dashboard → Supabase ai-chat when `DASHBOARD_AI_CHAT_MODEL` and `OPENAI_MODEL` are unset.
 * Must stay aligned with Edge `_shared` generated defaults.
 */
export const DEFAULT_DASHBOARD_AI_CHAT_MODEL = 'gpt-4o';

export const DEFAULT_SOCIAL_CHAT_PRIMARY = 'gpt-4.1-mini';
export const DEFAULT_SOCIAL_CHAT_FALLBACK = 'gpt-4o';

export const DEFAULT_IMAGE_MODEL_PRIMARY = 'dall-e-3';

export const DEFAULT_VIDEO_MODEL_PRIMARY = 'pending-provider';

export const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

/** Canvas JSON fallback in Next when ai-site Edge is unavailable. */
export const DEFAULT_CANVAS_CHAT_MODEL = 'gpt-4o-mini';
