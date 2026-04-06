/**
 * Parser-based syntax check for generated TS/TSX/JS/JSX before treating output as valid.
 */

import { parse } from '@babel/parser';
import type { ProjectFiles, ValidationError } from '../types';

const CODE_EXT = /\.(tsx?|jsx?)$/i;

function parseOptionsForPath(filePath: string): Parameters<typeof parse>[1] {
  const isTsx = /\.tsx$/i.test(filePath);
  const isTs = /\.ts$/i.test(filePath) && !isTsx;
  const isJsx = /\.jsx$/i.test(filePath);

  const plugins: import('@babel/parser').ParserPlugin[] = ['importMeta', 'topLevelAwait'];
  if (isTsx || isTs) {
    plugins.push('typescript');
  }
  if (isTsx || isJsx) {
    plugins.push('jsx');
  }

  return {
    sourceType: 'module',
    allowAwaitOutsideFunction: true,
    errorRecovery: false,
    plugins,
  };
}

/**
 * Return validation errors for files that fail Babel parse (truncated / malformed source).
 */
export function validateGeneratedSyntax(files: ProjectFiles): ValidationError[] {
  const errors: ValidationError[] = [];

  for (const [filePath, content] of Object.entries(files)) {
    if (typeof content !== 'string' || !CODE_EXT.test(filePath)) continue;
    const trimmed = content.trim();
    if (!trimmed) {
      errors.push({
        type: 'SYNTAX_PARSE_ERROR',
        message: `Empty or whitespace-only source: ${filePath}`,
        failedFile: filePath,
      });
      continue;
    }

    try {
      parse(content, parseOptionsForPath(filePath));
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      errors.push({
        type: 'SYNTAX_PARSE_ERROR',
        message: `Parse error in ${filePath}: ${detail}`,
        failedFile: filePath,
      });
    }
  }

  return errors;
}
