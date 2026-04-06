/**
 * Section-aware image planning.
 * Analyzes the site plan text to identify sections that should have AI-generated images,
 * builds DALL-E prompts for each, and calls the image generation API.
 *
 * Image failures surface as resultState=degraded (not failed), never thrown.
 */

import { generateImagesParallel } from '../lib/image-gen';
import { getCategoryPlatformContext } from '../platform/category-map';
import type { SectionImageMeta, PromptContext } from '../types';

/** Section keywords that indicate a hero/banner type section */
const HERO_KEYWORDS = ['hero', 'landing', 'banner', 'header', 'cover', 'welcome'];

/** Section keywords that indicate an about/team type section */
const ABOUT_KEYWORDS = ['about', 'story', 'team', 'mission', 'who we are', 'our team'];

interface PlannedImage {
  sectionId: string;
  sectionLabel: string;
  dallePrompt: string;
  alt: string;
}

/**
 * Analyze the plan text and build a list of sections that should have AI-generated images.
 */
export function planImageSections(planText: string, ctx: PromptContext): PlannedImage[] {
  const catCtx = getCategoryPlatformContext(ctx.category);
  const bizName = ctx.businessContext?.businessName ?? 'this business';
  const summary = ctx.businessContext?.businessSummary ?? '';
  const planLower = planText.toLowerCase();

  const planned: PlannedImage[] = [];

  // Hero section — included if plan mentions one
  if (HERO_KEYWORDS.some((kw) => planLower.includes(kw))) {
    planned.push({
      sectionId: 'hero',
      sectionLabel: 'Hero',
      dallePrompt: buildHeroPrompt(catCtx.categoryLabel, bizName, summary),
      alt: `${bizName} hero image`,
    });
  }

  // About/team section — included if plan mentions one
  if (ABOUT_KEYWORDS.some((kw) => planLower.includes(kw))) {
    planned.push({
      sectionId: 'about',
      sectionLabel: 'About',
      dallePrompt: buildAboutPrompt(catCtx.categoryLabel, bizName),
      alt: `${bizName} about section image`,
    });
  }

  return planned;
}

function buildHeroPrompt(categoryLabel: string, bizName: string, summary: string): string {
  const ctx = summary ? `, ${summary}` : '';
  return (
    `Professional hero background image for a ${categoryLabel} called "${bizName}"${ctx}. ` +
    `Wide landscape format (16:9), modern and inviting atmosphere, high quality photography style, ` +
    `warm professional lighting, no text or logos, no people in foreground, ` +
    `suitable for a website hero section background.`
  );
}

function buildAboutPrompt(categoryLabel: string, bizName: string): string {
  return (
    `Interior or workspace photo for a ${categoryLabel} called "${bizName}". ` +
    `Warm authentic atmosphere, professional photography style, no text or logos, ` +
    `suitable for an "About Us" website section.`
  );
}

/**
 * Generate AI images for the planned sections.
 * Returns SectionImageMeta[] — failures are status='failed', never thrown.
 *
 * @param timeoutMs - Per-image timeout in ms (default 20s)
 */
export async function generateSectionImages(
  planText: string,
  ctx: PromptContext,
  timeoutMs = 20_000
): Promise<SectionImageMeta[]> {
  const planned = planImageSections(planText, ctx);

  if (planned.length === 0) {
    console.log('[preview] no sections identified for image generation');
    return [];
  }

  console.log(
    `[preview] generating ${planned.length} image(s): ${planned.map((s) => s.sectionId).join(', ')}`
  );

  const results = await generateImagesParallel(
    planned.map((s) => ({ sectionId: s.sectionId, prompt: s.dallePrompt })),
    timeoutMs
  );

  return planned.map((section) => {
    const result = results.get(section.sectionId);
    if (result) {
      console.log(`[preview] image generated: ${section.sectionId} → ${result.url.slice(0, 60)}...`);
      return {
        sectionId: section.sectionId,
        sectionLabel: section.sectionLabel,
        intent: 'ai-generated' as const,
        prompt: section.dallePrompt,
        alt: section.alt,
        url: result.url,
        status: 'generated' as const,
        revisedPrompt: result.revisedPrompt,
      };
    }

    console.warn(`[preview] image failed: ${section.sectionId}`);
    return {
      sectionId: section.sectionId,
      sectionLabel: section.sectionLabel,
      intent: 'ai-generated' as const,
      prompt: section.dallePrompt,
      alt: section.alt,
      status: 'failed' as const,
    };
  });
}

/**
 * Format image metadata as a prompt context block so the AI can embed URLs in generated code.
 */
export function formatImagesForPrompt(images: SectionImageMeta[]): string {
  const available = images.filter((img) => img.status === 'generated' && img.url);
  if (available.length === 0) return '';

  const lines = [
    '--- AI-Generated images (embed these in the generated code) ---',
    ...available.map(
      (img) =>
        `Section: ${img.sectionLabel} (id: ${img.sectionId})\n  imageUrl: ${img.url}\n  alt: "${img.alt}"`
    ),
    'Use these image URLs as <img src="..."> or CSS background-image in the matching sections.',
    '',
  ];

  return lines.join('\n');
}
