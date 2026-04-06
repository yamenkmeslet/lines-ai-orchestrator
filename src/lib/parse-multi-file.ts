/**
 * Parse AI model multi-file response.
 * Direct port of lib/site-ai/parseMultiFileResponse.ts — behavior must remain identical.
 *
 * Format:
 *   FILE: <path>
 *   CODE:
 *   <content>
 *   FILE: <path2>
 *   ...
 *
 * Optional DATA: { ... } block for flexible content (DataCollections).
 */

/** Same as web `lib/site-ai/parseMultiFileResponse.ts` — leaked narration breaks esbuild. */
const NARRATION_LINE_RE =
  /^(\uD83D\uDD0D|\uD83C\uDFD7\uFE0F|\uD83C\uDFD7|\uD83C\uDFA8|\u2699\uFE0F|\u2699|\u2705)\s+/;

export function stripAgentNarrationLinesFromFileContent(content: string): string {
  return content
    .split('\n')
    .filter((line) => !NARRATION_LINE_RE.test(line.trim()))
    .join('\n');
}

/** Extract optional DATA: { ... } block from raw output. */
export function extractDataPayloadFromRaw(raw: string): { dataPayload: unknown; cleanRaw: string } {
  const match = raw.match(/\bDATA:\s*/im);
  if (!match) return { dataPayload: undefined, cleanRaw: raw };
  const idx = raw.indexOf(match[0]);
  const prefixLen = match[0].length;
  const afterMarker = raw.slice(idx + prefixLen);
  const startBrace = afterMarker.indexOf('{');
  if (startBrace < 0) return { dataPayload: undefined, cleanRaw: raw };
  let depth = 0;
  let end = startBrace;
  for (let i = startBrace; i < afterMarker.length; i++) {
    if (afterMarker[i] === '{') depth++;
    else if (afterMarker[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
  }
  const jsonStr = afterMarker.slice(startBrace, end);
  try {
    const dataPayload = JSON.parse(jsonStr) as unknown;
    const blockEnd = idx + prefixLen + end;
    const cleanRaw = (raw.slice(0, idx) + raw.slice(blockEnd)).trim();
    return { dataPayload, cleanRaw };
  } catch {
    return { dataPayload: undefined, cleanRaw: raw };
  }
}

export function parseMultiFileResponse(raw: string): Record<string, string> {
  const files: Record<string, string> = {};
  const trimmed = raw.trim();
  if (!trimmed) return files;

  // Split only at line-start FILE: so content containing "FILE:" (e.g. in comments) does not break parsing.
  const segments = trimmed.split(/^\s*FILE:\s+/gm);

  for (const segment of segments) {
    const seg = segment.trim();
    if (!seg) continue;
    const firstNewline = seg.indexOf('\n');
    const pathLine = firstNewline >= 0 ? seg.slice(0, firstNewline).trim() : seg.trim();
    let rest = firstNewline >= 0 ? seg.slice(firstNewline + 1).trim() : '';

    const codeMatch = /^\s*CODE:\s*/i.exec(rest);
    let content = codeMatch
      ? rest.slice(codeMatch.index + codeMatch[0].length).trim()
      : rest.trim();
    content = stripAgentNarrationLinesFromFileContent(content);

    const path = pathLine
      .replace(/^["']|["']$/g, '')
      .replace(/^\/+/, '')
      .replace(/\\/g, '/');
    if (path) files[path] = content;
  }

  if (Object.keys(files).length === 0 && trimmed) {
    // Do not assign raw response to a file — would cause syntax errors. Return empty.
    return {};
  }

  return files;
}
