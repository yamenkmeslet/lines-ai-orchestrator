/**
 * One-shot Site AI smoke: POST /api/ai/orchestrate (same service Next proxies to).
 * Run from repo root: node lines-ai-orchestrator/scripts/site-ai-e2e-smoke.mjs
 * Or: cd lines-ai-orchestrator && node ../lines-ai-orchestrator/scripts/site-ai-e2e-smoke.mjs — expects .env in cwd.
 */
import * as dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const orchestratorRoot = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(orchestratorRoot, '.env') });

const BASE = process.env.E2E_ORCHESTRATOR_URL ?? 'http://127.0.0.1:3001';
const secret = process.env.ORCHESTRATOR_SECRET ?? '';

const tests = [
  {
    id: 'A',
    prompt:
      'أنشئ موقع صالون حديث باللغة العربية مع صفحة رئيسية، خدمات، فريق، وحجز',
    category: 'SALON',
    responseLanguage: 'ar',
    uiLanguage: 'ar',
  },
  {
    id: 'B',
    prompt:
      'اصنع موقع مطعم فاخر بواجهات أنيقة، منيو، تقييمات، وحجز طاولة',
    category: 'RESTAURANT',
    responseLanguage: 'ar',
    uiLanguage: 'ar',
  },
  {
    id: 'C',
    prompt:
      'Create a modern supermarket website with hero, featured products, promotions, and contact section',
    category: 'SUPERMARKET',
    responseLanguage: 'en',
    uiLanguage: 'en',
  },
  {
    id: 'D',
    prompt:
      'ابدأ من الصفر واصنع موقع بسيط جدًا لصالون، بلون داكن، مع زر حجز واضح',
    category: 'SALON',
    responseLanguage: 'ar',
    uiLanguage: 'ar',
  },
];

async function runOne(t) {
  const body = {
    mode: 'agent',
    prompt: t.prompt,
    languageChoice: 'single',
    responseLanguage: t.responseLanguage,
    uiLanguage: t.uiLanguage,
    category: t.category,
    model: 'openai_max',
    stream: false,
    projectState: { files: [], category: t.category.toLowerCase() },
    projectId: `e2e-smoke-${t.id}-${Date.now()}`,
  };

  const headers = {
    'Content-Type': 'application/json',
    'X-Request-Id': `e2e-${t.id}`,
  };
  if (secret) headers.Authorization = `Bearer ${secret}`;

  const res = await fetch(`${BASE}/api/ai/orchestrate`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { _raw: text.slice(0, 500) };
  }

  const arr =
    Array.isArray(json?.meta?.projectState?.files) ? json.meta.projectState.files : [];
  const files = arr.map((f) => (typeof f?.path === 'string' ? f.path : ''));

  return {
    id: t.id,
    status: res.status,
    resultState: json?.meta?.resultState ?? json?.resultState,
    fileCount: files.filter(Boolean).length,
    sampleFiles: files.filter(Boolean).slice(0, 8),
    error: json?.error,
    needsLanguage: json?.requiresLanguageChoice === true,
    repairUsed: json?.meta?.fallbackUsed === true,
  };
}

const results = [];
for (const t of tests) {
  process.stdout.write(`\n>>> Test ${t.id} …\n`);
  try {
    const r = await runOne(t);
    results.push(r);
    console.log(JSON.stringify(r, null, 2));
  } catch (e) {
    const err = { id: t.id, thrown: e instanceof Error ? e.message : String(e) };
    results.push(err);
    console.error(err);
  }
}

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify(results, null, 2));
