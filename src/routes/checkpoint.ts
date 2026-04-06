/**
 * POST /api/ai/checkpoint — create a checkpoint for a project.
 */

import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { writeCheckpoint } from '../lib/supabase';

export const checkpointRouter = Router();

interface CheckpointRequest {
  projectId: string;
  output: string;
  category?: string;
  label?: string;
}

checkpointRouter.post('/', requireAuth, async (req: Request, res: Response) => {
  const body = req.body as Partial<CheckpointRequest>;

  if (!body.projectId || !body.output) {
    res.status(400).json({ error: 'projectId and output are required' });
    return;
  }

  console.log(`[checkpoint] create for project ${body.projectId}, label=${body.label ?? 'auto'}`);

  try {
    const result = await writeCheckpoint(body.projectId, body.output, body.category ?? 'restaurant', body.label);
    if (!result) {
      res.status(503).json({ error: 'Checkpoint storage not available (Supabase not configured)' });
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Checkpoint failed';
    console.error('[checkpoint] error:', message);
    res.status(500).json({ error: message });
  }
});
