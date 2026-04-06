/**
 * POST /api/ai/ask — fast read-only analysis mode.
 * No file generation. No checkpoint. Returns plain text answer.
 */

import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { selectModel } from '../core/model-router';
import { buildSystemPrompt, buildAskPrompt } from '../core/prompt-builder';
import { callOpenAI } from '../lib/openai';
import { callClaude } from '../lib/claude';
import { normalizeCategoryLower } from '../platform/category-map';
import { arrayToFiles } from '../core/merge';
import type { OrchestrateRequest, PromptContext } from '../types';

export const askRouter = Router();

askRouter.post('/', requireAuth, async (req: Request, res: Response) => {
  const body = req.body as Partial<OrchestrateRequest>;

  if (!body.prompt) {
    res.status(400).json({ error: 'prompt is required' });
    return;
  }

  const ctx: PromptContext = {
    mode: 'ask',
    prompt: body.prompt,
    category: body.category ?? 'UNKNOWN',
    categoryLower: normalizeCategoryLower(body.category ?? ''),
    businessContext: body.businessContext,
    uiLanguage: body.uiLanguage,
    existingFiles: body.projectState?.files ? arrayToFiles(body.projectState.files) : {},
    conversationSummary: body.conversationSummary,
    recentTurns: body.recentTurns,
  };

  console.log(`[ai-orchestrator] ask mode, category=${body.category ?? 'unknown'}`);

  try {
    const resolved = selectModel(body.model, 'ask');
    const systemPrompt = buildSystemPrompt(ctx);
    const userPrompt = buildAskPrompt(ctx);

    let output: string;
    if (resolved.provider === 'claude') {
      output = await callClaude(systemPrompt, [{ role: 'user', content: userPrompt }], resolved.modelId);
    } else {
      output = await callOpenAI(
        [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
        resolved.modelId
      );
    }

    res.json({ output, meta: { resultState: 'success' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Ask failed';
    console.error('[ai-orchestrator] ask error:', message);
    res.status(500).json({ error: message, meta: { resultState: 'failed' } });
  }
});
