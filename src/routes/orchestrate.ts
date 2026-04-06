/**
 * POST /api/ai/orchestrate — main mode router.
 * Handles ask, agent, edit, and repair modes.
 * Supports both SSE streaming and JSON responses.
 */

import type { Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { initSse, startPingInterval } from '../middleware/sse';
import { executeBatches } from '../core/batch-executor';
import { callModel, callRepairCompletion } from '../core/call-model';
import {
  buildSystemPrompt,
  buildAskPrompt,
  buildEditPrompt,
  buildRepairPrompt,
  buildRepairSnippetPrompt,
} from '../core/prompt-builder';
import { validateAll } from '../core/validator';
import { sanitizeProject } from '../core/sanitizer';
import { mergeFiles, filesToArray, arrayToFiles } from '../core/merge';
import { repairProject } from '../core/repairer';
import { applyDeterministicMultilingualRepair } from '../core/deterministic-multilingual-repair';
import { writeCheckpoint, serializeProjectToCheckpoint } from '../lib/supabase';
import { parseMultiFileResponse } from '../lib/parse-multi-file';
import { normalizeCategoryLower } from '../platform/category-map';
import { isProjectLocked, acquireProjectLock } from '../middleware/project-lock';
import type {
  OrchestrateRequest,
  OrchestratorMeta,
  OrchestratorResponse,
  LanguageGateResponse,
  ProjectFiles,
  PromptContext,
  RepairIssueWire,
  SseStream,
} from '../types';
import { Router } from 'express';

export const orchestrateRouter = Router();

function normalizeLanguageList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(['en', 'ar', 'nl', 'de']);
  const out = raw
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.trim().toLowerCase())
    .filter((x) => allowed.has(x));
  return Array.from(new Set(out));
}

orchestrateRouter.post('/', requireAuth, async (req: Request, res: Response) => {
  const body = req.body as OrchestrateRequest;
  // Phase 3: request correlation ID (set by index.ts middleware)
  const requestId = (req as Request & { requestId?: string }).requestId ?? 'unknown';

  if (!body.mode || !body.prompt) {
    res.status(400).json({ error: 'mode and prompt are required' });
    return;
  }

  // -----------------------------------------------------------------------
  // Phase 2: Language gate — check BEFORE opening SSE stream
  // -----------------------------------------------------------------------
  const normalizedLanguages = normalizeLanguageList(body.languages);
  const resolvedLanguageChoice =
    body.languageChoice ??
    (normalizedLanguages.length > 1 ? 'multi' : normalizedLanguages.length === 1 ? 'single' : undefined);
  if (body.mode === 'agent') {
    const existingFileCount = body.projectState?.files?.length ?? 0;
    const isNewSite = existingFileCount === 0;

    if (isNewSite && !resolvedLanguageChoice) {
      const gateResponse: LanguageGateResponse = {
        requiresLanguageChoice: true,
        question: 'How should the site content language be structured?',
        options: [
          { value: 'single', label: 'Single language (recommended)' },
          { value: 'multi', label: 'Multiple languages (multilingual site)' },
        ],
        meta: { resultState: 'needs_input' },
      };
      console.log('[ai-orchestrator] language gate triggered — returning requiresLanguageChoice');
      res.json(gateResponse);
      return;
    }
  }

  // -----------------------------------------------------------------------
  // Phase 2: Project lock — prevent overlapping AGENT runs
  // -----------------------------------------------------------------------
  const useStream = body.stream === true;
  let releaseLock: (() => void) | undefined;

  // Modes that mutate project state need per-project concurrency protection
  const needsProjectLock = (body.mode === 'agent' || body.mode === 'edit' || body.mode === 'repair') && Boolean(body.projectId);

  if (needsProjectLock) {
    // For non-streaming mode: reject immediately if locked (don't make user wait)
    if (!useStream && isProjectLocked(body.projectId!)) {
      res.status(429).json({
        error: 'Another generation request is already running for this project. Please wait and try again.',
        blocked: true,
      });
      return;
    }
  }

  let sse: SseStream | undefined;
  let stopPing: (() => void) | undefined;

  if (useStream) {
    sse = initSse(res);
    stopPing = startPingInterval(sse);
  }

  // Acquire project lock (may queue for streaming mode)
  if (needsProjectLock) {
    if (isProjectLocked(body.projectId!)) {
      // Streaming: emit queued event while we wait
      if (sse && !sse.closed) {
        sse.write({ progress: 'Waiting for previous request to complete...', step: 'queued' });
      }
    }

    const lockResult = await acquireProjectLock(body.projectId!);

    if (!lockResult.acquired) {
      const errMsg = 'Request queue is full. Another generation is in progress — please try again shortly.';
      console.warn(`[ai-orchestrator] project lock blocked for ${body.projectId}`);
      if (sse) {
        stopPing?.();
        sse.write({ error: errMsg });
        sse.end({ resultState: 'failed', fallbackReason: 'project_locked' });
      } else {
        res.status(429).json({ error: errMsg, blocked: true });
      }
      return;
    }

    releaseLock = lockResult.release;
  }

  try {
    const existingFiles = body.projectState?.files
      ? arrayToFiles(body.projectState.files)
      : {};

    const ctx: PromptContext = {
      mode: body.mode,
      prompt: body.prompt,
      category: body.category ?? 'UNKNOWN',
      categoryLower: normalizeCategoryLower(body.category ?? ''),
      businessContext: body.businessContext,
      uiLanguage: body.uiLanguage,
      responseLanguage: body.responseLanguage,
      languageChoice: resolvedLanguageChoice,
      languages: normalizedLanguages,
      existingFiles,
      conversationSummary: body.conversationSummary,
      recentTurns: body.recentTurns,
    };

    console.log(
      `[ai-orchestrator] [req:${requestId}] mode=${body.mode} category=${body.category ?? 'unknown'} ` +
        `stream=${useStream} languageChoice=${body.languageChoice ?? 'none'} enableImages=${body.enableImages ?? false}`
    );

    let meta: OrchestratorMeta;
    let output = '';

    switch (body.mode) {
      case 'ask': {
        const result = await handleAsk(ctx, body.model);
        output = result.output;
        meta = result.meta;
        break;
      }
      case 'agent': {
        const result = await handleAgent(ctx, body.model, body.projectId, sse, body.enableImages ?? false, requestId);
        output = result.output;
        meta = result.meta;
        break;
      }
      case 'edit': {
        const result = await handleEdit(ctx, body.model, body.projectId, {
          targetFile: body.targetFile,
          selection: body.selection,
        }, sse);
        output = result.output;
        meta = result.meta;
        break;
      }
      case 'repair': {
        const result = await handleRepair(ctx, body.model, body.projectId, {
          buildError: body.buildError ?? '',
          buildFailureType: body.buildFailureType,
          failedFile: body.failedFile,
          failedImport: body.failedImport,
          failedPattern: body.failedPattern,
          expectedFix: body.expectedFix,
          failureReason: body.failureReason,
          preBuildValidationIssues: body.preBuildValidationIssues,
          repairMode: body.repairMode,
          repairIssues: body.repairIssues,
          repairSnippetsByFile: body.repairSnippetsByFile,
          repairRelatedContext: body.repairRelatedContext,
          repairLogDigest: body.repairLogDigest,
          repairContextMode: body.repairContextMode,
          repairNarrativeHint: body.repairNarrativeHint,
        }, sse);
        output = result.output;
        meta = result.meta;
        break;
      }
      default: {
        const _exhaustive: never = body.mode;
        res.status(400).json({ error: `Unknown mode: ${String(_exhaustive)}` });
        return;
      }
    }

    if (useStream && sse) {
      sse.end(meta);
    } else {
      const response: OrchestratorResponse = { output, meta };
      res.json(response);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal error';
    console.error(`[ai-orchestrator] [req:${requestId}] unhandled error:`, message);
    if (useStream && sse) {
      sse.write({ error: message });
      sse.end({ resultState: 'failed', fallbackUsed: true, fallbackReason: message, requestId });
    } else {
      res.status(500).json({ error: message });
    }
  } finally {
    stopPing?.();
    releaseLock?.();
  }
});

// ---------------------------------------------------------------------------
// Mode handlers
// ---------------------------------------------------------------------------

async function handleAsk(
  ctx: PromptContext,
  modelPref: string | undefined
): Promise<{ output: string; meta: OrchestratorMeta }> {
  const systemPrompt = buildSystemPrompt(ctx);
  const userPrompt = buildAskPrompt(ctx);
  const output = await callModel(systemPrompt, userPrompt, modelPref, 'ask');
  return {
    output,
    meta: { resultState: 'success' },
  };
}

async function handleAgent(
  ctx: PromptContext,
  modelPref: string | undefined,
  projectId: string | undefined,
  sse?: SseStream,
  enableImages = false,
  requestId?: string
): Promise<{ output: string; meta: OrchestratorMeta }> {
  const result = await executeBatches(ctx, modelPref, projectId, sse, enableImages);

  const meta: OrchestratorMeta = {
    projectState: {
      files: filesToArray(result.files),
      projectId,
      category: ctx.categoryLower,
      updatedAt: Date.now(),
    },
    resultState: result.resultState,
    fallbackUsed: result.fallbackUsed,
    incomplete: result.incomplete,
    planFallback: result.planFallback,
    fallbackReason: result.fallbackReason,
    checkpointVersion: result.checkpointVersion,
    batchesCompleted: result.batchesCompleted,
    batchesTotal: result.batchesTotal,
    images: result.images,
    imagesGenerated: result.imagesGenerated,
    imagesFailed: result.imagesFailed,
    repairAttempts: result.repairAttempts,
    requestId,
    ...(result.failureCodes && result.failureCodes.length > 0 ? { failureCodes: result.failureCodes } : {}),
    ...(result.repairOpenAiFallback ? { repairOpenAiFallback: true } : {}),
    ...(result.dataPayload ? { dataPayload: result.dataPayload } : {}),
  };

  const fileCount = Object.keys(result.files).length;
  const output = result.resultState === 'success'
    ? `Site generated successfully with ${fileCount} files.`
    : `Site generation ${result.resultState}: ${fileCount} files produced. ${result.fallbackReason ?? ''}`.trim();

  return { output, meta };
}

async function handleEdit(
  ctx: PromptContext,
  modelPref: string | undefined,
  projectId: string | undefined,
  opts: { targetFile?: string; selection?: string },
  sse?: SseStream
): Promise<{ output: string; meta: OrchestratorMeta }> {
  if (sse && !sse.closed) sse.write({ progress: 'Applying edit...', step: 'batch' });

  const editCtx: PromptContext = {
    ...ctx,
    existingFiles: ctx.existingFiles,
  };

  const systemPrompt = buildSystemPrompt(editCtx);
  const userPrompt = buildEditPrompt(editCtx);

  const raw = await callModel(systemPrompt, userPrompt, modelPref, 'generate');

  if (sse && !sse.closed) {
    const chunks = raw.match(/.{1,200}/g) ?? [];
    for (const chunk of chunks) {
      if (sse.closed) break;
      sse.write({ chunk });
    }
  }

  const incomingFiles = parseMultiFileResponse(raw);
  const { files: merged } = mergeFiles(ctx.existingFiles ?? {}, incomingFiles, 'patch');
  const sanitized = sanitizeProject(merged);
  const validation = validateAll(sanitized, ctx.category);

  let finalFiles: ProjectFiles = sanitized;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;

  if (!validation.valid) {
    if (sse && !sse.closed) sse.write({ progress: 'Repairing edit...', step: 'repair' });
    const repaired = await repairProject(sanitized, validation.errors, editCtx, undefined, undefined, sse, modelPref);
    finalFiles = repaired.files;
    if (!repaired.repaired) {
      fallbackUsed = true;
      fallbackReason = repaired.remainingErrors.map((e) => e.message).join('; ');
    }
  }

  // Determine resultState BEFORE checkpoint so we can skip checkpointing broken output.
  const resultState = Object.keys(finalFiles).length === 0
    ? 'failed'
    : fallbackUsed ? 'degraded' : 'success';

  // Only checkpoint usable output — degraded means repair failed and site cannot build.
  let checkpointVersion: number | undefined;
  if (projectId && Object.keys(finalFiles).length > 0 && resultState !== 'degraded') {
    const cp = await writeCheckpoint(projectId, serializeProjectToCheckpoint(finalFiles), ctx.categoryLower).catch(() => null);
    if (cp) checkpointVersion = cp.version;
  }

  const changedFiles = Object.keys(incomingFiles);
  const output = resultState === 'success'
    ? `Edit applied: ${changedFiles.join(', ')}`
    : `Edit ${resultState}: ${fallbackReason ?? ''}`.trim();

  return {
    output,
    meta: {
      projectState: {
        files: filesToArray(finalFiles),
        projectId,
        category: ctx.categoryLower,
        updatedAt: Date.now(),
      },
      resultState,
      fallbackUsed,
      fallbackReason,
      checkpointVersion,
    },
  };
}

async function handleRepair(
  ctx: PromptContext,
  modelPref: string | undefined,
  projectId: string | undefined,
  opts: {
    buildError: string;
    buildFailureType?: string;
    failedFile?: string;
    failedImport?: string;
    failedPattern?: string;
    expectedFix?: string;
    failureReason?: string;
    preBuildValidationIssues?: string;
    repairMode?: 'validation_repair' | 'build_repair';
    repairIssues?: RepairIssueWire[];
    repairSnippetsByFile?: Record<string, string>;
    repairRelatedContext?: Record<string, string>;
    repairLogDigest?: string;
    repairContextMode?: 'legacy_full' | 'minimal';
    repairNarrativeHint?: string;
  },
  sse?: SseStream
): Promise<{ output: string; meta: OrchestratorMeta }> {
  if (sse && !sse.closed) sse.write({ progress: 'Analyzing build error...', step: 'repair' });
  console.log(`[repair] buildFailureType=${opts.buildFailureType ?? 'unknown'} failedFile=${opts.failedFile ?? 'none'}`);

  let workingFiles: ProjectFiles = { ...(ctx.existingFiles ?? {}) };
  if (opts.failedFile && opts.failedPattern) {
    if (sse && !sse.closed) sse.write({ progress: 'Applying deterministic multilingual patch...', step: 'repair' });
    const deterministic = applyDeterministicMultilingualRepair(workingFiles, {
      failedFile: opts.failedFile,
      failedPattern: opts.failedPattern,
    });
    if (deterministic.applied && deterministic.files && deterministic.verified) {
      const deterministicFiles = sanitizeProject(deterministic.files);
      const deterministicValidation = validateAll(deterministicFiles, ctx.category);
      if (deterministicValidation.valid) {
        let checkpointVersion: number | undefined;
        if (projectId && Object.keys(deterministicFiles).length > 0) {
          const cp = await writeCheckpoint(projectId, serializeProjectToCheckpoint(deterministicFiles), ctx.categoryLower).catch(() => null);
          if (cp) checkpointVersion = cp.version;
        }
        return {
          output: `Deterministic repair complete: ${opts.failedFile}`,
          meta: {
            projectState: {
              files: filesToArray(deterministicFiles),
              projectId,
              category: ctx.categoryLower,
              updatedAt: Date.now(),
            },
            resultState: 'success',
            checkpointVersion,
          },
        };
      }
      workingFiles = deterministicFiles;
    } else if (deterministic.applied && !deterministic.verified) {
      return {
        output: 'Repair failed: deterministic patch verification failed.',
        meta: {
          projectState: {
            files: filesToArray(workingFiles),
            projectId,
            category: ctx.categoryLower,
            updatedAt: Date.now(),
          },
          resultState: 'failed',
          fallbackUsed: true,
          fallbackReason: deterministic.reason ?? 'deterministic_patch_verification_failed',
        },
      };
    }
  }

  const useSnippetPrompt =
    (opts.repairMode === 'validation_repair' || opts.repairMode === 'build_repair') &&
    opts.repairContextMode !== 'legacy_full' &&
    Array.isArray(opts.repairIssues) &&
    opts.repairIssues.length > 0 &&
    opts.repairSnippetsByFile &&
    Object.keys(opts.repairSnippetsByFile).length > 0;

  const repairCtx: PromptContext = {
    ...ctx,
    existingFiles: workingFiles,
  };

  const thinCtx: PromptContext = {
    ...ctx,
    existingFiles: {},
    businessContext: undefined,
    conversationSummary: undefined,
    recentTurns: undefined,
  };

  const systemPrompt = buildSystemPrompt(useSnippetPrompt ? thinCtx : repairCtx);
  const userPrompt = useSnippetPrompt
    ? buildRepairSnippetPrompt(
        thinCtx,
        opts.repairMode!,
        opts.repairIssues!,
        opts.repairSnippetsByFile!,
        opts.repairRelatedContext,
        (opts.repairLogDigest ?? opts.buildError ?? '').trim() || '(no digest)',
        {
          buildFailureType: opts.buildFailureType,
          failedFile: opts.failedFile,
          failedImport: opts.failedImport,
          failedPattern: opts.failedPattern,
          expectedFix: opts.expectedFix,
          failureReason: opts.failureReason,
        }
      )
    : buildRepairPrompt(
        repairCtx,
        opts.buildError,
        opts.failedFile,
        opts.failedImport,
        opts.buildFailureType,
        opts.failedPattern,
        opts.expectedFix,
        opts.failureReason,
        opts.preBuildValidationIssues
      );

  let finalUserPrompt = userPrompt;
  if (opts.repairNarrativeHint?.trim()) {
    finalUserPrompt +=
      '\n\n--- Repair escalation (follow strictly) ---\n' + opts.repairNarrativeHint.trim();
  }

  const { raw: repairRaw, usedOpenAiFallback: repairUsedOpenAiFallback } = await callRepairCompletion(
    systemPrompt,
    finalUserPrompt,
    modelPref,
    {}
  );
  if (repairUsedOpenAiFallback) {
    console.warn('[repair-mode] OpenAI fallback used after Anthropic billing/credit or access failure');
  }

  if (sse && !sse.closed) {
    const chunks = repairRaw.match(/.{1,200}/g) ?? [];
    for (const chunk of chunks) {
      if (sse.closed) break;
      sse.write({ chunk });
    }
  }

  const repairFiles = parseMultiFileResponse(repairRaw);
  const { files: merged } = mergeFiles(workingFiles, repairFiles, 'repair');
  const sanitized = sanitizeProject(merged);

  // Run a second validation pass after repair
  const validation = validateAll(sanitized, ctx.category);
  let finalFiles: ProjectFiles = sanitized;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;

  let nestedRepairFallback = false;
  if (!validation.valid && !useSnippetPrompt) {
    const secondRepair = await repairProject(sanitized, validation.errors, ctx, undefined, undefined, sse, modelPref);
    finalFiles = secondRepair.files;
    nestedRepairFallback = Boolean(secondRepair.repairOpenAiFallback);
    if (!secondRepair.repaired) {
      fallbackUsed = true;
      fallbackReason = secondRepair.remainingErrors.map((e) => e.message).join('; ');
      console.warn(`[repair] still has errors after second pass: ${fallbackReason}`);
    }
  } else if (!validation.valid && useSnippetPrompt) {
    fallbackReason = validation.errors.map((e) => e.message).join('; ');
    console.warn(`[repair] snippet repair pass left validation issues (Next loop may retry): ${fallbackReason}`);
  }

  // Determine resultState BEFORE checkpoint so we can skip checkpointing broken output.
  const finalValidation = validateAll(finalFiles, ctx.category);
  const resultState = Object.keys(finalFiles).length === 0
    ? 'failed'
    : finalValidation.valid ? 'success' : 'degraded';

  // Only checkpoint usable output — degraded means validation errors remain (site cannot build).
  let checkpointVersion: number | undefined;
  if (projectId && Object.keys(finalFiles).length > 0 && resultState !== 'degraded') {
    const cp = await writeCheckpoint(projectId, serializeProjectToCheckpoint(finalFiles), ctx.categoryLower).catch(() => null);
    if (cp) checkpointVersion = cp.version;
  }

  const output = resultState === 'success'
    ? `Repair complete: ${Object.keys(repairFiles).join(', ')} fixed.`
    : `Repair ${resultState}. ${fallbackReason ?? ''}`.trim();

  console.log(`[repair] result: ${resultState}`);

  return {
    output,
    meta: {
      projectState: {
        files: filesToArray(finalFiles),
        projectId,
        category: ctx.categoryLower,
        updatedAt: Date.now(),
      },
      resultState,
      fallbackUsed,
      fallbackReason,
      checkpointVersion,
      ...(repairUsedOpenAiFallback || nestedRepairFallback
        ? { repairOpenAiFallback: true }
        : {}),
    },
  };
}
