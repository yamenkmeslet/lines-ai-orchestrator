/**
 * lines-ai-orchestrator — Railway-deployed AI site generation service.
 * Replaces the deleted Supabase edge functions with a long-running Node.js service.
 */

import crypto from 'crypto';
import express from 'express';
import { validateConfig, config } from './config';
import { orchestrateRouter } from './routes/orchestrate';
import { askRouter } from './routes/ask';
import { repairRouter } from './routes/repair';
import { checkpointRouter } from './routes/checkpoint';
import { batchRouter } from './routes/batch';

// Validate env on startup — exits if critical vars are missing
validateConfig();

const app = express();

// Body parsing — 50mb to handle large project file payloads
app.use(express.json({ limit: '50mb' }));

// Phase 3: Request correlation ID — attach to every request, return in X-Request-Id header
app.use((req, res, next) => {
  const requestId = (req.headers['x-request-id'] as string) ?? crypto.randomBytes(4).toString('hex');
  (req as express.Request & { requestId: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
});

// CORS (configurable via ALLOWED_ORIGIN — defaults to '*')
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', config.allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// Phase 3: Health check (no auth, minimal response for probes)
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// API routes
app.use('/api/ai/orchestrate', orchestrateRouter);
app.use('/api/ai/ask', askRouter);
app.use('/api/ai/repair', repairRouter);
app.use('/api/ai/checkpoint', checkpointRouter);
app.use('/api/ai/batch', batchRouter);

// 404 catch-all
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : 'Internal server error';
  console.error('[ai-orchestrator] unhandled error:', message);
  res.status(500).json({ error: message });
});

const server = app.listen(config.port, () => {
  console.log(`[ai-orchestrator] ─────────────────────────────────────`);
  console.log(`[ai-orchestrator] lines-ai-orchestrator v1.0.0 started`);
  console.log(`[ai-orchestrator] Port:        ${config.port}`);
  console.log(`[ai-orchestrator] Auth:        ${config.orchestratorSecret ? 'ENABLED' : 'DISABLED (dev mode — set ORCHESTRATOR_SECRET for prod)'}`);
  console.log(`[ai-orchestrator] OpenAI:      ${config.openaiApiKey ? '✓ configured' : '✗ not configured'}`);
  console.log(`[ai-orchestrator] Anthropic:   ${config.anthropicApiKey ? '✓ configured' : '✗ not configured'}`);
  console.log(`[ai-orchestrator] Checkpoints: ${config.supabaseUrl ? '✓ enabled' : '✗ disabled (SUPABASE_URL not set)'}`);
  console.log(`[ai-orchestrator] Images:      ${config.openaiApiKey ? '✓ enabled (DALL-E via OPENAI_API_KEY)' : '✗ disabled (needs OPENAI_API_KEY)'}`);
  console.log(`[ai-orchestrator] CORS:        ${config.allowedOrigin}`);
  console.log(`[ai-orchestrator] Batch size:  ${config.batchSize} files/batch`);
  console.log(`[ai-orchestrator] Model routing: @the-lines/ai-models (OPENAI_CHAT_MAX_MODEL / ANTHROPIC_CHAT_* / env)`);
  console.log(`[ai-orchestrator] ─────────────────────────────────────`);
});

// Long-running: 15-minute request timeout
server.timeout = 900_000;
server.keepAliveTimeout = 910_000;
server.headersTimeout = 915_000;

// Phase 3: Graceful shutdown — let in-flight requests finish before Railway kills the process
const gracefulShutdown = (signal: string) => {
  console.log(`[ai-orchestrator] ${signal} received — shutting down gracefully (30s drain window)`);
  server.close((err) => {
    if (err) {
      console.error('[ai-orchestrator] shutdown error:', err.message);
      process.exit(1);
    }
    console.log('[ai-orchestrator] shutdown complete');
    process.exit(0);
  });
  // Force exit if requests don't drain within 30s (long AGENT runs may still be in-flight)
  setTimeout(() => {
    console.error('[ai-orchestrator] forced exit after 30s drain window');
    process.exit(1);
  }, 30_000).unref();
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
