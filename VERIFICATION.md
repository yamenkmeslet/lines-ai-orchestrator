# End-to-End Verification Checklist

Use this to verify every flow after deployment or after code changes.

Set these variables before running tests:

```bash
export BASE_URL="https://lines-ai-orchestrator.railway.app"
export SECRET="your-orchestrator-secret"
export AUTH="Authorization: Bearer $SECRET"
```

---

## 1. Health Check

```bash
curl -s $BASE_URL/health | jq .
```

**Pass:** `status: ok`, providers and features reflect actual config.

---

## 2. Auth Rejection

```bash
curl -s -o /dev/null -w "%{http_code}" \
  -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -d '{"mode":"ask","prompt":"test"}'
```

**Pass:** Returns `401`.

---

## 3. ASK Mode

```bash
curl -s -X POST $BASE_URL/api/ai/ask \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "prompt": "What sections should a restaurant website have?",
    "category": "RESTAURANT"
  }' | jq '.output'
```

**Pass:** Returns a non-empty string with restaurant section recommendations.
No files in response. `meta.resultState = "success"`.

---

## 4. Language Gate (AGENT — new site, no languageChoice)

```bash
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "mode": "agent",
    "prompt": "Build a restaurant website",
    "category": "RESTAURANT",
    "stream": false
  }' | jq .
```

**Pass:** Returns `{ requiresLanguageChoice: true, options: [...], meta: { resultState: "needs_input" } }`.
No files generated. No SSE stream opened.

---

## 5. AGENT Mode (full pipeline, JSON)

```bash
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "mode": "agent",
    "prompt": "Build a modern restaurant website",
    "category": "RESTAURANT",
    "languageChoice": "single",
    "uiLanguage": "en",
    "stream": false,
    "businessContext": {
      "businessName": "Test Restaurant",
      "businessSummary": "Fine dining in the city center",
      "context": "Modern Italian restaurant",
      "editSummary": ""
    }
  }' | jq '.meta.resultState, (.meta.projectState.files | length), .meta.batchesCompleted'
```

**Pass:**
- `resultState` is one of: `success`, `degraded`, `partial` (not `failed`)
- files array has >= 3 entries
- `batchesCompleted` >= 1

---

## 6. AGENT Mode with SSE Streaming

```bash
curl -N -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -H "$AUTH" \
  -d '{
    "mode": "agent",
    "prompt": "Build a salon website",
    "category": "SALON",
    "languageChoice": "single",
    "stream": true
  }'
```

**Pass (visual inspection):**
- Lines start with `data: ` followed by JSON
- See events: `{ progress, step: "plan" }`, `{ plan: "..." }`, `{ manifest: [...] }`, `{ batchStart }`, `{ batchDone }`, `{ done, meta }`
- Final `{ done: true, meta: { resultState, projectState } }`
- Connection does not hang

---

## 7. EDIT Mode

First, grab a projectState from Step 5 output, then:

```bash
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "mode": "edit",
    "prompt": "Change the hero heading to say Welcome to Our Restaurant",
    "category": "RESTAURANT",
    "stream": false,
    "projectState": <paste projectState from step 5>
  }' | jq '.meta.resultState, (.meta.projectState.files | length)'
```

**Pass:** `resultState` is `success` or `degraded`. Files array updated.

---

## 8. REPAIR Mode

```bash
curl -s -X POST $BASE_URL/api/ai/repair \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "prompt": "Fix build error",
    "category": "RESTAURANT",
    "buildError": "Cannot find module ./components/NonExistent",
    "buildFailureType": "INVALID_LOCAL_IMPORTS",
    "failedFile": "src/App.tsx",
    "projectState": {
      "files": [
        { "path": "src/App.tsx", "content": "import NonExistent from \"./components/NonExistent\";\nexport default function App() { return <NonExistent />; }" }
      ]
    }
  }' | jq '.meta.resultState'
```

**Pass:** Returns `success` or `degraded` (not `failed`). `meta.repairAttempts` >= 1.

---

## 9. Standalone Batch Retry

```bash
curl -s -X POST $BASE_URL/api/ai/batch \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "batchFiles": ["src/components/Hero.tsx"],
    "manifest": ["index.html", "src/main.tsx", "src/App.tsx", "src/components/Hero.tsx"],
    "plan": "1. Hero section with getMenu()\n2. About section\n3. Contact",
    "prompt": "Build a restaurant website",
    "category": "RESTAURANT",
    "batchIndex": 1
  }' | jq '.resultState, (.files | length), .diagnostics'
```

**Pass:** `resultState` is `success` or `degraded`. `files` has entries. `diagnostics.filesGenerated >= 1`.

---

## 10. Checkpoint Write

```bash
curl -s -X POST $BASE_URL/api/ai/checkpoint \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "projectId": "test-project-phase3",
    "output": "FILE: index.html\nCODE:\n<!DOCTYPE html><html><body>test</body></html>",
    "label": "phase3-test"
  }' | jq .
```

**Pass:** Returns `{ version: N, created_at: "..." }`. N is >= 1.
If Supabase not configured: returns 503.

---

## 11. Project Lock (concurrent AGENT runs)

Run two requests in parallel for the same projectId:

```bash
# Terminal 1
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{"mode":"agent","prompt":"build restaurant","category":"RESTAURANT","languageChoice":"single","projectId":"lock-test","stream":false}' &

# Terminal 2 (immediately after)
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{"mode":"agent","prompt":"build restaurant","category":"RESTAURANT","languageChoice":"single","projectId":"lock-test","stream":false}'
```

**Pass:** One request succeeds (resultState != failed). The second returns HTTP 429 with `{ blocked: true }` — OR queues and runs after the first completes.

---

## 12. Result States

| State | How to trigger | Expected |
|-------|---------------|---------|
| `success` | Normal AGENT run with no errors | All files generated, validation passes |
| `degraded` | Force validation error (bad import) that repair can't fix | Files exist but errors remain; `fallbackUsed: true` |
| `partial` | Very short manifest that generates < 75% files | `incomplete: true`, `fallbackReason` set |
| `failed` | Break model API key temporarily | 0 files, `resultState: failed` |
| `needs_input` | AGENT with no languageChoice | `requiresLanguageChoice: true` JSON |

---

## 13. Request ID Tracing

```bash
curl -s -X POST $BASE_URL/api/ai/ask \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -H "X-Request-Id: my-trace-id-123" \
  -d '{"prompt":"test","category":"SALON"}' | jq .
```

**Pass:** Response headers include `X-Request-Id: my-trace-id-123`.
Check Railway logs for `[req:my-trace-id-123]` entries.

---

## 14. Next.js Proxy Integration

From a browser dev console on the Next.js app (with feature flag enabled):

```javascript
// Verify ORCHESTRATOR_SECRET is never in client bundle
fetch('/api/dashboard/site-ai/generate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'ask', prompt: 'test', stream: false })
}).then(r => r.json()).then(console.log)
```

**Pass:**
- Request goes to `/api/dashboard/site-ai/generate` (not directly to Railway)
- Response contains `output` or `meta` fields
- No `ORCHESTRATOR_SECRET` visible in request headers from browser

---

## 15. Feature Flag Toggle

```bash
# With flag OFF (NEXT_PUBLIC_ORCHESTRATOR_ENABLED=false or unset):
# → page.tsx uses old Supabase pipeline
# → /api/dashboard/site-ai/generate is NOT called

# With flag ON (NEXT_PUBLIC_ORCHESTRATOR_ENABLED=true):
# → page.tsx calls callOrchestratorStream / callOrchestrator
# → /api/dashboard/site-ai/generate is called
# → proxied to Railway orchestrator
```

**Pass:** Toggle the env var, redeploy Next.js, verify which code path executes
by checking network tab for `/api/dashboard/site-ai/generate` requests.

---

## 16. AI Image Generation (optional, requires OPENAI_API_KEY)

```bash
curl -s -X POST $BASE_URL/api/ai/orchestrate \
  -H "Content-Type: application/json" \
  -H "$AUTH" \
  -d '{
    "mode": "agent",
    "prompt": "Build a restaurant website with hero image",
    "category": "RESTAURANT",
    "languageChoice": "single",
    "enableImages": true,
    "stream": false,
    "businessContext": { "businessName": "Test", "businessSummary": "", "context": "", "editSummary": "" }
  }' | jq '.meta.imagesGenerated, .meta.imagesFailed, (.meta.images // [] | length)'
```

**Pass:** `imagesGenerated >= 1`. `meta.images` has entries with `status: "generated"` and valid `url`.
If OPENAI_API_KEY not set: `imagesGenerated` is 0, request still completes normally.

---

## Verification Sign-off

| Test | Status | Notes |
|------|--------|-------|
| 1. Health check | ☐ | |
| 2. Auth rejection | ☐ | |
| 3. ASK mode | ☐ | |
| 4. Language gate | ☐ | |
| 5. AGENT JSON | ☐ | |
| 6. AGENT SSE | ☐ | |
| 7. EDIT mode | ☐ | |
| 8. REPAIR mode | ☐ | |
| 9. Batch retry | ☐ | |
| 10. Checkpoint | ☐ | |
| 11. Project lock | ☐ | |
| 12. Result states | ☐ | |
| 13. Request ID | ☐ | |
| 14. Next.js proxy | ☐ | |
| 15. Feature flag | ☐ | |
| 16. Images (opt) | ☐ | |
