/**
 * Per-project concurrency lock.
 * Prevents overlapping AGENT runs for the same projectId.
 *
 * Strategy:
 *  - One request runs at a time per project
 *  - Up to 1 additional request can queue (waits until current finishes)
 *  - Any further requests are blocked (honest 429 / error event)
 *  - Queue waiters time out after 10 minutes
 */

const QUEUE_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const MAX_WAITERS = 1;

interface LockState {
  locked: boolean;
  waiters: Array<() => void>;
}

const locks = new Map<string, LockState>();

export interface LockResult {
  acquired: boolean;
  /** True if this request had to wait in queue before acquiring */
  wasQueued: boolean;
  /** True if the queue was full and request was rejected */
  blocked: boolean;
  release: () => void;
}

/**
 * Returns true if the project currently has an active lock (running or queued).
 * Used for early-return before opening SSE stream.
 */
export function isProjectLocked(projectId: string): boolean {
  return locks.get(projectId)?.locked === true;
}

/**
 * Acquire a concurrency lock for the given project.
 * May wait (up to QUEUE_TIMEOUT_MS) if the project is already running.
 * Returns blocked:true if the queue is full.
 */
export async function acquireProjectLock(projectId: string): Promise<LockResult> {
  let state = locks.get(projectId);

  if (!state) {
    state = { locked: false, waiters: [] };
    locks.set(projectId, state);
  }

  if (!state.locked) {
    state.locked = true;
    console.log(`[ai-orchestrator] project lock acquired: ${projectId}`);
    return { acquired: true, wasQueued: false, blocked: false, release: () => _release(projectId) };
  }

  // Already locked — check if we can queue
  if (state.waiters.length >= MAX_WAITERS) {
    console.warn(`[ai-orchestrator] project lock blocked (queue full): ${projectId}`);
    return { acquired: false, wasQueued: false, blocked: true, release: () => {} };
  }

  // Queue this request and wait
  console.log(`[ai-orchestrator] project lock queued: ${projectId} (waiters: ${state.waiters.length + 1})`);
  return new Promise<LockResult>((resolve) => {
    let resolved = false;

    const timeout = setTimeout(() => {
      if (resolved) return;
      resolved = true;
      // Remove from waiters
      const s = locks.get(projectId);
      if (s) s.waiters = s.waiters.filter((w) => w !== waiter);
      console.warn(`[ai-orchestrator] project lock queue timeout: ${projectId}`);
      resolve({ acquired: false, wasQueued: false, blocked: true, release: () => {} });
    }, QUEUE_TIMEOUT_MS);

    const waiter = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      const s = locks.get(projectId);
      if (s) s.locked = true;
      console.log(`[ai-orchestrator] project lock acquired from queue: ${projectId}`);
      resolve({ acquired: true, wasQueued: true, blocked: false, release: () => _release(projectId) });
    };

    state!.waiters.push(waiter);
  });
}

function _release(projectId: string): void {
  const state = locks.get(projectId);
  if (!state) return;

  if (state.waiters.length > 0) {
    // Hand off to next waiter
    const next = state.waiters.shift()!;
    state.locked = false; // will be re-set to true by the waiter
    console.log(`[ai-orchestrator] project lock passing to next waiter: ${projectId}`);
    next();
  } else {
    locks.delete(projectId);
    console.log(`[ai-orchestrator] project lock released: ${projectId}`);
  }
}
