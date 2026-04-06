import type { NormalizedChatPreference, SiteAiModelAlias } from './types';

/**
 * Map inbound model strings (including deprecated UI/API values) to a stable preference.
 * - `auto` preserves legacy orchestrator behavior (Claude-first phase split).
 * - `default`, empty, or unknown legacy values → openai_max (product default).
 */
export function normalizeChatModelPreference(raw: string | undefined): NormalizedChatPreference {
  const pref = (raw ?? '').toLowerCase().trim();
  if (pref === '' || pref === 'default') {
    return { kind: 'alias', alias: 'openai_max' };
  }
  if (pref === 'auto') {
    return { kind: 'legacy_auto' };
  }

  const openaiAliases = new Set(['openai_max', 'openai', 'gpt-4o', 'gpt-4.1']);
  if (openaiAliases.has(pref)) {
    return { kind: 'alias', alias: 'openai_max' };
  }

  const claudeAliases = new Set([
    'claude_max',
    'claude',
    'claude-sonnet',
    'claude-sonnet-4-6',
    'claude-opus',
    'claude-opus-4-6',
  ]);
  if (claudeAliases.has(pref)) {
    return { kind: 'alias', alias: 'claude_max' };
  }

  // Unknown values: safe default (avoid leaking arbitrary provider strings).
  return { kind: 'alias', alias: 'openai_max' };
}

/** Coerce API / UI input to allowed Site AI aliases (never legacy_auto unless explicitly `auto`). */
export function coerceSiteAiModelAlias(raw: unknown): SiteAiModelAlias {
  if (raw === undefined || raw === null || raw === '') {
    return 'openai_max';
  }
  if (typeof raw !== 'string') {
    return 'openai_max';
  }
  const n = normalizeChatModelPreference(raw);
  if (n.kind === 'legacy_auto') {
    return 'openai_max';
  }
  return n.alias;
}

/** True if the raw string explicitly requests legacy auto routing. */
export function isLegacyAutoPreference(raw: string | undefined): boolean {
  return (raw ?? '').toLowerCase().trim() === 'auto';
}

const KNOWN_LEGACY_MODEL_STRINGS = new Set([
  'default',
  'auto',
  'gpt-4.1',
  'gpt-4o',
  'openai',
  'claude',
  'claude-sonnet',
  'claude-sonnet-4-6',
  'claude-opus',
  'claude-opus-4-6',
]);

/**
 * Parse Site AI `model` from the client. Unknown strings are rejected (400 at API boundary).
 */
export function parseSiteAiModelInput(
  raw: unknown
): { ok: true; model: SiteAiModelAlias } | { ok: false; error: 'INVALID_MODEL' } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, model: 'openai_max' };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'INVALID_MODEL' };
  }
  const t = raw.trim().toLowerCase();
  if (t === 'openai_max' || t === 'claude_max') {
    return { ok: true, model: t };
  }
  if (KNOWN_LEGACY_MODEL_STRINGS.has(t)) {
    return { ok: true, model: coerceSiteAiModelAlias(raw) };
  }
  return { ok: false, error: 'INVALID_MODEL' };
}
