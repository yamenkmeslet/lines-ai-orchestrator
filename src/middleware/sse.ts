import type { Response } from 'express';
import type { OrchestratorMeta, OrchestratorSseEvent, SseStream } from '../types';

/**
 * Initialize an SSE stream on the response.
 * Sets required headers and returns an SseStream handle.
 */
export function initSse(res: Response): SseStream {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx buffering
  res.flushHeaders();

  let closed = false;
  res.on('close', () => {
    closed = true;
  });

  const stream: SseStream = {
    res,
    get closed() {
      return closed;
    },
    write(event: OrchestratorSseEvent) {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
        if ('flush' in res && typeof (res as unknown as { flush: () => void }).flush === 'function') {
          (res as unknown as { flush: () => void }).flush();
        }
      } catch {
        closed = true;
      }
    },
    ping() {
      if (closed) return;
      try {
        res.write(': ping\n\n');
      } catch {
        closed = true;
      }
    },
    end(meta: OrchestratorMeta) {
      if (closed) return;
      try {
        res.write(`data: ${JSON.stringify({ done: true, meta })}\n\n`);
        res.end();
      } catch {
        closed = true;
      }
      closed = true;
    },
  };

  return stream;
}

/**
 * Start a keepalive ping interval. Returns a cleanup function.
 */
export function startPingInterval(stream: SseStream, intervalMs = 15_000): () => void {
  const id = setInterval(() => {
    if (stream.closed) {
      clearInterval(id);
      return;
    }
    stream.ping();
  }, intervalMs);
  return () => clearInterval(id);
}
