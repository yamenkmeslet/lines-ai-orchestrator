/**
 * Full AGENT pipeline:
 * 1. Parse intent
 * 2. Create plan
 * 3. Create manifest
 * 4. Split into batches of N files
 * 5. Generate each batch
 * 6. Merge all batches
 * 7. Sanitize
 * 8. Validate
 * 9. Repair if needed
 * 10. Write checkpoint
 * 11. Return result
 */

import { config } from '../config';
import { createClient } from '@supabase/supabase-js';
import { callModel } from './call-model';
import {
  buildSystemPrompt,
  buildPlanPrompt,
  buildManifestPrompt,
  buildBatchPrompt,
} from './prompt-builder';
import { validateAll, validateManifestAgainstFiles } from './validator';
import { sanitizeProject } from './sanitizer';
import { mergeFiles } from './merge';
import { repairProject } from './repairer';
import { writeCheckpoint, serializeProjectToCheckpoint } from '../lib/supabase';
import { parseMultiFileResponse, extractDataPayloadFromRaw } from '../lib/parse-multi-file';
import { generateSectionImages } from './image-planner';
import type { BatchResult, ProjectFiles, PromptContext, SseStream, SectionImageMeta } from '../types';

// Default manifest used when AI fails to produce a valid manifest
const DEFAULT_MANIFEST = [
  'index.html',
  'src/main.tsx',
  'src/App.tsx',
  'src/components/Hero.tsx',
  'src/components/Services.tsx',
];

let _supabaseClient: ReturnType<typeof createClient> | null = null;

async function ensureProjectState(projectId: string, category: string): Promise<void> {
  if (!config.supabaseUrl || !config.supabaseServiceKey) return;
  if (!_supabaseClient) {
    _supabaseClient = createClient(config.supabaseUrl, config.supabaseServiceKey, {
      auth: { persistSession: false },
    });
  }
  const client = _supabaseClient as unknown as { from: (table: string) => any };
  const { error } = await client
    .from('ai_project_state')
    .upsert(
      {
        project_id: projectId,
        state: { projectId, category, files: [], version: 0, updatedAt: Date.now() },
      },
      { onConflict: 'project_id' }
    );
  if (error) {
    throw new Error(`[checkpoint] ensureProjectState failed: ${error.message}`);
  }
}

/**
 * Split a manifest into batches, ensuring bootstrap files go first.
 */
function splitIntoBatches(manifest: string[], batchSize: number): string[][] {
  const BOOTSTRAP = ['index.html', 'src/main.tsx', 'src/App.tsx'];
  const first: string[] = [];
  const rest: string[] = [];

  for (const f of manifest) {
    if (BOOTSTRAP.includes(f)) first.push(f);
    else rest.push(f);
  }

  const ordered = [...first, ...rest];
  const batches: string[][] = [];
  for (let i = 0; i < ordered.length; i += batchSize) {
    batches.push(ordered.slice(i, i + batchSize));
  }
  return batches;
}

/**
 * Run the full AGENT batch pipeline.
 * @param enableImages - Phase 2: generate AI hero/about images via DALL-E (opt-in)
 */
export async function executeBatches(
  ctx: PromptContext,
  modelPref: string | undefined,
  projectId: string | undefined,
  sse?: SseStream,
  enableImages = false
): Promise<BatchResult> {
  const batchSize = config.batchSize;
  const systemPrompt = buildSystemPrompt(ctx);

  // -----------------------------------------------------------------------
  // Step 1: Create plan
  // -----------------------------------------------------------------------
  if (sse && !sse.closed) {
    sse.write({ progress: 'Creating site plan...', step: 'plan' });
  }
  console.log('[plan] generating plan...');

  let plan = '';
  try {
    plan = await callModel(systemPrompt, buildPlanPrompt(ctx), modelPref, 'plan', { maxTokens: 800 });
    console.log('[plan] plan generated, length:', plan.length);
    if (sse && !sse.closed) sse.write({ plan });
  } catch (err) {
    console.error('[plan] plan generation failed:', err instanceof Error ? err.message : err);
    plan = 'Proceeding with default site structure.';
    if (sse && !sse.closed) sse.write({ progress: 'Plan generation failed, using defaults', step: 'plan' });
  }

  // -----------------------------------------------------------------------
  // Step 1b: Generate AI images (Phase 2, opt-in)
  // -----------------------------------------------------------------------
  let sectionImages: SectionImageMeta[] = [];

  if (enableImages && config.openaiApiKey) {
    if (sse && !sse.closed) {
      sse.write({ progress: 'Generating hero images...', step: 'images' });
    }
    try {
      sectionImages = await generateSectionImages(plan, ctx);
      if (sectionImages.length > 0 && sse && !sse.closed) {
        sse.write({ images: sectionImages });
      }
      console.log(
        `[preview] image generation done: ${sectionImages.filter((i) => i.status === 'generated').length}/${sectionImages.length} succeeded`
      );
    } catch (err) {
      console.warn('[preview] image generation step failed (non-fatal):', err instanceof Error ? err.message : err);
    }
  }

  // Inject generated images into context so batch prompts can embed the URLs
  const ctxWithImages: PromptContext = sectionImages.length > 0
    ? { ...ctx, images: sectionImages }
    : ctx;

  // -----------------------------------------------------------------------
  // Step 2: Create manifest
  // -----------------------------------------------------------------------
  if (sse && !sse.closed) {
    sse.write({ progress: 'Building file manifest...', step: 'manifest' });
  }
  console.log('[plan] generating manifest...');

  let manifest: string[] = [];
  let planFallback = false;

  try {
    const manifestRaw = await callModel(
      systemPrompt,
      buildManifestPrompt(ctx, plan),
      modelPref,
      'plan',
      { maxTokens: 400 }
    );
    const jsonMatch = manifestRaw.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]) as string[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Ensure required files are always present
        manifest = parsed.slice(0, 12);
        if (!manifest.includes('index.html')) manifest.unshift('index.html');
        if (!manifest.includes('src/main.tsx')) manifest.splice(1, 0, 'src/main.tsx');
        console.log('[plan] manifest:', manifest);
      }
    }
  } catch (err) {
    console.warn('[plan] manifest generation failed, using default:', err instanceof Error ? err.message : err);
  }

  if (manifest.length === 0) {
    manifest = DEFAULT_MANIFEST;
    planFallback = true;
    console.warn('[plan] using default manifest (planFallback=true)');
  }

  if (sse && !sse.closed) sse.write({ manifest });

  // -----------------------------------------------------------------------
  // Step 3: Split into batches and generate
  // -----------------------------------------------------------------------
  const batches = splitIntoBatches(manifest, batchSize);
  const totalBatches = batches.length;
  let accumulated: ProjectFiles = {};
  let batchesCompleted = 0;
  let localDataPayload: { categoryEntities?: unknown; dataCollections?: unknown } | undefined;

  console.log(`[batch] ${totalBatches} batches, ${manifest.length} files total`);

  for (let i = 0; i < batches.length; i++) {
    const batchFiles = batches[i];
    const batchNum = i + 1;

    if (sse && !sse.closed) {
      sse.write({ batchStart: batchNum, total: totalBatches, files: batchFiles });
      sse.write({ progress: `Generating batch ${batchNum}/${totalBatches}: ${batchFiles.join(', ')}`, step: 'batch' });
    }
    console.log(`[batch] batch ${batchNum}/${totalBatches}: ${batchFiles.join(', ')}`);

    try {
      const batchPrompt = buildBatchPrompt(ctxWithImages, plan, manifest, batchFiles, accumulated, i === batches.length - 1);
      const raw = await callModel(systemPrompt, batchPrompt, modelPref, 'generate', { maxTokens: 8192 });

      if (sse && !sse.closed) {
        // Stream batch output as chunks so UI shows progress
        const chunks = raw.match(/.{1,200}/g) ?? [];
        for (const chunk of chunks) {
          if (sse.closed) break;
          sse.write({ chunk });
        }
      }

      // Extract DATA: seed block if present (take first occurrence across all batches)
      const { dataPayload: batchDataPayload, cleanRaw } = extractDataPayloadFromRaw(raw);
      if (batchDataPayload && !localDataPayload) {
        localDataPayload = batchDataPayload as { categoryEntities?: unknown; dataCollections?: unknown };
        console.log('[data-seed] DATA: block captured from batch', batchNum);
      }

      const batchResult = parseMultiFileResponse(cleanRaw);
      if (Object.keys(batchResult).length === 0) {
        console.warn(`[batch] batch ${batchNum}: model returned no files — degraded`);
      } else {
        const { files: merged } = mergeFiles(accumulated, batchResult, 'patch');
        accumulated = merged;
        batchesCompleted++;
        console.log(`[batch] batch ${batchNum} done: ${Object.keys(batchResult).length} files`);
      }

      if (sse && !sse.closed) {
        sse.write({ batchDone: batchNum, files: batchFiles });
      }
    } catch (err) {
      console.error(`[batch] batch ${batchNum} failed:`, err instanceof Error ? err.message : err);
      if (sse && !sse.closed) {
        sse.write({ progress: `Batch ${batchNum} failed: ${err instanceof Error ? err.message : 'unknown error'}`, step: 'batch' });
      }
    }
  }

  // -----------------------------------------------------------------------
  // Step 4: Merge, sanitize, validate
  // -----------------------------------------------------------------------
  if (sse && !sse.closed) sse.write({ progress: 'Merging and validating...', step: 'validate' });
  console.log('[merge] merging all batches...');

  const sanitized = sanitizeProject(accumulated);
  const validation = validateAll(sanitized, ctx.category);
  console.log(`[batch] validation: ${validation.valid ? 'passed' : `${validation.errors.length} errors`}`);

  let finalFiles = sanitized;
  let fallbackUsed = false;
  let incomplete = false;
  let fallbackReason: string | undefined;
  let repairAttempts = 0;
  let repairOpenAiFallback = false;

  // -----------------------------------------------------------------------
  // Step 5: Repair if needed
  // -----------------------------------------------------------------------
  if (!validation.valid && validation.errors.length > 0) {
    if (sse && !sse.closed) {
      sse.write({ progress: `Repairing ${validation.errors.length} issue(s)...`, step: 'repair' });
    }
    const repairResult = await repairProject(sanitized, validation.errors, ctxWithImages, undefined, undefined, sse, modelPref);
    finalFiles = repairResult.files;
    repairAttempts = repairResult.repairAttempts;
    if (repairResult.repairOpenAiFallback) repairOpenAiFallback = true;

    if (!repairResult.repaired) {
      fallbackUsed = true;
      fallbackReason = repairResult.remainingErrors.map((e) => e.message).join('; ');
      console.warn('[repair] repair incomplete:', fallbackReason);
      if (sse && !sse.closed) {
        sse.write({
          progress: `Repair finished: ${repairResult.remainingErrors.length} error(s) remain after ${repairAttempts} attempt(s)`,
          step: 'repair',
        });
      }
    } else {
      console.log(`[repair] repair succeeded after ${repairAttempts} attempt(s)`);
      if (sse && !sse.closed) {
        sse.write({ progress: `Repair complete (${repairAttempts} attempt(s))`, step: 'repair' });
      }
    }
  }

  // -----------------------------------------------------------------------
  // Step 6: Manifest completeness + validation → result state (no false success)
  // -----------------------------------------------------------------------
  const generatedCount = Object.keys(finalFiles).length;
  const expectedCount = manifest.length;

  const manifestValidation = validateManifestAgainstFiles(manifest, finalFiles);
  const finalValidation = validateAll(finalFiles, ctx.category);

  const collectFailureCodes = (): string[] => {
    const codes = new Set<string>();
    if (!manifestValidation.valid) codes.add('MANIFEST_INCOMPLETE');
    for (const e of finalValidation.errors) {
      codes.add(e.type);
    }
    return [...codes];
  };

  let resultState: 'success' | 'degraded' | 'partial' | 'failed';
  let failureCodes: string[] | undefined;

  if (generatedCount === 0) {
    resultState = 'failed';
    incomplete = true;
    failureCodes = collectFailureCodes();
    console.error('[batch] FAILED: no files generated');
  } else if (!manifestValidation.valid) {
    resultState = 'partial';
    incomplete = true;
    fallbackUsed = true;
    const msg = manifestValidation.errors.map((e) => e.message).join('; ');
    fallbackReason = fallbackReason ? `${fallbackReason}; ${msg}` : msg;
    failureCodes = collectFailureCodes();
    console.warn(`[batch] MANIFEST_INCOMPLETE: ${msg}`);
  } else if (!finalValidation.valid) {
    resultState = 'degraded';
    fallbackUsed = true;
    fallbackReason = fallbackReason ?? finalValidation.errors.map((e) => e.message).join('; ');
    failureCodes = collectFailureCodes();
    console.warn(`[batch] DEGRADED: validation errors remain`);
  } else {
    resultState = 'success';
    console.log('[batch] SUCCESS');
  }

  // -----------------------------------------------------------------------
  // Step 7: Write checkpoint (fire-and-forget, 5s timeout)
  // -----------------------------------------------------------------------
  let checkpointVersion: number | undefined;

  // Only checkpoint usable output — degraded means validation errors remain and the site cannot build.
  // 'failed' is already excluded by generatedCount > 0; 'partial' still gets checkpointed (some files exist).
  if (projectId && generatedCount > 0 && resultState !== 'degraded') {
    if (sse && !sse.closed) sse.write({ progress: 'Saving checkpoint...', step: 'checkpoint' });
    const checkpointPromise = Promise.race([
      ensureProjectState(projectId, ctx.categoryLower).then(() =>
      writeCheckpoint(projectId, serializeProjectToCheckpoint(finalFiles), ctx.categoryLower),
      ),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
    ]).catch(() => null);

    const checkpointResult = await checkpointPromise;
    if (checkpointResult) {
      checkpointVersion = checkpointResult.version;
      console.log(`[checkpoint] version ${checkpointVersion}`);
    }
  }

  // Image failure degrades result (images missing but site may still render)
  const imageFailed = sectionImages.filter((i) => i.status === 'failed').length;
  const imageGenerated = sectionImages.filter((i) => i.status === 'generated').length;
  if (imageFailed > 0 && resultState === 'success') {
    console.warn(`[preview] ${imageFailed} image(s) failed — downgrading success→degraded`);
    resultState = 'degraded';
    fallbackUsed = true;
    fallbackReason = (fallbackReason ? fallbackReason + '; ' : '') + `${imageFailed} image(s) failed to generate`;
    failureCodes = [...new Set([...(failureCodes ?? []), 'IMAGE_GENERATION_FAILED'])];
  }

  return {
    files: finalFiles,
    resultState,
    batchesCompleted,
    batchesTotal: totalBatches,
    planFallback,
    fallbackUsed,
    incomplete,
    fallbackReason,
    checkpointVersion,
    images: sectionImages.length > 0 ? sectionImages : undefined,
    imagesGenerated: imageGenerated > 0 ? imageGenerated : undefined,
    imagesFailed: imageFailed > 0 ? imageFailed : undefined,
    repairAttempts: repairAttempts > 0 ? repairAttempts : undefined,
    ...(failureCodes && failureCodes.length > 0 ? { failureCodes } : {}),
    ...(repairOpenAiFallback ? { repairOpenAiFallback: true } : {}),
    ...(localDataPayload ? { dataPayload: localDataPayload } : {}),
  };
}
