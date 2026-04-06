# Deployment Guide — lines-ai-orchestrator

This guide covers deploying the service to Railway and wiring it to the Next.js app.

---

## Prerequisites

- A Railway account with the existing `lines-build-service` project
- A Supabase project (for checkpoints — optional but recommended)
- At least one AI provider key: `OPENAI_API_KEY` or `ANTHROPIC_API_KEY`
- The Next.js app already deployed (Vercel or Railway)

---

## Step 1 — Create a New Railway Service

1. In Railway, open the project that contains `lines-build-service`
2. Click **New Service → GitHub Repo**
3. Point it at the same repository
4. Set the **Root Directory** to `lines-ai-orchestrator`
5. Railway will auto-detect `package.json` and set start command to `npm start`
   - Build command: `npm run build`
   - Start command: `npm start`

---

## Step 2 — Set Environment Variables (Railway)

Set these in the Railway service's Variables tab:

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | One of these two | Anthropic Claude key (preferred for quality) |
| `OPENAI_API_KEY` | One of these two | OpenAI GPT-4o key (also enables DALL-E images) |
| `ORCHESTRATOR_SECRET` | **Yes (prod)** | Strong random secret. Generate with: `openssl rand -hex 32` |
| `SUPABASE_URL` | Recommended | Your Supabase project URL (`https://xxx.supabase.co`) |
| `SUPABASE_SERVICE_KEY` | Recommended | Supabase service role key (not anon key) |
| `PORT` | Auto-set | Railway injects this — do not set manually |
| `ALLOWED_ORIGIN` | Recommended | Your Next.js app URL (e.g. `https://yourapp.vercel.app`). Defaults to `*` |
| `OPENAI_CHAT_MAX_MODEL` | Optional | Site AI “OpenAI Max” canonical id (see root `ENV_SETUP.md`) |
| `ANTHROPIC_CHAT_MAX_MODEL` | Optional | Single Claude id for all phases when set |
| `BATCH_SIZE` | Optional | Files per batch (default `3`) |
| `BUILD_SERVICE_URL` | Optional | URL of your build service (reserved for future orchestrator use) |
| `BUILD_SERVICE_SECRET` | Optional | Build service shared secret (reserved for future orchestrator use) |

**Minimum viable configuration (both keys):**
```
ANTHROPIC_API_KEY=sk-ant-...
OPENAI_API_KEY=sk-...
ORCHESTRATOR_SECRET=<openssl rand -hex 32>
SUPABASE_URL=https://xxx.supabase.co
SUPABASE_SERVICE_KEY=eyJ...
ALLOWED_ORIGIN=https://yourapp.vercel.app
```

---

## Step 3 — Set Environment Variables (Next.js App)

In your Vercel/Railway Next.js deployment, add:

| Variable | Description |
|----------|-------------|
| `ORCHESTRATOR_URL` | Railway URL of this service (e.g. `https://lines-ai-orchestrator.railway.app`) |
| `ORCHESTRATOR_SECRET` | Same value as above (server-side only — never prefix with `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_ORCHESTRATOR_ENABLED` | Set to `true` to activate the new pipeline. Start with `false` for safe rollout. |

---

## Step 4 — Verify Deployment

After Railway builds and deploys:

```bash
# 1. Health check
curl https://lines-ai-orchestrator.railway.app/health

# Expected:
{
  "status": "ok",
  "version": "1.0.0",
  "providers": { "openai": true, "anthropic": true },
  "features": { "checkpoints": true, "images": true, "auth": true }
}

# 2. Auth check (should return 401)
curl -X POST https://lines-ai-orchestrator.railway.app/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -d '{"mode":"ask","prompt":"test"}'

# Expected: {"error":"Unauthorized"}
```

See `VERIFICATION.md` for complete e2e curl tests.

---

## Step 5 — Activate Feature Flag

Once verified:
1. Set `NEXT_PUBLIC_ORCHESTRATOR_ENABLED=true` in the Next.js deployment
2. Redeploy the Next.js app (Vercel auto-deploys on env var change)
3. Test in the dashboard: generate a site, edit, repair

---

## Rollback

If issues arise after activation:

**Immediate rollback (< 1 minute):**
1. Set `NEXT_PUBLIC_ORCHESTRATOR_ENABLED=false` in Vercel env vars
2. Redeploy (or Vercel will apply on next build)

The old Supabase edge function path is preserved in `lib/ai/supabaseAiClient.ts`. When the flag is `false`, all traffic routes through the old pipeline.

**Railway rollback:**
If you need to roll back the Railway service itself:
1. In Railway, click the service → Deployments tab
2. Select the previous working deployment → Rollback

---

## Supabase Table

The checkpoint system writes to a table called `ai_project_checkpoints`.
If this table doesn't exist, checkpoints will fail silently (non-fatal).

To create it:

```sql
CREATE TABLE ai_project_checkpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL,
  version integer NOT NULL,
  label text NOT NULL,
  output text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX ON ai_project_checkpoints (project_id, version DESC);
```

---

## Railway Configuration Notes

- **Request timeout**: The service sets a 15-minute timeout (`server.timeout = 900_000`).
  Railway's default HTTP timeout is 300s (5 min). For long AGENT runs, ensure your
  Railway project has HTTP timeout set to at least 900s (via Railway support or project settings).
- **SSE buffering**: Nginx buffering is disabled via `X-Accel-Buffering: no` header.
  Railway's internal proxy should pass SSE through.
- **Graceful shutdown**: The service handles SIGTERM with a 30-second drain window,
  preventing in-flight AGENT runs from being abruptly killed on re-deploy.
- **Memory**: AGENT runs with large projects (~12 files × 8192 tokens) may use 200-400MB.
  Ensure the Railway service has at least 512MB allocated.

---

## Monitoring

- **Logs**: Railway shows live logs. Filter by `[ai-orchestrator]` prefix.
- **Request tracing**: Every request gets an `X-Request-Id` header. The ID appears in
  all log lines for that request as `[req:abcd1234]`. Match logs to frontend errors by
  reading the `meta.requestId` from the SSE `done` event.
- **Health**: Poll `/health` for uptime monitoring (no auth required).

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| 401 from orchestrator | Wrong ORCHESTRATOR_SECRET in Next.js | Verify env var matches Railway |
| 503 from Next.js proxy | ORCHESTRATOR_URL not set or wrong | Check `ORCHESTRATOR_URL` env var |
| "No AI providers configured" on startup | Both API keys missing | Set at least one of OPENAI_API_KEY / ANTHROPIC_API_KEY |
| Checkpoints always null | Supabase not configured or table missing | Check SUPABASE_URL + create table |
| SSE stream cuts off early | Railway HTTP timeout too short | Request 900s timeout from Railway support |
| Images never generated | OPENAI_API_KEY not set | Set OPENAI_API_KEY (required for DALL-E) |
| `resultState: degraded` always | Validation errors not repaired | Check logs for `[repair] UNFIXED:` lines |
