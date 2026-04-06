/**
 * POST /api/ai/batch — standalone batch retry endpoint.
 *
 * Generates a single batch of files without running the full AGENT pipeline.
 * Designed for browser-driven retries when individual batches fail during AGENT mode.
 *
 * Request: BatchEndpointRequest
 * Response: BatchEndpointResponse
 */

import { Router } from 'express';
import type { Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { selectModel } from '../core/model-router';
import { buildSystemPrompt, buildBatchPrompt } from '../core/prompt-builder';
import { validateAll, validateManifestAgainstFiles } from '../core/validator';
import { sanitizeProject } from '../core/sanitizer';
import { mergeFiles, filesToArray, arrayToFiles } from '../core/merge';
import { callOpenAI } from '../lib/openai';
import { callClaude } from '../lib/claude';
import { parseMultiFileResponse } from '../lib/parse-multi-file';
import { normalizeCategoryLower } from '../platform/category-map';
import type { BatchEndpointRequest, BatchEndpointResponse, PromptContext } from '../types';

export const batchRouter = Router();

batchRouter.post('/', requireAuth, async (req: Request, res: Response) => {
  const body = req.body as BatchEndpointRequest;

  if (!body.batchFiles?.length || !body.manifest?.length || !body.plan || !body.prompt) {
    res.status(400).json({ error: 'batchFiles, manifest, plan, and prompt are required' });
    return;
  }

  const batchLabel = `batch[${body.batchIndex ?? '?'}]`;
  console.log(
    `[batch] standalone retry ${batchLabel}: files=${body.batchFiles.join(', ')} category=${body.category ?? 'unknown'}`
  );

  const existingFiles = body.projectState?.files ? arrayToFiles(body.projectState.files) : {};

  const ctx: PromptContext = {
    mode: 'agent',
    prompt: body.prompt,
    category: body.category ?? 'UNKNOWN',
    categoryLower: normalizeCategoryLower(body.category ?? ''),
    businessContext: body.businessContext,
    uiLanguage: body.uiLanguage,
    languageChoice: body.languageChoice,
    existingFiles,
    conversationSummary: body.conversationSummary,
  };

  try {
    const systemPrompt = buildSystemPrompt(ctx);
    const userPrompt = buildBatchPrompt(ctx, body.plan, body.manifest, body.batchFiles, existingFiles);

    const resolved = selectModel(body.model, 'generate');
    let raw: string;

    if (resolved.provider === 'claude') {
      raw = await callClaude(
        systemPrompt,
        [{ role: 'user', content: userPrompt }],
        resolved.modelId,
        { maxTokens: 8192 }
      );
    } else {
      raw = await callOpenAI(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        resolved.modelId,
        { maxTokens: 8192 }
      );
    }

    const parsedFiles = parseMultiFileResponse(raw);
    const fileCount = Object.keys(parsedFiles).length;

    if (fileCount === 0) {
      console.warn(`[batch] standalone retry ${batchLabel}: model returned no files`);
      const response: BatchEndpointResponse = {
        files: filesToArray(existingFiles),
        changedPaths: [],
        resultState: 'failed',
        validationErrors: [],
        batchIndex: body.batchIndex,
        diagnostics: { filesExpected: body.batchFiles.length, filesGenerated: 0 },
      };
      res.json(response);
      return;
    }

    const { files: merged, changedPaths } = mergeFiles(existingFiles, parsedFiles, 'replace-all');
    const sanitized = sanitizeProject(merged);
    const validation = validateAll(sanitized, ctx.category);
    const batchManifestOk = validateManifestAgainstFiles(body.batchFiles, sanitized);
    const allErrors = [...batchManifestOk.errors, ...validation.errors];
    const resultState =
      batchManifestOk.valid && validation.valid ? 'success' : 'degraded';

    console.log(
      `[batch] standalone retry ${batchLabel}: ${resultState}, ${fileCount} files, ` +
        `${allErrors.length} validation error(s)`
    );

    const response: BatchEndpointResponse = {
      files: filesToArray(sanitized),
      changedPaths,
      resultState,
      validationErrors: allErrors,
      batchIndex: body.batchIndex,
      diagnostics: { filesExpected: body.batchFiles.length, filesGenerated: fileCount },
    };
    res.json(response);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Batch execution failed';
    console.error(`[batch] standalone retry ${batchLabel} error:`, message);
    res.status(500).json({ error: message });
  }
});
