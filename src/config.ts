/**
 * Environment configuration and validation.
 * Call validateConfig() at startup — exits process if critical vars are missing.
 */

import * as dotenv from 'dotenv';
import path from 'path';

// Must run before `config` reads process.env. With `tsx`/ESM, importers can evaluate
// `./config` before any statement in `index.ts` runs; keeping load here guarantees order.
dotenv.config({
  path: path.resolve(__dirname, '../.env'),
});

export const config = {
  // Default 3010 avoids clashing with a second Next.js dev server often bound to 3001.
  // Railway/production sets PORT explicitly.
  port: parseInt(process.env.PORT ?? '3010', 10),
  openaiApiKey: process.env.OPENAI_API_KEY ?? '',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  orchestratorSecret: process.env.ORCHESTRATOR_SECRET ?? '',
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseServiceKey: process.env.SUPABASE_SERVICE_KEY ?? '',
  buildServiceUrl: process.env.BUILD_SERVICE_URL ?? '',
  buildServiceSecret: process.env.BUILD_SERVICE_SECRET ?? '',
  batchSize: parseInt(process.env.BATCH_SIZE ?? '3', 10),
  /** CORS allowed origin. Defaults to '*' (open). Set to your Next.js domain in production. */
  allowedOrigin: process.env.ALLOWED_ORIGIN ?? '*',
};

export function validateConfig(): void {
  const errors: string[] = [];

  if (!config.openaiApiKey && !config.anthropicApiKey) {
    errors.push('At least one of OPENAI_API_KEY or ANTHROPIC_API_KEY must be set');
  }

  if (!config.orchestratorSecret) {
    console.warn('[ai-orchestrator] WARNING: ORCHESTRATOR_SECRET is not set — all requests will be accepted (dev mode only)');
  }

  if (!config.supabaseUrl || !config.supabaseServiceKey) {
    console.warn('[ai-orchestrator] WARNING: SUPABASE_URL or SUPABASE_SERVICE_KEY not set — checkpoints will be disabled');
  }

  if (errors.length > 0) {
    console.error('[ai-orchestrator] Configuration errors:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
}
