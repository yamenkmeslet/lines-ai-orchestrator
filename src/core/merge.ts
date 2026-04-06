/**
 * Merge batch output into project state.
 * Three modes: replace-all (agent create), patch (edit), repair (targeted fix).
 */

import type { ProjectFiles } from '../types';

export type MergeMode = 'replace-all' | 'patch' | 'repair';

/**
 * Merge incoming files into existing files.
 * Returns the merged result and a list of changed paths.
 */
export function mergeFiles(
  existing: ProjectFiles,
  incoming: ProjectFiles,
  mode: MergeMode
): { files: ProjectFiles; changedPaths: string[] } {
  const changedPaths: string[] = [];

  if (mode === 'replace-all') {
    // Full replace: incoming is the new project state
    for (const path of Object.keys(incoming)) {
      changedPaths.push(path);
    }
    console.log(`[merge] replace-all: ${changedPaths.length} files`);
    return { files: incoming, changedPaths };
  }

  if (mode === 'patch' || mode === 'repair') {
    // Patch: overlay incoming on top of existing
    const result: ProjectFiles = { ...existing };
    for (const [path, content] of Object.entries(incoming)) {
      if (result[path] !== content) {
        result[path] = content;
        changedPaths.push(path);
      }
    }
    console.log(`[merge] ${mode}: ${changedPaths.length} files changed`);
    return { files: result, changedPaths };
  }

  // Unreachable but TypeScript needs it
  return { files: existing, changedPaths };
}

/**
 * Convert ProjectFiles (Record) to the array format used in ProjectStatePayload.
 */
export function filesToArray(files: ProjectFiles): Array<{ path: string; content: string }> {
  return Object.entries(files).map(([path, content]) => ({ path, content }));
}

/**
 * Convert ProjectStatePayload files array back to Record format.
 */
export function arrayToFiles(arr: Array<{ path: string; content: string }>): ProjectFiles {
  const files: ProjectFiles = {};
  for (const { path, content } of arr) {
    files[path] = content;
  }
  return files;
}
