/**
 * Staged validation of generated project files.
 * Ported from lib/ai-project/validate-imports.ts and lib/ai-project/validate-generated-code.ts.
 * Behavior must stay identical so orchestrator and render-site agree on errors.
 */

import type { ProjectFiles, ValidationError, ValidationReport } from '../types';
import { validateGeneratedSyntax } from '../lib/validate-generated-syntax';
import {
  AI_ALLOWED_METHODS_BY_CATEGORY,
  RUNTIME_SUPPORTED_METHODS_BY_CATEGORY,
  type PlatformCategoryUpper,
} from '../platform/contract-snapshot';

// ---------------------------------------------------------------------------
// Allowed libraries (mirrors lib/ai-project/allowed-libraries.ts)
// ---------------------------------------------------------------------------

const ALLOWED_LIBRARIES = new Set([
  'react',
  'react-dom',
  'react-dom/client',
  'react-icons',
  'clsx',
  'framer-motion',
  'tailwind-merge',
  'lucide-react',
  '@tabler/icons-react',
  'react-router-dom',
  'date-fns',
  'zustand',
  'recharts',
  'react-hook-form',
  'swiper',
  'leaflet',
  'react-leaflet',
]);

function normalizeImportToPackage(specifier: string): string {
  const s = specifier.replace(/^['"]|['"]$/g, '').trim();
  if (!s) return '';
  const firstSlash = s.indexOf('/');
  if (firstSlash === -1) return s;
  const subpath = s.slice(0, firstSlash);
  if (subpath.startsWith('@')) {
    const secondSlash = s.indexOf('/', firstSlash + 1);
    return secondSlash >= 0 ? s.slice(0, secondSlash) : s;
  }
  if (s === 'react-dom/client' || s.startsWith('react-dom/')) {
    return s.startsWith('react-dom/client') ? 'react-dom/client' : 'react-dom';
  }
  return s.slice(0, firstSlash);
}

function isAllowedLibrary(specifier: string): boolean {
  const pkg = normalizeImportToPackage(specifier);
  if (ALLOWED_LIBRARIES.has(pkg)) return true;
  if (pkg === 'react-icons' || specifier.startsWith('react-icons/')) return true;
  if (pkg === 'date-fns' || specifier.startsWith('date-fns/')) return true;
  if (pkg === 'recharts' || specifier.startsWith('recharts/')) return true;
  if (pkg === 'swiper' || specifier.startsWith('swiper/')) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Import extraction
// ---------------------------------------------------------------------------

const DYNAMIC_IMPORT_RE = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function extractImportSpecifiers(content: string): Set<string> {
  const out = new Set<string>();
  let m;
  const importRe = /(?:import|require)\s*?(?:(?:(?:[\w*\s{},]*)\s+from\s+)?|(?:\s*\(\s*))['"]([^"']+)['"]/g;
  importRe.lastIndex = 0;
  while ((m = importRe.exec(content)) !== null) {
    out.add(m[1].trim());
  }
  DYNAMIC_IMPORT_RE.lastIndex = 0;
  while ((m = DYNAMIC_IMPORT_RE.exec(content)) !== null) {
    out.add(m[1].trim());
  }
  return out;
}

// ---------------------------------------------------------------------------
// Library import validation
// ---------------------------------------------------------------------------

function validateAllowedLibraries(files: ProjectFiles): ValidationError[] {
  const errors: ValidationError[] = [];
  const disallowed: string[] = [];

  for (const [, content] of Object.entries(files)) {
    if (typeof content !== 'string') continue;
    for (const spec of Array.from(extractImportSpecifiers(content))) {
      if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('data:')) continue;
      if (spec.endsWith('.css') && !spec.includes('node_modules')) continue;
      if (!isAllowedLibrary(spec)) disallowed.push(spec);
    }
  }

  const unique = Array.from(new Set(disallowed));
  if (unique.length > 0) {
    errors.push({
      type: 'INVALID_IMPORTS',
      message: `Project uses disallowed libraries: ${unique.join(', ')}. Allowed: ${[...ALLOWED_LIBRARIES].filter((l) => l !== 'react-dom/client').join(', ')} (and react-dom/client).`,
    });
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Local import validation
// ---------------------------------------------------------------------------

const RELATIVE_IMPORT_RE = /^import\s+.+from\s+['"]([^'"]+)['"]/gm;
const SOURCE_EXT_RE = /\.(tsx?|jsx?)$/i;

function getRelativeImportSpecifiers(content: string): string[] {
  const out: string[] = [];
  let m;
  RELATIVE_IMPORT_RE.lastIndex = 0;
  while ((m = RELATIVE_IMPORT_RE.exec(content)) !== null) {
    const spec = (m[1] ?? '').trim();
    if (spec.startsWith('.')) out.push(spec);
  }
  return out;
}

function normalizePathForResolution(p: string): string {
  return p.replace(/\\/g, '/').trim();
}

function resolveImportPath(fromPath: string, rel: string): string[] {
  const fromParts = normalizePathForResolution(fromPath).split('/').filter(Boolean);
  fromParts.pop();
  const relParts = rel.split('/');
  const out: string[] = [...fromParts];
  for (const p of relParts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  const base = out.join('/');
  return [
    `${base}.tsx`, `${base}.jsx`, `${base}.ts`, `${base}.js`,
    `${base}/index.tsx`, `${base}/index.jsx`, `${base}/index.ts`, `${base}/index.js`,
  ];
}

function validateLocalImports(files: ProjectFiles): ValidationError[] {
  const errors: ValidationError[] = [];
  const pathSet = new Set<string>();
  for (const p of Object.keys(files)) {
    pathSet.add(normalizePathForResolution(p));
  }

  for (const [filePath, content] of Object.entries(files)) {
    if (typeof content !== 'string' || !SOURCE_EXT_RE.test(filePath)) continue;
    for (const rel of getRelativeImportSpecifiers(content)) {
      const candidates = resolveImportPath(filePath, rel);
      if (!candidates.some((c) => pathSet.has(normalizePathForResolution(c)))) {
        errors.push({
          type: 'INVALID_LOCAL_IMPORTS',
          message: `Import not found: "${rel}" in ${filePath}. Ensure the file exists in the project.`,
          failedFile: filePath,
          failedImport: rel,
        });
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Generated code validation (invented content objects)
// ---------------------------------------------------------------------------

const FORBIDDEN_PATTERNS: Array<{
  pattern: RegExp;
  label: string;
  failureClass: 'INVALID_INVENTED_RUNTIME_OBJECT' | 'INVALID_MULTILINGUAL_RENDER';
  reason: string;
  expectedFix: string;
}> = [
  {
    pattern: /content\s*\.\s*(hero|about|booking|contact|div|menu|section)(\s*\.\s*\w+)?/,
    label: 'content.(hero|about|booking|contact|div|menu|section)',
    failureClass: 'INVALID_INVENTED_RUNTIME_OBJECT',
    reason: 'Generated code references invented runtime content objects that do not exist in Tha Lines runtime.',
    expectedFix:
      'Replace with window.Platform.getMenu/getServices/getData and DataCollections — never content.* roots.',
  },
  {
    pattern: /(hero|about|contact|menu)\s*\.\s*(section|h2|title|content|heading|div|subtitle|description)\b/,
    label: '(hero|about|contact|menu).(section|h2|title|content|heading|div|subtitle|description)',
    failureClass: 'INVALID_INVENTED_RUNTIME_OBJECT',
    reason: 'Generated code references invented nested section objects (hero/about/menu/etc.) that are undefined at runtime.',
    expectedFix:
      'Use window.Platform.getData() for dataCollections (clientKey) and resolveLocalizedText; or fixed Platform APIs.',
  },
  {
    pattern: /(section|feature)\s*\.\s*(title|description|heading|subtitle|content)\b/,
    label: '(section|feature).(title|description|heading|subtitle|content)',
    failureClass: 'INVALID_INVENTED_RUNTIME_OBJECT',
    reason: 'Generated code references invented section/feature objects that are undefined at runtime.',
    expectedFix: 'Store copy in DataCollections and read via window.Platform.getData(); never section.* or feature.* roots.',
  },
  {
    pattern: /\bpage\s*\.\s*hero\b/,
    label: 'page.hero',
    failureClass: 'INVALID_INVENTED_RUNTIME_OBJECT',
    reason: 'Invented page content root does not exist at runtime.',
    expectedFix: 'Use window.Platform.getData() and a dataCollection clientKey (e.g. hero).',
  },
  {
    pattern: /\{[a-zA-Z_$][\w$]*(?:\[[\w'"]+\])*(?:\??\.[a-zA-Z_$][\w$]*(?:\[[\w'"]+\])*)*\??\.(?:name|description|title)(?:\??\.[a-zA-Z]{2,3})?\}/,
    label: "{item.name} → resolveLocalizedText",
    failureClass: 'INVALID_MULTILINGUAL_RENDER',
    reason: 'Direct rendering of multilingual object in JSX causes [object Object] and runtime rendering failures.',
    expectedFix: "Resolve display text with window.resolveLocalizedText(value, document.documentElement.lang || 'en') before render.",
  },
  {
    pattern: /\$\{[a-zA-Z_$][\w$]*(?:\[[\w'"]+\])*(?:\??\.[a-zA-Z_$][\w$]*(?:\[[\w'"]+\])*)*\??\.(?:name|description|title)(?:\??\.[a-zA-Z]{2,3})?\}/,
    label: '${item.name} → resolveLocalizedText',
    failureClass: 'INVALID_MULTILINGUAL_RENDER',
    reason: 'Template literal interpolates multilingual object directly instead of resolved string.',
    expectedFix: "Resolve display text with window.resolveLocalizedText(value, document.documentElement.lang || 'en') before interpolation.",
  },
];

const CODE_EXTENSIONS = /\.(tsx?|jsx?)$/i;

function validateGeneratedCode(files: ProjectFiles): ValidationError[] {
  const errors: ValidationError[] = [];
  const seen = new Set<string>();

  for (const [filePath, content] of Object.entries(files)) {
    if (typeof content !== 'string' || !CODE_EXTENSIONS.test(filePath)) continue;

    for (const { pattern, failureClass, reason, expectedFix } of FORBIDDEN_PATTERNS) {
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
      const re = new RegExp(pattern.source, flags);
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content)) !== null) {
        const matchText = m[0];
        const key = `${filePath}\0${failureClass}\0${m.index}\0${matchText}`;
        if (seen.has(key)) break;
        seen.add(key);
        errors.push({
          type: 'INVALID_GENERATED_CODE',
          message: `Validation failed (${failureClass}) in ${filePath}: ${reason} Pattern: ${matchText}. Expected fix: ${expectedFix}`,
          failedFile: filePath,
          failedPattern: matchText,
          failureClass,
          reason,
          expectedFix,
        });
        if (matchText.length === 0) {
          re.lastIndex++;
        }
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Manifest completeness (expected paths from plan vs merged output)
// ---------------------------------------------------------------------------

function normalizeProjectPath(p: string): string {
  return p.replace(/^\/+/, '').replace(/\\/g, '/').trim();
}

/**
 * Every manifest path must exist in the merged file map (exact path match after normalization).
 */
export function validateManifestAgainstFiles(manifest: string[], files: ProjectFiles): ValidationReport {
  const errors: ValidationError[] = [];
  const keys = new Set(Object.keys(files).map((k) => normalizeProjectPath(k)));

  for (const raw of manifest) {
    const p = normalizeProjectPath(raw);
    if (!p) continue;
    if (!keys.has(p)) {
      errors.push({
        type: 'MANIFEST_INCOMPLETE',
        message: `Manifest file missing from output: ${p}`,
        failedFile: p,
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Default export validation
// ---------------------------------------------------------------------------

/**
 * Component files (PascalCase .tsx/.ts) must have a default export so they can
 * be imported by other files. Missing default exports cause cryptic build errors.
 */
function validateDefaultExports(files: ProjectFiles): ValidationError[] {
  const errors: ValidationError[] = [];
  for (const [filePath, content] of Object.entries(files)) {
    if (typeof content !== 'string') continue;
    if (!filePath.endsWith('.tsx') && !filePath.endsWith('.ts')) continue;
    // Skip known framework entrypoints that don't need default exports
    const filename = filePath.split('/').pop() ?? '';
    if (filename === 'main.tsx' || filename === 'main.ts') continue;
    if (filename === 'index.ts' || filename === 'index.tsx') continue;
    // Only check PascalCase component files
    if (!/^[A-Z]/.test(filename)) continue;
    // Acceptable forms: `export default X` or `export { X as default }`
    const hasDefault =
      /export\s+default\s/.test(content) || /export\s*\{[^}]*\bdefault\b/.test(content);
    if (!hasDefault) {
      errors.push({
        type: 'INVALID_GENERATED_CODE',
        message: `Component file "${filePath}" has no default export. Add: export default <ComponentName>; at the end of the file.`,
        failedFile: filePath,
        failureClass: 'MISSING_DEFAULT_EXPORT',
        reason: 'Component files imported by other modules must have a default export.',
        expectedFix: 'Add `export default ComponentName;` at the bottom of the file.',
      });
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Platform method name validation (must match lib/server/platform-bridge.ts)
// ---------------------------------------------------------------------------

const VALID_PLATFORM_METHODS = new Set(
  (['SALON', 'RESTAURANT', 'SUPERMARKET'] as PlatformCategoryUpper[]).flatMap(
    (category) => RUNTIME_SUPPORTED_METHODS_BY_CATEGORY[category]
  )
);

function normalizeValidatorCategory(cat?: string): PlatformCategoryUpper | undefined {
  if (!cat || typeof cat !== 'string') return undefined;
  const u = cat.toUpperCase().trim();
  if (u === 'SALON' || u === 'RESTAURANT' || u === 'SUPERMARKET') return u;
  return undefined;
}

/**
 * Catches typos and category-wrong Platform method calls before they reach
 * runtime (e.g. getMenu() in a salon site, createOrder() outside restaurant/supermarket).
 */
function validatePlatformMethodNames(files: ProjectFiles, businessCategory?: string): ValidationError[] {
  const errors: ValidationError[] = [];
  const categoryUpper = normalizeValidatorCategory(businessCategory);
  const methodCallRe = /window\.Platform\.(\w+)\s*\(/g;
  for (const [filePath, content] of Object.entries(files)) {
    if (typeof content !== 'string' || !CODE_EXTENSIONS.test(filePath)) continue;
    methodCallRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = methodCallRe.exec(content)) !== null) {
      const methodName = m[1];
      if (!VALID_PLATFORM_METHODS.has(methodName)) {
        errors.push({
          type: 'INVALID_GENERATED_CODE',
          message: `Invalid Platform method "window.Platform.${methodName}()" in ${filePath}. Valid methods: ${[...VALID_PLATFORM_METHODS].sort().join(', ')}.`,
          failedFile: filePath,
          failedPattern: `window.Platform.${methodName}()`,
          failureClass: 'INVALID_PLATFORM_METHOD',
          reason: `window.Platform.${methodName} does not exist in the Tha Lines runtime.`,
          expectedFix: `Replace with a valid Platform method: ${[...VALID_PLATFORM_METHODS].sort().join(', ')}`,
        });
        continue;
      }
      if (categoryUpper) {
        const allowed = AI_ALLOWED_METHODS_BY_CATEGORY[categoryUpper];
        if (!allowed || !allowed.includes(methodName)) {
          errors.push({
            type: 'INVALID_GENERATED_CODE',
            message: `Platform method "window.Platform.${methodName}()" is not allowed for business category ${categoryUpper} (${filePath}).`,
            failedFile: filePath,
            failedPattern: `window.Platform.${methodName}()`,
            failureClass: 'CATEGORY_WRONG_PLATFORM_METHOD',
            reason: `This API is gated by business category at runtime; use only methods listed for ${categoryUpper} in the prompt contract.`,
            expectedFix: 'Remove or replace with a method allowed for this category (see category-map / platform-bridge).',
          });
        }
      }
    }
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run all staged validations. Returns a ValidationReport.
 * Order: syntax parse → library imports → local imports → generated code patterns
 *        → default exports → platform method names.
 * @param businessCategory optional RESTAURANT | SALON | SUPERMARKET — enables category-gated Platform method checks.
 */
export function validateAll(files: ProjectFiles, businessCategory?: string): ValidationReport {
  const errors: ValidationError[] = [
    ...validateGeneratedSyntax(files),
    ...validateAllowedLibraries(files),
    ...validateLocalImports(files),
    ...validateGeneratedCode(files),
    ...validateDefaultExports(files),
    ...validatePlatformMethodNames(files, businessCategory),
  ];
  return { valid: errors.length === 0, errors };
}
