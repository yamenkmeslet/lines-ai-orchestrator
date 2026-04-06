import { z } from 'zod';
import { coerceSiteAiModelAlias } from './normalize';
import type { SiteAiModelAlias } from './types';

export const siteAiModelAliasSchema = z.enum(['openai_max', 'claude_max']);

/**
 * Accepts legacy strings and coerces to openai_max | claude_max (auto → openai_max).
 */
export const siteAiModelRequestSchema = z
  .union([z.string(), z.undefined(), z.null()])
  .transform((raw) => coerceSiteAiModelAlias(raw) as SiteAiModelAlias)
  .pipe(siteAiModelAliasSchema);
