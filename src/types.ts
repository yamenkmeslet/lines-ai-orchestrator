/**
 * Shared TypeScript types for the AI orchestration service.
 * Wire formats are kept backward-compatible with supabaseAiClient.ts in the Next.js app.
 */

import type { Response } from 'express';

// ---------------------------------------------------------------------------
// Core data shapes
// ---------------------------------------------------------------------------

/** Same shape as ProjectStatePayload in lib/ai/supabaseAiClient.ts */
export interface ProjectStatePayload {
  projectId?: string;
  category?: 'restaurant' | 'salon' | 'supermarket' | 'unknown';
  version?: number;
  files: Array<{ path: string; content: string }>;
  lastValidOutput?: string;
  updatedAt?: number;
}

export type ProjectFiles = Record<string, string>;

// ---------------------------------------------------------------------------
// Inbound request
// ---------------------------------------------------------------------------

export interface OrchestrateRequest {
  mode: 'ask' | 'agent' | 'edit' | 'repair';
  prompt: string;
  projectState?: ProjectStatePayload;
  projectId?: string;
  /** Backend enum: RESTAURANT | SALON | SUPERMARKET */
  category?: string;
  uiLanguage?: string;
  /** BCP-47-ish short codes: e.g. ar, en — assistant prose language (not site content). */
  responseLanguage?: string;
  businessContext?: {
    businessName: string;
    businessSummary: string;
    context: string;
    editSummary: string;
  };
  /** Stable: 'openai_max' | 'claude_max'. Legacy: 'auto', 'gpt-4.1', 'claude-sonnet-4-6', etc. */
  model?: string;
  stream?: boolean;
  /** EDIT mode: target file path */
  targetFile?: string;
  /** EDIT mode: selected code in the file */
  selection?: string;
  /** REPAIR mode: full build error log */
  buildError?: string;
  /** REPAIR mode: classified failure type (COMPILE_BUILD_FAILURE, INVALID_LOCAL_IMPORTS, etc.) */
  buildFailureType?: string;
  /** REPAIR mode: file that caused the failure */
  failedFile?: string;
  /** REPAIR mode: import specifier that failed */
  failedImport?: string;
  /** REPAIR mode: exact failing expression/pattern from validator/build logs. */
  failedPattern?: string;
  /** REPAIR mode: structured expected fix guidance for deterministic classes. */
  expectedFix?: string;
  /** REPAIR mode: human-readable root reason for the failure. */
  failureReason?: string;
  /** REPAIR mode: JSON string of all pre-build validation issues (aggregated). */
  preBuildValidationIssues?: string;
  /** Conversation history summary (max ~1500 chars) */
  conversationSummary?: string;
  /** Recent turns (max 4) for context */
  recentTurns?: Array<{ role: 'user' | 'assistant'; content: string }>;
  /**
   * Phase 2: Language choice for AGENT create.
   * 'single' = one language (uses uiLanguage), 'multi' = multilingual structure,
   * or a specific locale string like 'en', 'ar', 'nl'.
   * Required for new AGENT site creation — omitting triggers the language gate.
   */
  languageChoice?: string;
  /** Explicit selected target languages from UI (subset of en/ar/nl/de). */
  languages?: string[];
  /**
   * Phase 2: Opt-in to AI-generated hero/about images via DALL-E.
   * Only takes effect in AGENT mode. Requires OPENAI_API_KEY.
   */
  enableImages?: boolean;

  /** Snippet-first incremental repair (Next repair-loop). When set, prompts use only snippets + issues — not full project files. */
  repairMode?: 'validation_repair' | 'build_repair';
  /** Structured issues for the current failure only (server-owned). */
  repairIssues?: RepairIssueWire[];
  /** Path → snippet text (with line-range comment), not full files. */
  repairSnippetsByFile?: Record<string, string>;
  /** Tiny optional hints per path (e.g. import target excerpt). */
  repairRelatedContext?: Record<string, string>;
  /** Truncated log / error digest for this attempt only. */
  repairLogDigest?: string;
  /** Next repair-loop: strategy escalation hint (appended to user prompt). */
  repairNarrativeHint?: string;
  /** Legacy: dump full ctx.existingFiles in repair prompt (default for old clients). */
  repairContextMode?: 'legacy_full' | 'minimal';
}

/** Wire shape for repairIssues[] (matches Next lib/ai-project/repair). */
export interface RepairIssueWire {
  id: string;
  filePath?: string;
  code: string;
  message: string;
  line?: number;
  column?: number;
  source?: string;
  failedImport?: string;
  failedPattern?: string;
  expectedFix?: string;
  failureReason?: string;
}

// ---------------------------------------------------------------------------
// Result state
// ---------------------------------------------------------------------------

export type ResultState = 'success' | 'degraded' | 'partial' | 'failed' | 'needs_input';

// ---------------------------------------------------------------------------
// SSE events (superset of AiCodeStreamEvent — existing { chunk }, { done, meta }, { error } are preserved)
// ---------------------------------------------------------------------------

export type OrchestratorSseEvent =
  | { chunk: string }
  | { done: true; meta: OrchestratorMeta }
  | { error: string }
  | { progress: string; step: OrchestratorStep }
  | { plan: string }
  | { manifest: string[] }
  | { batchStart: number; total: number; files: string[] }
  | { batchDone: number; files: string[] }
  | { images: SectionImageMeta[] };

export type OrchestratorStep =
  | 'intent'
  | 'plan'
  | 'manifest'
  | 'batch'
  | 'merge'
  | 'validate'
  | 'repair'
  | 'checkpoint'
  | 'images'
  | 'queued'
  | 'done';

/** Wire-compatible with AiCodeMeta in supabaseAiClient.ts — existing fields preserved */
export interface OrchestratorMeta {
  projectState?: ProjectStatePayload;
  /** Existing: true when generation degraded to fallback. */
  fallbackUsed?: boolean;
  /** Existing: true when batch generation was cut short. */
  incomplete?: boolean;
  /** Existing: true when AI planning failed and default plan was used. */
  planFallback?: boolean;
  /** Existing: human-readable reason for degraded state. */
  fallbackReason?: string;
  /** NEW: explicit result state — never silently collapsed. */
  resultState: ResultState;
  /** NEW: checkpoint version written (if any). */
  checkpointVersion?: number;
  /** NEW: batches completed out of total. */
  batchesCompleted?: number;
  batchesTotal?: number;
  /** Phase 2: AI-generated image metadata (one entry per planned section). */
  images?: SectionImageMeta[];
  imagesGenerated?: number;
  imagesFailed?: number;
  /** Phase 3: correlation ID — matches X-Request-Id response header for log tracing. */
  requestId?: string;
  /** Phase 3: number of repair passes actually executed (0 if no repair needed). */
  repairAttempts?: number;
  /** Machine-readable failure reasons when resultState !== success */
  failureCodes?: string[];
  /** True when repair used OpenAI after Anthropic billing/credit failure */
  repairOpenAiFallback?: boolean;
  /** AI-generated dashboard seed data returned from batch executor. */
  dataPayload?: { categoryEntities?: unknown; dataCollections?: unknown };
}

/** Non-streaming JSON response */
export interface OrchestratorResponse {
  output: string;
  projectState?: ProjectStatePayload;
  meta: OrchestratorMeta;
}

// ---------------------------------------------------------------------------
// Phase 2: Image metadata
// ---------------------------------------------------------------------------

export type ImageIntent = 'ai-generated' | 'real' | 'none';
export type ImageStatus = 'generated' | 'failed' | 'pending' | 'skipped';

export interface SectionImageMeta {
  sectionId: string;
  sectionLabel: string;
  intent: ImageIntent;
  prompt?: string;
  alt?: string;
  url?: string;
  status: ImageStatus;
  revisedPrompt?: string;
}

// ---------------------------------------------------------------------------
// Phase 2: Language gate response
// ---------------------------------------------------------------------------

/** Returned instead of SSE/JSON when languageChoice is required before generation. */
export interface LanguageGateResponse {
  requiresLanguageChoice: true;
  question: string;
  options: Array<{ value: string; label: string }>;
  meta: { resultState: 'needs_input' };
}

// ---------------------------------------------------------------------------
// Phase 2: Standalone batch retry endpoint
// ---------------------------------------------------------------------------

export interface BatchEndpointRequest {
  /** Files to generate in this batch */
  batchFiles: string[];
  /** Full manifest for the project */
  manifest: string[];
  /** The plan text (from previous AGENT planning step) */
  plan: string;
  /** User prompt */
  prompt: string;
  /** Current project state (for context / already-generated files) */
  projectState?: ProjectStatePayload;
  projectId?: string;
  category?: string;
  businessContext?: OrchestrateRequest['businessContext'];
  uiLanguage?: string;
  languageChoice?: string;
  conversationSummary?: string;
  /** Model preference (same as OrchestrateRequest.model) */
  model?: string;
  /** Index of this batch in the manifest split (for logging/diagnostics) */
  batchIndex?: number;
}

export interface BatchEndpointResponse {
  files: Array<{ path: string; content: string }>;
  changedPaths: string[];
  resultState: ResultState;
  validationErrors: ValidationError[];
  batchIndex?: number;
  diagnostics?: { filesExpected: number; filesGenerated: number };
}

// ---------------------------------------------------------------------------
// Prompt building context
// ---------------------------------------------------------------------------

export interface PromptContext {
  mode: OrchestrateRequest['mode'];
  prompt: string;
  category: string;
  categoryLower: 'restaurant' | 'salon' | 'supermarket' | 'unknown';
  businessContext?: OrchestrateRequest['businessContext'];
  uiLanguage?: string;
  /** Assistant reply language (separate from site content / uiLanguage). */
  responseLanguage?: string;
  /** Phase 2: user's language choice ('single' | 'multi' | locale string) */
  languageChoice?: string;
  /** Explicit selected target languages from UI (subset of en/ar/nl/de). */
  languages?: string[];
  existingFiles?: ProjectFiles;
  conversationSummary?: string;
  recentTurns?: OrchestrateRequest['recentTurns'];
  /** Phase 2: AI-generated images to embed in batch prompts */
  images?: SectionImageMeta[];
}

// ---------------------------------------------------------------------------
// Model routing
// ---------------------------------------------------------------------------

export type ModelPhase = 'plan' | 'generate' | 'repair' | 'ask';
export type ModelProvider = 'openai' | 'claude';

export interface ResolvedModel {
  provider: ModelProvider;
  modelId: string;
  phase: ModelPhase;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export type ValidationErrorType =
  | 'INVALID_IMPORTS'
  | 'INVALID_LOCAL_IMPORTS'
  | 'INVALID_GENERATED_CODE'
  | 'SYNTAX_PARSE_ERROR'
  | 'MANIFEST_INCOMPLETE';

export interface ValidationError {
  type: ValidationErrorType;
  message: string;
  failedFile?: string;
  failedImport?: string;
  failedPattern?: string;
  failureClass?:
    | 'INVALID_INVENTED_RUNTIME_OBJECT'
    | 'INVALID_MULTILINGUAL_RENDER'
    | 'MISSING_DEFAULT_EXPORT'
    | 'INVALID_PLATFORM_METHOD'
    | 'CATEGORY_WRONG_PLATFORM_METHOD';
  reason?: string;
  expectedFix?: string;
}

export interface ValidationReport {
  valid: boolean;
  errors: ValidationError[];
}

// ---------------------------------------------------------------------------
// SSE stream handle
// ---------------------------------------------------------------------------

export interface SseStream {
  write: (event: OrchestratorSseEvent) => void;
  ping: () => void;
  end: (meta: OrchestratorMeta) => void;
  res: Response;
  closed: boolean;
}

// ---------------------------------------------------------------------------
// Batch executor
// ---------------------------------------------------------------------------

export interface BatchResult {
  files: ProjectFiles;
  resultState: ResultState;
  batchesCompleted: number;
  batchesTotal: number;
  planFallback?: boolean;
  fallbackUsed?: boolean;
  incomplete?: boolean;
  fallbackReason?: string;
  checkpointVersion?: number;
  /** Phase 2: image metadata from image planner */
  images?: SectionImageMeta[];
  imagesGenerated?: number;
  imagesFailed?: number;
  /** Phase 3: number of repair passes executed */
  repairAttempts?: number;
  failureCodes?: string[];
  repairOpenAiFallback?: boolean;
  /** AI-generated dashboard seed data (categoryEntities + dataCollections). */
  dataPayload?: { categoryEntities?: unknown; dataCollections?: unknown };
}
