import type { Request, Response, NextFunction } from 'express';
import { config } from '../config';

/**
 * Bearer token auth middleware.
 * Skipped in dev mode (when ORCHESTRATOR_SECRET is not set) with a warning.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!config.orchestratorSecret) {
    // Dev mode — no secret configured, allow all
    next();
    return;
  }

  const auth = req.headers['authorization'] ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

  if (!token || token !== config.orchestratorSecret) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  next();
}
