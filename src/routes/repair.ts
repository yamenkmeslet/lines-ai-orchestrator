/**
 * POST /api/ai/repair — explicit repair shortcut route.
 * For when the frontend already has a build error and wants direct repair.
 */

import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { initSse, startPingInterval } from '../middleware/sse';
import { buildSystemPrompt, buildRepairPrompt, buildRepairSnippetPrompt } from '../core/prompt-builder';
import { validateAll } from '../core/validator';
import { sanitizeProject } from '../core/sanitizer';
import { mergeFiles, filesToArray, arrayToFiles } from '../core/merge';
import { repairProject } from '../core/repairer';
import { writeCheckpoint, serializeProjectToCheckpoint } from '../lib/supabase';
import { callRepairCompletion } from '../core/call-model';
import { parseMultiFileResponse } from '../lib/parse-multi-file';
import { normalizeCategoryLower } from '../platform/category-map';
import type { OrchestrateRequest, PromptContext, RepairIssueWire } from '../types';

export const repairRouter = Router();

repairRouter.post('/', requireAuth, async (req: Request, res: Response) => {
  const body = req.body as Partial<OrchestrateRequest>;

  if (!body.buildError && !body.projectState) {
    res.status(400).json({ error: 'buildError or projectState required' });
    return;
  }

  const useStream = body.stream === true;
  const sse = useStream ? initSse(res) : undefined;
  const stopPing = sse ? startPingInterval(sse) : undefined;

  const existingFiles = body.projectState?.files ? arrayToFiles(body.projectState.files) : {};
  const ctx: PromptContext = {
    mode: 'repair',
    prompt: body.prompt ?? 'Fix the build error.',
    category: body.category ?? 'UNKNOWN',
    categoryLower: normalizeCategoryLower(body.category ?? ''),
    businessContext: body.businessContext,
    uiLanguage: body.uiLanguage,
    existingFiles,
    conversationSummary: body.conversationSummary,
    recentTurns: body.recentTurns,
  };

  console.log(`[repair] explicit repair, failureType=${body.buildFailureType ?? 'unknown'}, failedFile=${body.failedFile ?? 'none'}`);

  try {
    if (sse && !sse.closed) sse.write({ progress: 'Analyzing error...', step: 'repair' });

    const useSnippetPrompt =
      (body.repairMode === 'validation_repair' || body.repairMode === 'build_repair') &&
      body.repairContextMode !== 'legacy_full' &&
      Array.isArray(body.repairIssues) &&
      body.repairIssues.length > 0 &&
      body.repairSnippetsByFile &&
      Object.keys(body.repairSnippetsByFile).length > 0;

    const repairCtx: PromptContext = { ...ctx, existingFiles };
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
          body.repairMode as 'validation_repair' | 'build_repair',
          body.repairIssues as RepairIssueWire[],
          body.repairSnippetsByFile as Record<string, string>,
          body.repairRelatedContext,
          (body.repairLogDigest ?? body.buildError ?? '').trim() || '(no digest)',
          {
            buildFailureType: body.buildFailureType,
            failedFile: body.failedFile,
            failedImport: body.failedImport,
            failedPattern: body.failedPattern,
            expectedFix: body.expectedFix,
            failureReason: body.failureReason,
          }
        )
      : buildRepairPrompt(
          repairCtx,
          body.buildError ?? '',
          body.failedFile,
          body.failedImport,
          body.buildFailureType,
          body.failedPattern,
          body.expectedFix,
          body.failureReason,
          body.preBuildValidationIssues
        );

    const { raw, usedOpenAiFallback: repairUsedOpenAiFallback } = await callRepairCompletion(
      systemPrompt,
      userPrompt,
      body.model,
      {}
    );
    if (repairUsedOpenAiFallback) {
      console.warn('[repair-route] OpenAI fallback used after Anthropic billing/credit or access failure');
    }

    if (sse && !sse.closed) {
      for (const chunk of (raw.match(/.{1,200}/g) ?? [])) {
        if (sse.closed) break;
        sse.write({ chunk });
      }
    }

    const repairFiles = parseMultiFileResponse(raw);
    const { files: merged } = mergeFiles(existingFiles, repairFiles, 'repair');
    const sanitized = sanitizeProject(merged);
    const validation = validateAll(sanitized, body.category);

    let finalFiles = sanitized;
    let fallbackUsed = false;
    let fallbackReason: string | undefined;
    let nestedRepairFallback = false;

    if (!validation.valid && !useSnippetPrompt) {
      const secondPass = await repairProject(sanitized, validation.errors, ctx, undefined, undefined, sse, body.model);
      finalFiles = secondPass.files;
      nestedRepairFallback = Boolean(secondPass.repairOpenAiFallback);
      if (!secondPass.repaired) {
        fallbackUsed = true;
        fallbackReason = secondPass.remainingErrors.map((e) => e.message).join('; ');
      }
    } else if (!validation.valid && useSnippetPrompt) {
      fallbackReason = validation.errors.map((e) => e.message).join('; ');
    }

    const finalValidation = validateAll(finalFiles, body.category);
    const resultState = Object.keys(finalFiles).length === 0
      ? 'failed'
      : finalValidation.valid ? 'success' : 'degraded';

    let checkpointVersion: number | undefined;
    if (body.projectId && Object.keys(finalFiles).length > 0 && resultState !== 'degraded') {
      const cp = await writeCheckpoint(
        body.projectId,
        serializeProjectToCheckpoint(finalFiles),
        body.category ?? 'restaurant'
      ).catch(() => null);
      if (cp) checkpointVersion = cp.version;
    }

    const meta = {
      projectState: { files: filesToArray(finalFiles), projectId: body.projectId, category: ctx.categoryLower, updatedAt: Date.now() },
      resultState,
      fallbackUsed,
      fallbackReason,
      checkpointVersion,
      ...(repairUsedOpenAiFallback || nestedRepairFallback ? { repairOpenAiFallback: true as const } : {}),
    } as const;

    console.log(`[repair] result: ${resultState}`);
    stopPing?.();

    if (sse) {
      sse.end(meta);
    } else {
      res.json({
        output: resultState === 'success' ? 'Repair complete.' : `Repair ${resultState}: ${fallbackReason ?? ''}`,
        meta,
      });
    }
  } catch (err) {
    stopPing?.();
    const message = err instanceof Error ? err.message : 'Repair failed';
    console.error('[repair] error:', message);
    if (sse) {
      sse.write({ error: message });
      sse.end({ resultState: 'failed', fallbackUsed: true, fallbackReason: message });
    } else {
      res.status(500).json({ error: message });
    }
  }
});
