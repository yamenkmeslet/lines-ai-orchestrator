# Phase 3 Plan: Deploy-Readiness & Reliability Hardening

> **STATUS: IMPLEMENTED** — All Phase 3 items listed below have been built.

## Goal

Phase 3 does not add new AI features. It hardens the existing Phase 1 + Phase 2
implementation for safe activation in production:

1. Deploy-readiness — graceful shutdown, health diagnostics, request tracing
2. Repair reliability — honest repair diagnostics, SSE progress events
3. Observability — request IDs, structured startup logging, traceable errors
4. Code quality — eliminate duplicate `callModel` function
5. Documentation — deployment guide, e2e verification checklist

---

## A. Graceful Shutdown

**Problem:** Without a SIGTERM handler, Railway kills the process abruptly on deploy.
Any in-flight SSE streams (potentially minutes-long AGENT runs) are dropped.

**Fix:** `src/index.ts` — SIGTERM/SIGINT handler with 30-second drain window.
```
SIGTERM received
  → server.close() (stops accepting new connections)
  → wait for in-flight requests to finish (up to 30s)
  → process.exit(0)
  → force exit after 30s if not drained
```

---

## B. Request Correlation ID

**Problem:** Logs from proxy (Next.js) and from orchestrator are unrelated — impossible
to match a browser request to its orchestrator log entries in production.

**Fix:**
- `src/index.ts` — request ID middleware: generates 8-hex-char ID per request,
  sets `X-Request-Id` response header, attaches `req.requestId`
- `src/routes/orchestrate.ts` — includes requestId in all log lines for that request
- `src/types.ts` — adds `requestId?: string` to `OrchestratorMeta` (returned in SSE done event
  and JSON response) so frontend can log it for support traces

---

## C. Enhanced Health Check

**Problem:** `/health` returns only `{ status: 'ok' }` — doesn't tell you which
providers are active or which features are enabled.

**Fix:** `/health` now returns:
```json
{
  "status": "ok",
  "version": "1.0.0",
  "providers": { "openai": true, "anthropic": true },
  "features": { "checkpoints": true, "images": true, "auth": true }
}
```
No keys or secrets exposed. Auth not required (monitoring can call it).

---

## D. Repair Diagnostics

**Problem:** After repair runs, the only feedback is `fallbackReason` text in meta.
There's no count of attempts, no per-error detail, and the SSE stream goes silent
after the repair step begins.

**Fix:**
- `src/types.ts` — add `repairAttempts?: number` to `OrchestratorMeta` and `BatchResult`
- `src/core/repairer.ts` — log each remaining error with type + file + message after each pass
- `src/core/batch-executor.ts` — emit SSE progress event after repair completes:
  `{ progress: 'Repair pass N: X errors remain', step: 'repair' }`
- `src/routes/orchestrate.ts` — include `repairAttempts` in returned meta

---

## E. callModel Consolidation

**Problem:** `src/core/batch-executor.ts` and `src/routes/orchestrate.ts` both define
a nearly-identical `callModel`/`callModelOnce` function (10 lines each, duplicated logic).

**Fix:** Extract to `src/core/call-model.ts`. Both files import from there.

---

## F. Supabase Type Cast

**Problem:** Pre-existing TypeScript errors in `src/lib/supabase.ts` — the `@supabase/supabase-js`
client doesn't have the `ai_project_checkpoints` table in its generated types.
This causes `TS2339` errors at `data.version` and `data.created_at`.

**Fix:** Type-assert the Supabase client as `any` for this table access, since there
is no generated DB schema. This is standard practice when Supabase types aren't
generated for a table.

---

## G. Config / Startup Logging

**Problem:** `ALLOWED_ORIGIN` is read inline in `index.ts` but not part of the central
`config` object. Startup logs don't tell you which features are active.

**Fix:**
- Move `ALLOWED_ORIGIN` into `src/config.ts`
- Add feature-availability logging at startup (providers, checkpoints, images, auth,
  batch size)

---

## H. Documentation

**New files:**

| File | Content |
|------|---------|
| `DEPLOYMENT.md` | Step-by-step Railway deployment, all env vars, rollback procedure |
| `VERIFICATION.md` | Curl-based e2e checklist for every mode and feature |

---

## New / Modified Files (Phase 3)

### New files
- `src/core/call-model.ts` — shared model dispatch utility
- `DEPLOYMENT.md` — deployment guide
- `VERIFICATION.md` — e2e verification checklist
- `docs/phase3-plan.md` — this file

### Modified files
- `src/types.ts` — `requestId` + `repairAttempts` in OrchestratorMeta + BatchResult
- `src/config.ts` — add `allowedOrigin` to config object
- `src/index.ts` — graceful shutdown, request ID middleware, enhanced health check
- `src/core/batch-executor.ts` — use shared callModel, repair SSE events, repairAttempts in result
- `src/core/repairer.ts` — per-pass error detail logging, return repairAttempts count
- `src/routes/orchestrate.ts` — use shared callModel, requestId in logs + meta
- `src/lib/supabase.ts` — type cast fix for missing DB schema types

---

## What Phase 3 Does NOT Change

- Wire format (no breaking changes to SSE events or JSON response shape)
- Business logic (no AI prompt changes)
- Phase 1 / Phase 2 features
- Frontend integration (no changes to page.tsx, supabaseAiClient.ts, or generate/route.ts)
- Feature flag behavior

---

## Deferred (Not Phase 3)

- Prometheus/OpenTelemetry metrics
- Token pre-flight counting
- Per-user rate limits
- Conversation summary auto-generation
- DALL-E image caching
- Multilingual content object codegen enforcement
- Build service integration (BUILD_SERVICE_URL is loaded but never used — deferred)
