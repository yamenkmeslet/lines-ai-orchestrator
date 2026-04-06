import { createClient } from '@supabase/supabase-js';
import { config } from '../config';

// The ai_project_checkpoints table is not in the generated Supabase types.
// We access it via a typed-as-any helper to avoid TS errors.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any };

let _client: ReturnType<typeof createClient> | null = null;

function getClient(): AnyClient | null {
  if (!config.supabaseUrl || !config.supabaseServiceKey) return null;
  if (!_client) {
    _client = createClient(config.supabaseUrl, config.supabaseServiceKey, {
      auth: { persistSession: false },
    });
  }
  return _client as unknown as AnyClient;
}

/**
 * Write a checkpoint to the ai_project_checkpoints Supabase table.
 * Returns the new version number, or null if Supabase is not configured.
 */
export async function writeCheckpoint(
  projectId: string,
  output: string,
  category: string,
  label?: string
): Promise<{ version: number; created_at: string } | null> {
  const client = getClient();
  if (!client) {
    console.warn('[checkpoint] Supabase not configured — checkpoint skipped');
    return null;
  }

  try {
    // Get current max version for this project
    const { data: existing } = await client
      .from('ai_project_checkpoints')
      .select('version')
      .eq('project_id', projectId)
      .order('version', { ascending: false })
      .limit(1);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nextVersion = existing && existing.length > 0 ? ((existing as any[])[0].version as number) + 1 : 1;
    const checkpointLabel = label ?? `v${nextVersion}`;

    const { data, error } = await client
      .from('ai_project_checkpoints')
      .insert({
        project_id: projectId,
        version: nextVersion,
        label: checkpointLabel,
        output,
        category,
      })
      .select('version, created_at')
      .single();

    if (error) {
      console.error('[checkpoint] Supabase write error:', error.message);
      return null;
    }

    console.log(`[checkpoint] Written version ${nextVersion} for project ${projectId}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = data as any;
    return { version: row.version as number, created_at: row.created_at as string };
  } catch (err) {
    console.error('[checkpoint] Unexpected error:', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Serialize project files into the FILE:/CODE: checkpoint format.
 */
export function serializeProjectToCheckpoint(files: Record<string, string>): string {
  return Object.entries(files)
    .map(([path, content]) => `FILE: ${path}\nCODE:\n${content}`)
    .join('\n\n');
}
