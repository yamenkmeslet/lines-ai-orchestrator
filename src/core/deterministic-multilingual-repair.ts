import type { ProjectFiles } from '../types';

export type DeterministicRepairInput = {
  failedFile: string;
  failedPattern: string;
};

export type DeterministicRepairResult = {
  applied: boolean;
  verified: boolean;
  reason?: string;
  replacement?: string;
  files?: ProjectFiles;
};

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTemplatePattern(p: string): boolean {
  return p.startsWith('${') && p.endsWith('}');
}

function isJsxPattern(p: string): boolean {
  return p.startsWith('{') && p.endsWith('}') && !isTemplatePattern(p);
}

function extractExpression(pattern: string): string | null {
  if (isTemplatePattern(pattern)) {
    const inner = pattern.slice(2, -1).trim();
    return inner || null;
  }
  if (isJsxPattern(pattern)) {
    const inner = pattern.slice(1, -1).trim();
    return inner || null;
  }
  return null;
}

function buildReplacement(pattern: string, expression: string): string | null {
  const resolved = `window.resolveLocalizedText(${expression}, document.documentElement.lang || 'en')`;
  if (isTemplatePattern(pattern)) return `\${${resolved}}`;
  if (isJsxPattern(pattern)) return `{${resolved}}`;
  return null;
}

function isPatternGone(content: string, pattern: string): boolean {
  if (content.includes(pattern)) return false;
  const expression = extractExpression(pattern);
  if (!expression) return true;
  if (isTemplatePattern(pattern)) {
    const exprRegex = escapeRegex(expression).replace(/\\\s+/g, '\\s*');
    return !(new RegExp(`\\$\\{\\s*${exprRegex}\\s*\\}`)).test(content);
  }
  if (isJsxPattern(pattern)) {
    const exprRegex = escapeRegex(expression).replace(/\\\s+/g, '\\s*');
    return !(new RegExp(`\\{\\s*${exprRegex}\\s*\\}`)).test(content);
  }
  return true;
}

export function applyDeterministicMultilingualRepair(
  files: ProjectFiles,
  input: DeterministicRepairInput,
): DeterministicRepairResult {
  const failedFile = input.failedFile.replace(/\\/g, '/').trim();
  const failedPattern = String(input.failedPattern ?? '').trim();
  const source = files[failedFile];
  if (!failedFile || !failedPattern || typeof source !== 'string') {
    return { applied: false, verified: false, reason: 'missing_failed_file_or_pattern' };
  }
  const expression = extractExpression(failedPattern);
  if (!expression) return { applied: false, verified: false, reason: 'unsupported_pattern_shape' };

  const replacement = buildReplacement(failedPattern, expression);
  if (!replacement) return { applied: false, verified: false, reason: 'replacement_build_failed' };

  // Use global replace so ALL occurrences are fixed in one pass.
  // First-match-only replace caused pattern_still_present_after_patch when the same
  // multilingual expression appeared multiple times in a single file.
  let next = source;
  if (next.includes(failedPattern)) {
    next = next.split(failedPattern).join(replacement);
  } else if (isTemplatePattern(failedPattern)) {
    const exprRegex = escapeRegex(expression).replace(/\\\s+/g, '\\s*');
    const re = new RegExp(`\\$\\{\\s*${exprRegex}\\s*\\}`, 'g');
    next = next.replace(re, replacement);
  } else if (isJsxPattern(failedPattern)) {
    const exprRegex = escapeRegex(expression).replace(/\\\s+/g, '\\s*');
    const re = new RegExp(`\\{\\s*${exprRegex}\\s*\\}`, 'g');
    next = next.replace(re, replacement);
  }

  if (next === source) return { applied: false, verified: false, reason: 'pattern_not_found' };

  const verified = isPatternGone(next, failedPattern);
  return {
    applied: true,
    verified,
    reason: verified ? undefined : 'pattern_still_present_after_patch',
    replacement,
    files: { ...files, [failedFile]: next },
  };
}

