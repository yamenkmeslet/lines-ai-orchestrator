/**
 * AI code sanitizer — fixes common formatting and structural errors before validation/build.
 * Ported from app/api/dashboard/project/render-site/route.ts.
 * Must stay behavior-compatible so orchestrator and render-site produce the same output.
 */

import type { ProjectFiles } from '../types';

const CANONICAL_MAIN_TSX = `import { createRoot } from "react-dom/client";
import App from "./App";

const container = document.getElementById("root");
if (container) {
  createRoot(container).render(<App />);
}`;

const TSX_JSX_REGEX = /\.(tsx|jsx)$/i;

function resolveRelativePath(fromDir: string, importPath: string): string {
  const fromSegments = fromDir.split('/').filter(Boolean);
  const pathSegments = importPath.split('/').filter(Boolean);
  for (const seg of pathSegments) {
    if (seg === '.') continue;
    if (seg === '..') fromSegments.pop();
    else fromSegments.push(seg);
  }
  return fromSegments.join('/');
}

/**
 * Sanitize all project files in-place.
 * Returns a new ProjectFiles object with fixes applied.
 */
export function sanitizeProject(files: ProjectFiles): ProjectFiles {
  const result: ProjectFiles = { ...files };

  // Pass 1: per-file text fixes on .tsx, .ts, .css
  for (const filePath of Object.keys(result)) {
    if (!filePath.endsWith('.tsx') && !filePath.endsWith('.ts') && !filePath.endsWith('.css')) continue;
    let content = result[filePath];
    if (typeof content !== 'string') continue;

    // Fix smart quotes
    content = content.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");

    // Fix CSS em-dash → hyphen
    content = content.replace(/–/g, '-');

    // Fix broken navbar className template
    content = content.replace(
      /className=\{navbar-link\$\{(.+?)\}\}/g,
      'className={`navbar-link ${$1}`}'
    );

    // Fix tel links
    content = content.replace(
      /href=\{tel:(.+?)\}/g,
      (_, varName) => `href={\`tel:\${${varName}}\`}`
    );

    // Fix Gallery alt template
    content = content.replace(
      /alt=\{Gallery\s+\$\{(.+?)\}\}/g,
      'alt={`Gallery ${$1}`}'
    );

    // Force canonical src/main.tsx
    if (filePath === 'src/main.tsx') {
      content = CANONICAL_MAIN_TSX;
    }

    // Strip or fix React default import (new JSX transform doesn't need it)
    if (filePath.endsWith('.tsx') || filePath.endsWith('.jsx')) {
      content = content.replace(
        /import\s+React\s*,\s*\{\s*([^}]*)\s*\}\s*from\s+(['"]react['"])\s*;?/gm,
        (_, names, quote) => (names.trim() ? `import { ${names.trim()} } from ${quote}` : '')
      );
      content = content.replace(
        /^import\s+React\s+from\s+['"]react['"]\s*;?\s*$/gm,
        ''
      );
    }

    // Ensure default export in components (same as render-site)
    if (!(/export\s+default\s/.test(content)) && filePath.includes('components/')) {
      const match = content.match(/(?:function|const)\s+([A-Z][A-Za-z0-9]+)/);
      if (match) {
        content += `\n\nexport default ${match[1]};`;
      }
    }

    result[filePath] = content;
  }

  // Pass 2: import normalization — rewrite named imports from components to default imports
  for (const filePath of Object.keys(result)) {
    if (!TSX_JSX_REGEX.test(filePath)) continue;
    let content = result[filePath];
    if (typeof content !== 'string') continue;

    const dir = filePath.replace(/\/[^/]*$/, '') || '.';
    const namedImportRegex = /import\s+\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\s+from\s+(['"])([^'"]+)\2/g;
    content = content.replace(namedImportRegex, (match, name, quote, importPath) => {
      if (!importPath.includes('components/')) return match;
      const parts = importPath.replace(/^\.\//, '').split('/');
      const compIndex = parts.indexOf('components');
      if (compIndex === -1 || compIndex === parts.length - 1) return match;
      const componentName = parts[compIndex + 1].replace(/\.(tsx|jsx|ts|js)$/i, '');
      const resolvedBase = resolveRelativePath(dir, importPath).replace(/\.(tsx|jsx|ts|js)$/i, '');
      if (!resolvedBase.includes('components/')) return match;
      const targetTsx = `${resolvedBase}.tsx`;
      const targetJsx = `${resolvedBase}.jsx`;
      const targetContent =
        result[targetTsx] ??
        result[targetJsx] ??
        result[`src/components/${componentName}.tsx`] ??
        result[`src/components/${componentName}.jsx`];
      if (typeof targetContent !== 'string' || !/export\s+default\s/.test(targetContent)) return match;
      return `import ${name} from ${quote}${importPath}${quote}`;
    });
    result[filePath] = content;
  }

  // Pass 3: FaScissors fix + export default enforcement
  for (const path of Object.keys(result)) {
    let content = result[path];
    if (typeof content !== 'string') continue;

    if (content.includes('FaScissors')) {
      content = content.replace(/FaScissors/g, 'FaCut');
    }

    if (TSX_JSX_REGEX.test(path)) {
      if (!content.includes('export default')) {
        const trimmed = content.trimStart();
        const leadingWsLen = content.length - trimmed.length;
        if (/^(?:function [A-Z]\w*\(|const [A-Z]\w* = \()/.test(trimmed)) {
          content = content.slice(0, leadingWsLen) + 'export default ' + content.slice(leadingWsLen);
        }
      }
      content = content.replace(
        /(export default function \w+\([^)]*\))\s*\{\s*\}/g,
        '$1 { return <></>; }'
      );
      content = content.replace(
        /(export default const \w+ = \([^)]*\))\s*=>\s*\{\s*\}/g,
        '$1 => <></>'
      );
    }

    result[path] = content;
  }

  // Pass 4: safe package stripping + CSS CDN injection
  const SAFE_PACKAGES = new Set([
    'react', 'react-dom', 'react-dom/client',
    'react-icons', 'clsx', 'framer-motion',
    'tailwind-merge', 'lucide-react', '@tabler/icons-react',
    'react-router-dom', 'date-fns', 'zustand',
    'recharts', 'react-hook-form',
    'swiper', 'swiper/react', 'swiper/modules',
    'leaflet', 'react-leaflet',
  ]);

  let leafletNeeded = false;
  let swiperNeeded = false;

  for (const filePath of Object.keys(result)) {
    if (!filePath.endsWith('.tsx') && !filePath.endsWith('.ts')) continue;
    let content = result[filePath];
    if (typeof content !== 'string') continue;

    const importRegex = /^import\s+.*?\s+from\s+['"]([^'"./][^'"]*)['"]/gm;
    let match: RegExpExecArray | null;
    let changed = false;
    while ((match = importRegex.exec(content)) !== null) {
      const pkgName = match[1];
      const rootPkg = pkgName.split('/').slice(0, pkgName.startsWith('@') ? 2 : 1).join('/');
      const isSafe =
        SAFE_PACKAGES.has(pkgName) ||
        SAFE_PACKAGES.has(rootPkg) ||
        pkgName.startsWith('react-icons/');

      if (!isSafe) {
        console.warn(`[ai-orchestrator] unsafe import stripped from ${filePath}: ${pkgName}`);
        content = content.replace(match[0], `/* import removed: ${pkgName} not in allowed packages */`);
        changed = true;
      } else {
        if (pkgName === 'leaflet' || pkgName === 'react-leaflet') leafletNeeded = true;
        if (pkgName === 'swiper' || pkgName.startsWith('swiper/')) swiperNeeded = true;
      }
    }
    if (changed) result[filePath] = content;
  }

  if ((leafletNeeded || swiperNeeded) && typeof result['index.html'] === 'string') {
    let html = result['index.html'];
    if (leafletNeeded) {
      const link = '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />';
      if (!html.includes(link)) html = html.replace('</head>', `  ${link}\n</head>`);
    }
    if (swiperNeeded) {
      const link = '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swiper@11/swiper-bundle.min.css" />';
      if (!html.includes(link)) html = html.replace('</head>', `  ${link}\n</head>`);
    }
    result['index.html'] = html;
  }

  return result;
}
