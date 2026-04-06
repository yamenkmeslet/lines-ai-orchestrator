/**
 * Prompt assembly for all modes.
 * Incorporates: anti-mixing rules, category context, Platform method list,
 * allowed libraries, FILE:/CODE: format instructions, and business context.
 */

import { getCategoryPlatformContext } from '../platform/category-map';
import { formatImagesForPrompt } from './image-planner';
import type { PromptContext, RepairIssueWire } from '../types';

const ALLOWED_LIBRARIES =
  'react, react-dom, react-dom/client, react-icons (and subpaths), clsx, framer-motion, tailwind-merge, lucide-react, @tabler/icons-react, react-router-dom, date-fns (and subpaths), zustand, recharts (and subpaths), react-hook-form, swiper (and subpaths like swiper/react, swiper/modules), leaflet, react-leaflet';

const FILE_FORMAT_INSTRUCTION = `
IMPORTANT: Output format for generated files:
Each file must be output as:
FILE: <path>
CODE:
<file content>

Example:
FILE: index.html
CODE:
<!DOCTYPE html>...

FILE: src/main.tsx
CODE:
import { createRoot } from "react-dom/client";
...

Do NOT wrap in markdown code blocks. Do NOT add explanatory text between files. Only FILE:/CODE: blocks.
`.trim();

const REACT_RULES = `
React rules:
- Use the new JSX transform. Do NOT write: import React from 'react'
- Do write named imports: import { useState, useEffect } from 'react'
- Always use export default for components
- All components must return valid JSX (never an empty function body)

--- src/main.tsx CONTRACT (always generated exactly like this — do not deviate) ---
import { createRoot } from "react-dom/client";
import App from "./App";
const container = document.getElementById("root");
if (container) { createRoot(container).render(<App />); }
NOTE: The build system resets main.tsx to this exact template. Do NOT add providers, routers, or themes
to main.tsx — put all app-level wrappers in App.tsx instead.
`.trim();

/**
 * DATA: block schemas per category.
 * Appended to the last batch prompt so the AI outputs seed data once.
 */
const DATA_BLOCK_RESTAURANT = `
--- Dashboard seed data (REQUIRED for new site creation) ---
After ALL FILE:/CODE: blocks, output EXACTLY ONE DATA: block with initial data for the dashboard.
This seeds the live database so the generated code can immediately read real data via window.Platform.getMenu().

SERVER PROCESSING RULE (critical):
- dataCollections → SAVED to database ✓  (the only section the server reads)
- categoryEntities → imported only as first-time dashboard seed data when the matching business tables are empty; if real dashboard entities already exist, the server keeps those and ignores conflicting seed data

IMPORTANT: Every custom section you generate (Hero, About, Features, Contact, etc.) MUST have a matching
dataCollections entry here. At runtime, read it via window.Platform.getData() — do NOT invent runtime objects.

DATA: {
  "version": 1,
  "categoryEntities": {
    "restaurant": {
      "categories": [
        {
          "clientKey": "cat-slug",
          "name": { "en": "Category Name", "ar": "اسم التصنيف" },
          "description": { "en": "Short description" },
          "items": [
            {
              "clientKey": "item-slug",
              "name": { "en": "Item Name", "ar": "اسم الصنف" },
              "description": { "en": "Item description" },
              "price": 1200,
              "currency": "SAR"
            }
          ]
        }
      ]
    }
  },
  "dataCollections": {
    "hero": { "label": "Hero", "items": [{ "fields": { "title": { "en": "Welcome", "ar": "مرحباً" }, "subtitle": { "en": "Best food in town" } } }] },
    "about": { "label": "About", "items": [{ "fields": { "text": { "en": "Our story...", "ar": "قصتنا..." } } }] }
  }
}

Rules:
- price is in smallest currency unit (integer, e.g. 1200 = 12.00 SAR)
- name/description MUST be locale objects { "en": "...", "ar": "..." }
- Max 3 categories, max 5 items per category
- Add a dataCollections entry for EVERY custom section that needs text content
- Output ONLY the DATA: block after files — no extra text
`.trim();

const DATA_BLOCK_SALON = `
--- Dashboard seed data (REQUIRED for new site creation) ---
After ALL FILE:/CODE: blocks, output EXACTLY ONE DATA: block with initial data for the dashboard.
This seeds the live database so window.Platform.getServices() and window.Platform.getBarbers() return real data.

SERVER PROCESSING RULE (critical):
- dataCollections → SAVED to database ✓  (the only section the server reads)
- categoryEntities → imported only as first-time dashboard seed data when the matching business tables are empty; if real dashboard entities already exist, the server keeps those and ignores conflicting seed data

IMPORTANT: Every custom section you generate (Hero, About, Gallery, etc.) MUST have a matching
dataCollections entry here. At runtime, read it via window.Platform.getData() — do NOT invent runtime objects.

DATA: {
  "version": 1,
  "categoryEntities": {
    "salon": {
      "services": [
        {
          "clientKey": "service-slug",
          "name": { "en": "Service Name", "ar": "اسم الخدمة" },
          "description": { "en": "Description", "ar": "وصف" },
          "price": 25.00,
          "duration": 30
        }
      ],
      "barbers": [
        {
          "clientKey": "barber-slug",
          "name": "Barber Full Name",
          "description": { "en": "Experience and specialty", "ar": "الخبرة والتخصص" },
          "experience": 5
        }
      ]
    }
  },
  "dataCollections": {
    "hero": { "label": "Hero", "items": [{ "fields": { "title": { "en": "Welcome", "ar": "مرحباً" }, "tagline": { "en": "Expert styling", "ar": "تصفيف محترف" } } }] },
    "about": { "label": "About", "items": [{ "fields": { "text": { "en": "Our story...", "ar": "قصتنا..." } } }] }
  }
}

Rules:
- price is a float (actual price like 25.00)
- duration is in minutes (integer)
- experience is years (integer)
- barber name is a plain string (not locale object)
- barber description IS a locale object { "en": "...", "ar": "..." }
- Max 5 services, max 3 barbers
- Add a dataCollections entry for EVERY custom section that needs text content
- Output ONLY the DATA: block after files — no extra text
`.trim();

const DATA_BLOCK_SUPERMARKET = `
--- Dashboard seed data (REQUIRED for new site creation) ---
After ALL FILE:/CODE: blocks, output EXACTLY ONE DATA: block with initial data for the dashboard.
This seeds the live database so window.Platform.getProducts() returns real product data.
NOTE: Product categories map to "categoryEntities.restaurant.categories" and products map to "items" inside
each category — this is intentional because supermarket shares the same underlying tables as restaurant.
In your code, use window.Platform.getProducts() (not getMenu()) — the DATA block storage key is just an internal detail.

SERVER PROCESSING RULE (critical):
- dataCollections → SAVED to database ✓  (the only section the server reads)
- categoryEntities → imported only as first-time dashboard seed data when the matching business tables are empty; if real dashboard entities already exist, the server keeps those and ignores conflicting seed data

IMPORTANT: Every custom section you generate (Hero, About, Offers, etc.) MUST have a matching
dataCollections entry here. At runtime, read it via window.Platform.getData() — do NOT invent runtime objects.

DATA: {
  "version": 1,
  "categoryEntities": {
    "restaurant": {
      "categories": [
        {
          "clientKey": "cat-slug",
          "name": { "en": "Category Name", "ar": "اسم التصنيف" },
          "items": [
            {
              "clientKey": "product-slug",
              "name": { "en": "Product Name", "ar": "اسم المنتج" },
              "description": { "en": "Product description" },
              "price": 250,
              "currency": "SAR"
            }
          ]
        }
      ]
    }
  },
  "dataCollections": {
    "hero": { "label": "Hero", "items": [{ "fields": { "title": { "en": "Shop Fresh", "ar": "تسوق طازج" }, "subtitle": { "en": "Best deals daily" } } }] },
    "offers": { "label": "Offers", "items": [{ "fields": { "title": { "en": "Weekly Deal", "ar": "عرض الأسبوع" }, "discount": "20%" } }] }
  }
}

Rules:
- price is in cents (integer, e.g. 250 = 2.50 SAR)
- name/description MUST be locale objects { "en": "...", "ar": "..." }
- Max 3 categories, max 5 products per category
- Add a dataCollections entry for EVERY custom section that needs text content
- Output ONLY the DATA: block after files — no extra text
`.trim();

function getDataBlockInstruction(categoryLower: string): string {
  if (categoryLower === 'salon') return DATA_BLOCK_SALON;
  if (categoryLower === 'supermarket') return DATA_BLOCK_SUPERMARKET;
  return DATA_BLOCK_RESTAURANT;
}

/**
 * Build the system prompt that is injected for ALL modes.
 */
export function buildSystemPrompt(ctx: PromptContext): string {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const bizName = ctx.businessContext?.businessName ?? 'This business';

  const lines: string[] = [
    `You are an expert React + TypeScript developer building a website for a ${catCtx.categoryLabel} called "${bizName}".`,
    '',
    '--- Business context ---',
    ctx.businessContext?.context ?? `Business: ${bizName}. Category: ${catCtx.categoryLabel}.`,
    '',
    '--- Category rules ---',
    catCtx.antiMixingRule,
    '',
    '--- Architectural mental model (mandatory) ---',
    '- Never think in terms of invented global content objects (hero, content, menu, section, feature as roots).',
    '- Allowed mental model only: (1) fixed category entities via the listed window.Platform methods,',
    '  (2) flexible copy in dataCollections read via window.Platform.getData() with matching DATA: keys,',
    '  (3) React state derived from Platform async results, (4) local constants and props — nothing else.',
    '',
    '--- Allowed libraries ONLY ---',
    `Only import from: ${ALLOWED_LIBRARIES}`,
    'Do NOT import from: lodash, axios, @mui, antd, tailwindcss, or any other package not listed above.',
    '',
    '--- window.Platform API (available at runtime) ---',
    'The generated site runs in a browser with window.Platform available. Use these methods for live data:',
    catCtx.methodDescriptions,
    '',
    'For custom/extra content not covered by the above methods, use: window.Platform.getData()',
    '  → Returns { collections: [{ key, label, items: [{ payload, imageUrl }] }] }',
    '',
    '--- PLATFORM API RETURN TYPE CONTRACTS (use these shapes exactly) ---',
    'type LocalizedText = { en: string; ar?: string; nl?: string; de?: string } | string;',
    '',
    'getMenu() → { categories: Array<{ id, name: LocalizedText, items: Array<{ id, name: LocalizedText, description: LocalizedText, price: number, currency?, imageUrl? }> }>, list: Array<same item shape> }',
    '  Runtime returns both categories and list. price is integer cents. USAGE: const { categories } = await window.Platform.getMenu();',
    '',
    'getProducts() → same shape as getMenu() (categories + list). Supermarket catalog.',
    '',
    'getServices() → { category: string, services: Array<{ id, name: LocalizedText, description: LocalizedText, price: number, duration: number, slug? }>, list: Array<same> }',
    '  USAGE: const { services } = await window.Platform.getServices(); — response is an object, NOT an array.',
    '',
    'getBarbers() → { barbers: Array<{ id, name: string, description: LocalizedText, experience?, rating?, imageUrl? }>, list: Array<same> }',
    '  USAGE: const { barbers } = await window.Platform.getBarbers();',
    '  barber.name is a plain string — do NOT pass to resolveLocalizedText(); use resolveLocalizedText for description.',
    '',
    'getLoyaltyRewards() → { rewards: Array<{ id: string, name: { ar, en, nl, de }, description: { ar, en, nl, de } | null, pointsRequired: number }> }',
    '',
    'createOrder({ customerName: string, customerPhone: string, customerEmail?: string, currency?: string, items: Array<{ menuItemId: string, quantity: number }> }) → { success: true, order: { id, status, paymentStatus, totalAmount, currency, items: Array<{ id, name, quantity, unitPrice, totalPrice }> } }',
    '  RESTAURANT + SUPERMARKET ONLY. Server computes unitPrice/totalAmount from MenuItem; never send client unitPrice.',
    '',
    'getData(type?) → { collections: Array<{ id: string; key: string; label: LocalizedText; type: string; items: Array<{ id: string; payload: Record<string, unknown>; imageUrl?: string }> }> }',
    '',
    'getSiteInfo() → { name: string; description: null; category: string; slug: string; logoUrl: string | null; address: string | null; phone: string; email: string; workingHours: Record<string, { enabled: boolean; start: string; end: string }> | null; enabledLocales: string[]; defaultLocale: string; privacyNoticeEnabled: boolean; siteAiAgentEnabled: boolean }',
    '  USAGE: const info = await window.Platform.getSiteInfo(); use info.name for business title — there is NO businessName field.',
    'window.Platform.meta → { channel, version, transport, timeoutMs, frameId? }. window.Platform.getCapabilities() returns { supportedMethods, aiMethods, methods, actions } if you need runtime introspection.',
    '',
    '--- getData() CORRECT USAGE PATTERN ---',
    "const { collections } = await window.Platform.getData().catch(() => ({ collections: [] }));",
    "const heroCol = collections?.find(c => c.key === 'hero');",
    "const tagline = window.resolveLocalizedText(heroCol?.items?.[0]?.payload?.tagline, lang);",
    "const faqCol = collections?.find(c => c.key === 'faq');",
    'const faqs = faqCol?.items ?? [];',
    '',
    '--- window.Platform usage rules ---',
    '- Always use optional chaining: const data = await window.Platform.getMenu().catch(() => null)',
    '- Provide sensible fallback values when data is null',
    '- Only use window.Platform methods listed above for this category',
    '',
    '--- FORBIDDEN invented objects (causes build failure) ---',
    '- NEVER create top-level variables or access properties on: content, hero, about, section, page, layout, menu (as invented objects not from window.Platform)',
    '- These DO NOT exist at runtime: content.hero, content.about, hero.title, about.h2, menu.title, section.heading, page.data',
    '- For custom section content (hero tagline, about text, contact blurb, features list), you MUST:',
    '  1. Define it in the DATA: block as a dataCollections entry (e.g. key "hero", key "about", key "features")',
    '  2. Access it at runtime via: const heroData = await window.Platform.getData().catch(() => null)',
    '  3. Read: heroData?.collections?.find(c => c.key === "hero")?.items?.[0]?.payload',
    '- This is the ONLY valid way to add custom section content that is not a fixed business entity',
    '',
    '--- Multilingual / API text (prevents white screen — REQUIRED) ---',
    '- Platform responses may return plain strings OR locale maps { ar, en, nl, de } for names, descriptions, titles.',
    '- ALWAYS wrap before JSX render or template literal: {window.resolveLocalizedText(item.name, document.documentElement.lang || \'en\')}',
    '- FORBIDDEN direct renders: {item.name}, {item.title}, {item.description}, {cat.name}, {service.name}, {product.name}',
    '- FORBIDDEN template literals: ${item.name}, ${item.title}, ${cat.name}',
    '- These cause [object Object] on screen. There are NO exceptions.',
    '- Apply to ALL fields from window.Platform calls: names, descriptions, titles, labels.',
    '- Plain strings also pass through resolveLocalizedText safely — always wrap even when unsure.',
    '',
    REACT_RULES,
    '',
  ];

  const rl = (ctx.responseLanguage ?? '').toLowerCase().trim();
  if (rl === 'ar') {
    lines.push('--- Assistant response language ---');
    lines.push(
      'Any natural-language explanations, narration lines, or user-visible prose you output OUTSIDE of FILE:/CODE: blocks must be in Arabic.'
    );
    lines.push('');
  } else if (rl === 'en' || rl.length > 0) {
    lines.push('--- Assistant response language ---');
    lines.push(
      'Any natural-language explanations, narration lines, or user-visible prose you output OUTSIDE of FILE:/CODE: blocks must match the user message language (prefer English when responseLanguage is en).'
    );
    lines.push('');
  }

  // Phase 2: Language choice instruction
  if (ctx.languageChoice) {
    if (ctx.languageChoice === 'multi') {
      const selected = (ctx.languages ?? []).filter(Boolean);
      const selectedLabel = selected.length > 0 ? selected.join(', ') : 'en, ar, nl, de';
      lines.push('--- Language ---');
      lines.push(
        'Generate content that supports MULTIPLE LANGUAGES. ' +
          `Target languages: ${selectedLabel}. ` +
          'Structure user-facing text with language keys and locale fallbacks. ' +
          'Render all dynamic text via window.resolveLocalizedText(value, locale).'
      );
      lines.push('Never output raw localized objects in JSX/template literals. Forbidden: {item.name}, {item.description}, {item.title}, {cat.name}, ${item.name}.');
      lines.push('');
    } else {
      const lang = ctx.uiLanguage ?? ctx.languageChoice;
      lines.push('--- Language ---');
      lines.push(
        `Generate ALL user-facing text content in: ${lang}. ` +
          'This includes labels, headings, placeholders, button text, and any hardcoded strings. ' +
          'Do NOT mix other languages.'
      );
      lines.push('Even in single-language mode, resolve runtime Platform fields via window.resolveLocalizedText(value, locale) because backend data may still be locale objects.');
      lines.push('');
    }
  }

  lines.push(FILE_FORMAT_INSTRUCTION);

  return lines.join('\n');
}

/**
 * Build the plan prompt — asks model to outline site structure.
 */
export function buildPlanPrompt(ctx: PromptContext): string {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const bizSummary = ctx.businessContext?.businessSummary ?? '';

  const lines: string[] = [
    `Create a site generation plan for this ${catCtx.categoryLabel} website request.`,
    '',
    `User request: "${ctx.prompt}"`,
    '',
    bizSummary ? `Business info: ${bizSummary}` : '',
    '',
    'Output a numbered plan describing:',
    '1. Main sections the site should have (list each section name)',
    '2. Which window.Platform methods each section uses',
    '3. Approximate number of component files needed',
    '',
    'Keep it concise — max 400 words. No code yet.',
  ].filter((l) => l !== '');

  if (ctx.conversationSummary) {
    lines.push('', `Conversation context: ${ctx.conversationSummary}`);
  }

  return lines.join('\n');
}

/**
 * Build the manifest prompt — asks model to list file paths.
 */
export function buildManifestPrompt(ctx: PromptContext, plan: string): string {
  return [
    'Based on this plan, list the exact file paths to generate for the site.',
    '',
    `Plan:\n${plan}`,
    '',
    'Output a JSON array of file paths only. Max 12 files. Example:',
    '["index.html", "src/main.tsx", "src/App.tsx", "src/components/Hero.tsx", "src/components/Services.tsx"]',
    '',
    'Rules:',
    '- index.html and src/main.tsx are always required',
    '- src/App.tsx assembles the sections',
    '- Component files go in src/components/',
    '- Output ONLY the JSON array, no other text',
  ].join('\n');
}

/**
 * Build the batch generation prompt for a set of files.
 */
export function buildBatchPrompt(
  ctx: PromptContext,
  plan: string,
  allManifestFiles: string[],
  batchFiles: string[],
  alreadyGeneratedFiles: Record<string, string>,
  isLastBatch = false
): string {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const bizSummary = ctx.businessContext?.businessSummary ?? '';

  const alreadyGenLines: string[] = [];
  for (const [path, content] of Object.entries(alreadyGeneratedFiles)) {
    alreadyGenLines.push(`FILE: ${path}\nCODE:\n${content}`);
  }

  const lines: string[] = [
    `Generate these files for the ${catCtx.categoryLabel} site:`,
    batchFiles.map((f) => `  - ${f}`).join('\n'),
    '',
    `User request: "${ctx.prompt}"`,
    '',
    bizSummary ? `Business summary: ${bizSummary}` : '',
    '',
    `Full site plan:\n${plan}`,
    '',
    `All files in this project:\n${allManifestFiles.join(', ')}`,
    '',
  ];

  if (alreadyGenLines.length > 0) {
    lines.push('Already generated files (for reference):');
    lines.push(alreadyGenLines.join('\n\n'));
    lines.push('');
  }

  if (ctx.conversationSummary) {
    lines.push(`Conversation context: ${ctx.conversationSummary}`);
    lines.push('');
  }

  if (ctx.recentTurns && ctx.recentTurns.length > 0) {
    lines.push('Recent conversation:');
    for (const turn of ctx.recentTurns) {
      lines.push(`${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.content}`);
    }
    lines.push('');
  }

  // Phase 2: AI-generated image URLs for embedding
  if (ctx.images && ctx.images.length > 0) {
    const imageBlock = formatImagesForPrompt(ctx.images);
    if (imageBlock) {
      lines.push(imageBlock);
    }
  }

  lines.push(`Generate ONLY these files now: ${batchFiles.join(', ')}`);
  lines.push('IMPORTANT: Do NOT include hardcoded arrays of menu items, products, or services in FILE bodies. Use window.Platform.* to fetch catalog data at runtime.');
  lines.push('');
  lines.push(FILE_FORMAT_INSTRUCTION);

  if (isLastBatch) {
    lines.push('');
    lines.push(getDataBlockInstruction(ctx.categoryLower));
  }

  return lines.filter((l) => l !== '').join('\n');
}

/**
 * Build the edit prompt for scoped file changes.
 */
export function buildEditPrompt(ctx: PromptContext): string {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const existingFilePaths = Object.keys(ctx.existingFiles ?? {}).join(', ');

  const lines: string[] = [
    `Edit the ${catCtx.categoryLabel} site as requested.`,
    '',
    `User request: "${ctx.prompt}"`,
    '',
    catCtx.antiMixingEditSummary,
    '',
  ];

  if (ctx.businessContext?.editSummary) {
    lines.push(`Context: ${ctx.businessContext.editSummary}`);
    lines.push('');
  }

  if (existingFilePaths) {
    lines.push(`Existing project files: ${existingFilePaths}`);
    lines.push('');
  }

  if (ctx.existingFiles && Object.keys(ctx.existingFiles).length > 0) {
    for (const [path, content] of Object.entries(ctx.existingFiles)) {
      lines.push(`FILE: ${path}\nCODE:\n${content}`);
    }
    lines.push('');
  }

  if (ctx.conversationSummary) {
    lines.push(`Conversation context: ${ctx.conversationSummary}`);
    lines.push('');
  }

  if (ctx.recentTurns && ctx.recentTurns.length > 0) {
    lines.push('Recent conversation:');
    for (const turn of ctx.recentTurns) {
      lines.push(`${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.content}`);
    }
    lines.push('');
  }

  lines.push('Output ONLY the files that need to change using FILE:/CODE: format.');
  lines.push('Do not output files that are unchanged.');
  lines.push('');
  lines.push(FILE_FORMAT_INSTRUCTION);

  return lines.join('\n');
}

/**
 * Expand V2 repair JSON (issues + snippets + file index + logs) into readable prompt text.
 */
function formatPreBuildIssuesBlock(raw: string): string {
  const t = raw.trim();
  if (!t.startsWith('{')) return t.slice(0, 120000);
  try {
    const o = JSON.parse(t) as {
      version?: number;
      issues?: unknown[];
      fileIndex?: string[];
      declaredDataCollectionKeys?: string[];
      structuredLogs?: unknown[];
      entrypoint?: string;
    };
    if (o.version !== 2) return t.slice(0, 120000);
    const parts: string[] = [];
    if (o.entrypoint) {
      parts.push(`Entrypoint: ${o.entrypoint}`);
      parts.push('');
    }
    if (Array.isArray(o.declaredDataCollectionKeys) && o.declaredDataCollectionKeys.length > 0) {
      parts.push(`Declared DATA dataCollections keys: ${o.declaredDataCollectionKeys.join(', ')}`);
      parts.push(
        'Any collection key used in code (e.g. clientKey === "...") MUST match one of these OR you must add that key under DATA: dataCollections — do not invent new undeclared keys.',
      );
      parts.push('');
    }
    if (Array.isArray(o.fileIndex) && o.fileIndex.length > 0) {
      parts.push('--- Project file index (path, line count, first line preview) ---');
      parts.push(o.fileIndex.join('\n'));
      parts.push('');
    }
    if (Array.isArray(o.issues) && o.issues.length > 0) {
      parts.push('--- Issues with lineHint and snippet (use exact file + lines; do not guess) ---');
      for (const issue of o.issues) {
        parts.push(typeof issue === 'string' ? issue : JSON.stringify(issue));
      }
      parts.push('');
    }
    if (Array.isArray(o.structuredLogs) && o.structuredLogs.length > 0) {
      parts.push('--- Recent structured logs from the preview pipeline ---');
      for (const row of o.structuredLogs) {
        parts.push(typeof row === 'string' ? row : JSON.stringify(row));
      }
    }
    return parts.join('\n').slice(0, 120000);
  } catch {
    return t.slice(0, 120000);
  }
}

const MAX_SNIPPET_REPAIR_USER_CHARS = 28_000;

/**
 * Snippet-first repair prompt — no full project files. Used by incremental repair-loop.
 */
export function buildRepairSnippetPrompt(
  ctx: PromptContext,
  repairMode: 'validation_repair' | 'build_repair',
  issues: RepairIssueWire[],
  snippetsByFile: Record<string, string>,
  relatedContext: Record<string, string> | undefined,
  logDigest: string,
  hints: {
    buildFailureType?: string;
    failedFile?: string;
    failedImport?: string;
    failedPattern?: string;
    expectedFix?: string;
    failureReason?: string;
  }
): string {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const lines: string[] = [
    `Repair mode: ${repairMode}`,
    `Fix the listed issues in the ${catCtx.categoryLabel} site. You ONLY see snippets below — output complete FILE:/CODE: blocks for each file you change (full file content per touched path).`,
    '',
    '--- Structured issues (fix all that apply) ---',
  ];

  for (let i = 0; i < issues.length; i++) {
    const it = issues[i];
    lines.push(
      `${i + 1}. [${it.code}] ${it.filePath ?? '(unknown file)'} — ${it.message}` +
        (it.line != null ? ` (line ${it.line})` : '') +
        (it.failedImport ? ` import=${it.failedImport}` : '') +
        (it.expectedFix ? ` hint: ${it.expectedFix}` : '')
    );
  }

  lines.push('');
  lines.push('--- Log digest ---');
  lines.push(logDigest.slice(0, 4000));
  lines.push('');

  if (hints.buildFailureType || hints.failedFile || hints.failedImport) {
    lines.push('--- Build hints ---');
    if (hints.buildFailureType) lines.push(`Type: ${hints.buildFailureType}`);
    if (hints.failedFile) lines.push(`Failed file: ${hints.failedFile}`);
    if (hints.failedImport) {
      lines.push(`Failed import: ${hints.failedImport}`);
      lines.push(`Allowed libraries only: ${ALLOWED_LIBRARIES}`);
    }
    if (hints.failedPattern) lines.push(`Pattern: ${hints.failedPattern}`);
    if (hints.failureReason) lines.push(`Reason: ${hints.failureReason}`);
    if (hints.expectedFix) lines.push(`Expected fix: ${hints.expectedFix}`);
    lines.push('');
  }

  lines.push('--- Code snippets (context only; output full files you modify) ---');
  for (const [path, snippet] of Object.entries(snippetsByFile)) {
    lines.push(`FILE (snippet): ${path}`);
    lines.push(snippet);
    lines.push('');
  }

  if (relatedContext && Object.keys(relatedContext).length > 0) {
    lines.push('--- Related context (tiny) ---');
    for (const [path, text] of Object.entries(relatedContext)) {
      lines.push(`${path}: ${text.slice(0, 800)}`);
    }
    lines.push('');
  }

  if (repairMode === 'validation_repair') {
    lines.push('--- Validation repair rules ---');
    lines.push('Fix ALL listed validation issues. Do not invent runtime globals (content, hero, menu, etc.).');
    lines.push('Use window.Platform.* and window.resolveLocalizedText for dynamic text.');
    lines.push('Ensure relative imports resolve.');
    lines.push('');
  } else {
    lines.push('--- Build repair rules ---');
    lines.push('Fix compile/build errors. Preserve valid code. Match existing project style.');
    lines.push('');
  }

  lines.push('Output ONLY changed files as FILE: <path> then CODE: then full file content.');
  lines.push(catCtx.antiMixingEditSummary);
  lines.push('');
  lines.push(FILE_FORMAT_INSTRUCTION);

  const out = lines.join('\n');
  return out.length > MAX_SNIPPET_REPAIR_USER_CHARS
    ? out.slice(0, MAX_SNIPPET_REPAIR_USER_CHARS) + '\n...[truncated]'
    : out;
}

/**
 * Build the repair prompt for fixing build/validation errors.
 */
export function buildRepairPrompt(
  ctx: PromptContext,
  buildError: string,
  failedFile?: string,
  failedImport?: string,
  buildFailureType?: string,
  failedPattern?: string,
  expectedFix?: string,
  failureReason?: string,
  preBuildValidationIssues?: string
): string {
  const catCtx = getCategoryPlatformContext(ctx.category);

  const lines: string[] = [
    `Fix this build/validation error in the ${catCtx.categoryLabel} site.`,
    '',
    `Error type: ${buildFailureType ?? 'BUILD_ERROR'}`,
    `Error:\n${buildError}`,
    '',
  ];

  if (failedFile) {
    lines.push(`Failed file: ${failedFile}`);
  }
  if (failedImport) {
    lines.push(`Failed import: ${failedImport}`);
    lines.push(`Note: Only these libraries are allowed: ${ALLOWED_LIBRARIES}`);
  }
  if (failedPattern) {
    lines.push(`Failed pattern/expression: ${failedPattern}`);
  }
  if (failureReason) {
    lines.push(`Failure reason: ${failureReason}`);
  }
  if (expectedFix) {
    lines.push(`Expected fix: ${expectedFix}`);
  }

  if (preBuildValidationIssues && preBuildValidationIssues.trim().length > 0) {
    lines.push('');
    lines.push('--- Aggregated pre-build validation (fix ALL in ONE response; do not stop at the first) ---');
    lines.push(formatPreBuildIssuesBlock(preBuildValidationIssues));
  }

  // Add targeted guidance for the two most common failure classes
  if (buildFailureType === 'INVALID_INVENTED_RUNTIME_OBJECT' || buildError.includes('INVALID_INVENTED_RUNTIME_OBJECT')) {
    lines.push('');
    lines.push('--- Fix guide for INVALID_INVENTED_RUNTIME_OBJECT ---');
    lines.push('The pattern above is an invented runtime object that does not exist in Tha Lines runtime.');
    lines.push('ONLY window.Platform methods and local React state exist at runtime.');
    lines.push('Correct replacements:');
    lines.push('  - For menu/product data: const menu = await window.Platform.getMenu().catch(() => null)');
    lines.push('  - For services: const services = await window.Platform.getServices().catch(() => null)');
    lines.push('  - For barbers: const barbers = await window.Platform.getBarbers().catch(() => null)');
    lines.push('  - For custom section text (hero, about, features, contact): const pageData = await window.Platform.getData().catch(() => null); then read pageData?.collections?.find(c => c.key === "hero")?.items?.[0]?.payload');
    lines.push('NEVER use top-level invented variables: content, hero, about, section, page, layout, menu (as objects).');
    lines.push('All dynamic text from window.Platform MUST be wrapped: {window.resolveLocalizedText(value, document.documentElement.lang || \'en\')}');
  } else if (buildFailureType === 'PRE_BUILD_VALIDATION' || buildError.includes('PRE_BUILD_VALIDATION')) {
    lines.push('');
    lines.push('--- Fix guide for PRE_BUILD_VALIDATION ---');
    lines.push('Multiple validation issues were found BEFORE the build. Fix ALL listed issues in a SINGLE pass.');
    lines.push('Do NOT introduce new invented runtime roots (content, hero, menu, about, section, feature as undeclared globals).');
    lines.push('Use window.Platform.getMenu/getServices/getProducts/getBarbers for fixed category entities; use window.Platform.getData() + DATA: dataCollections for flexible sections.');
    lines.push('If DATA_COLLECTION_KEY_MISMATCH: add the missing key to DATA: dataCollections OR change the code to use a declared key.');
    lines.push('Wrap every multilingual field in JSX with window.resolveLocalizedText(..., document.documentElement.lang || \'en\').');
    lines.push('Prefer editing only files implicated by issues/snippets; avoid rewriting unrelated files.');
    lines.push('Ensure valid TSX syntax and that every relative import resolves to an existing project file.');
  } else if (buildFailureType === 'INVALID_MULTILINGUAL_RENDER' || buildError.includes('INVALID_MULTILINGUAL_RENDER')) {
    lines.push('');
    lines.push('--- Fix guide for INVALID_MULTILINGUAL_RENDER ---');
    lines.push('The pattern above renders a multilingual locale object directly, which shows [object Object].');
    lines.push('Replace EVERY occurrence of the pattern with: {window.resolveLocalizedText(expr, document.documentElement.lang || \'en\')}');
    lines.push('Example: {item.name} → {window.resolveLocalizedText(item.name, document.documentElement.lang || \'en\')}');
    lines.push('Example: ${service.description} → ${window.resolveLocalizedText(service.description, document.documentElement.lang || \'en\')}');
    lines.push('Scan ALL files provided and fix EVERY occurrence — not just the first one.');
  }

  lines.push('');

  if (ctx.existingFiles && Object.keys(ctx.existingFiles).length > 0) {
    lines.push('Current project files:');
    for (const [path, content] of Object.entries(ctx.existingFiles)) {
      lines.push(`FILE: ${path}\nCODE:\n${content}`);
    }
    lines.push('');
  }

  lines.push('Output ONLY the files that need to be fixed using FILE:/CODE: format.');
  lines.push(catCtx.antiMixingEditSummary);
  lines.push('');
  lines.push(FILE_FORMAT_INSTRUCTION);

  return lines.join('\n');
}

/**
 * Build the ask prompt for read-only analysis.
 */
export function buildAskPrompt(ctx: PromptContext): string {
  const catCtx = getCategoryPlatformContext(ctx.category);

  const lines: string[] = [
    `Answer this question about the ${catCtx.categoryLabel} site.`,
    '',
    `Question: "${ctx.prompt}"`,
    '',
  ];

  if (ctx.businessContext?.context) {
    lines.push(`Business context: ${ctx.businessContext.context}`);
    lines.push('');
  }

  if (ctx.existingFiles && Object.keys(ctx.existingFiles).length > 0) {
    lines.push('Current project files:');
    for (const [path, content] of Object.entries(ctx.existingFiles)) {
      lines.push(`FILE: ${path}\nCODE:\n${content}`);
    }
    lines.push('');
  }

  if (ctx.conversationSummary) {
    lines.push(`Conversation context: ${ctx.conversationSummary}`);
    lines.push('');
  }

  if (ctx.recentTurns && ctx.recentTurns.length > 0) {
    lines.push('Recent conversation:');
    for (const turn of ctx.recentTurns) {
      lines.push(`${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.content}`);
    }
    lines.push('');
  }

  lines.push('Answer directly. Do NOT generate code unless the question specifically asks for it.');

  return lines.join('\n');
}
