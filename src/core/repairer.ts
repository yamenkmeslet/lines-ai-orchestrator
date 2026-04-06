/**
 * Targeted repair pipeline.
 * Repairs only the files that failed validation — max 2 passes.
 * Does NOT pretend repair succeeded if it failed.
 */

import { buildRepairPrompt, buildSystemPrompt } from './prompt-builder';
import { validateAll } from './validator';
import { mergeFiles } from './merge';
import { callRepairCompletion } from './call-model';
import { parseMultiFileResponse } from '../lib/parse-multi-file';
import type { ProjectFiles, PromptContext, SseStream, ValidationError } from '../types';

const MAX_REPAIR_PASSES = 2;

/**
 * Attempt to repair a project given a list of validation errors.
 * Returns the repaired files (which may still have errors if repair failed).
 * Does NOT report success unless all errors are resolved.
 */
export async function repairProject(
  files: ProjectFiles,
  errors: ValidationError[],
  ctx: PromptContext,
  buildError?: string,
  buildFailureType?: string,
  sse?: SseStream,
  modelPref?: string
): Promise<{
  files: ProjectFiles;
  repaired: boolean;
  remainingErrors: ValidationError[];
  repairAttempts: number;
  repairOpenAiFallback?: boolean;
}> {
  let current = { ...files };
  let remainingErrors = errors;
  let passesRun = 0;
  let repairOpenAiFallback = false;

  for (let pass = 1; pass <= MAX_REPAIR_PASSES; pass++) {
    if (remainingErrors.length === 0) break;
    passesRun = pass;

    // Log each error detail before attempting repair
    for (const e of remainingErrors) {
      console.log(
        `[repair] pass ${pass} error: type=${e.type}` +
          (e.failedFile ? ` file=${e.failedFile}` : '') +
          (e.failedImport ? ` import=${e.failedImport}` : '') +
          ` msg=${e.message}`
      );
    }

    if (sse && !sse.closed) {
      sse.write({ progress: `Repair attempt ${pass}/${MAX_REPAIR_PASSES} (${remainingErrors.length} error(s))...`, step: 'repair' });
    }

    // Build a combined error description
    const errorDesc = buildError ?? remainingErrors
      .map((e) => `${e.type}: ${e.message}`)
      .join('\n');

    // Collect all unique failed files so the repair model sees all broken code at once.
    // Previously only the first failed file was passed, causing each LLM pass to fix just
    // one file while errors in other files remained and triggered additional repair cycles.
    const failedFiles = [...new Set(remainingErrors.filter((e) => e.failedFile).map((e) => e.failedFile!))];
    const failedFile = failedFiles[0];
    const failedImport = remainingErrors.find((e) => e.failedImport)?.failedImport;
    const failureType = buildFailureType ?? remainingErrors[0]?.type;
    const firstError = remainingErrors.find((e) => e.failedPattern);
    const failedPattern = firstError?.failedPattern;
    const expectedFix = firstError?.expectedFix;
    const failureReason = firstError?.reason;

    // Include ALL failing files as context so the model can fix all of them in one pass
    const repairCtx: PromptContext = {
      ...ctx,
      existingFiles: failedFiles.length > 0 ? pickFiles(current, failedFiles) : current,
    };

    const systemPrompt = buildSystemPrompt(repairCtx);
    const userPrompt = buildRepairPrompt(repairCtx, errorDesc, failedFile, failedImport, failureType, failedPattern, expectedFix, failureReason);

    let raw = '';
    try {
      const out = await callRepairCompletion(systemPrompt, userPrompt, modelPref, {});
      raw = out.raw;
      if (out.usedOpenAiFallback) repairOpenAiFallback = true;
    } catch (err) {
      console.error(`[repair] model call failed on pass ${pass}:`, err instanceof Error ? err.message : err);
      break;
    }

    const repairFiles = parseMultiFileResponse(raw);
    if (Object.keys(repairFiles).length === 0) {
      console.warn(`[repair] pass ${pass}: model returned no files — stopping repair`);
      break;
    }

    const { files: merged } = mergeFiles(current, repairFiles, 'repair');
    current = merged;

    const validation = validateAll(current, ctx.category);
    remainingErrors = validation.errors;
    console.log(
      `[repair] pass ${pass}/${MAX_REPAIR_PASSES}: ${remainingErrors.length === 0 ? 'all errors resolved' : `${remainingErrors.length} error(s) remain`}`
    );
  }

  if (remainingErrors.length > 0) {
    for (const e of remainingErrors) {
      console.warn(
        `[repair] UNFIXED: type=${e.type}` +
          (e.failedFile ? ` file=${e.failedFile}` : '') +
          (e.failedImport ? ` import=${e.failedImport}` : '') +
          ` msg=${e.message}`
      );
    }
  }

  return {
    files: current,
    repaired: remainingErrors.length === 0,
    remainingErrors,
    repairAttempts: passesRun,
    ...(repairOpenAiFallback ? { repairOpenAiFallback: true } : {}),
  };
}

function pickFiles(files: ProjectFiles, paths: string[]): ProjectFiles {
  const out: ProjectFiles = {};
  for (const p of paths) {
    if (files[p] !== undefined) out[p] = files[p];
  }
  return out;
}
