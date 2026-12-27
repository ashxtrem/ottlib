import { askEventSchema, askRunSchema, type AskEvent, type AskStart } from '@ottlib/shared/ask';
import { api, apiResponse, ApiError } from '../hooks/apiClient';

const maxLineBytes = 128 * 1024;
const waits = [1000, 2000, 4000];
const silenceMs = 30_000; // Three missed heartbeats mean a mobile connection may have silently died.

export class AskProtocolError extends Error {
  constructor() { super('The server sent an invalid recommendation. Please try again.'); }
}

function parseEvent(line: string) {
  if (!line.trim()) return; // Heartbeat
  try { return askEventSchema.parse(JSON.parse(line)); }
  catch { throw new AskProtocolError(); }
}

/** Split on bytes so malicious or broken streams cannot grow an unbounded string before the first newline. */
export async function* askEvents(response: Response, signal: AbortSignal, received?: () => void): AsyncGenerator<AskEvent> {
  if (!response.body || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/x-ndjson') {
    await response.body?.cancel();
    throw new AskProtocolError();
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0;
  let line = '';
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      received?.();
      for (let from = 0; from < value.byteLength;) {
        const end = value.indexOf(10, from);
        const fragment = value.subarray(from, end < 0 ? value.byteLength : end);
        bytes += fragment.byteLength;
        if (bytes > maxLineBytes) throw new AskProtocolError();
        try { line += decoder.decode(fragment, { stream: end < 0 }); }
        catch { throw new AskProtocolError(); }
        if (end < 0) break;
        const event = parseEvent(line);
        if (event) yield event;
        from = end + 1;
        bytes = 0;
        line = '';
      }
    }
    // A disconnected partial line has no cursor. The next reader asks for that event again.
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

function backoff(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}

type Listener = (event: AskEvent) => void;

/** Reconnect to the original request only, including when an HTTP 200 ends before "finished". */
export async function followRun(runId: string, token: string | null, signal: AbortSignal, onEvent: Listener, reconnecting: () => void) {
  let cursor = 0;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const attemptController = new AbortController();
    const close = () => attemptController.abort();
    let timeout = setTimeout(close, silenceMs);
    const reset = () => { clearTimeout(timeout); timeout = setTimeout(close, silenceMs); };
    signal.addEventListener('abort', close, { once: true });
    try {
      const response = await apiResponse('/api/ask/runs/' + runId + '/events?after=' + cursor,
        { cache: 'no-store', signal: attemptController.signal, headers: { Accept: 'application/x-ndjson' } }, token);
      for await (const event of askEvents(response, attemptController.signal, reset)) {
        signal.throwIfAborted();
        if (event.runId !== runId) throw new AskProtocolError();
        if (event.seq <= cursor) continue;
        if (event.seq !== cursor + 1) break;
        onEvent(event);
        cursor = event.seq;
        if (event.kind === 'finished') return;
      }
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof AskProtocolError || (error instanceof ApiError && error.status < 500)) throw error;
    } finally {
      signal.removeEventListener('abort', close);
      clearTimeout(timeout);
    }
    if (attempt === waits.length) throw new Error('Connection interrupted.');
    reconnecting();
    await backoff(waits[attempt], signal);
  }
}

export async function startAsk(request: AskStart, token: string | null, stopped: AbortSignal) {
  // Stop needs the run ID to send DELETE, so it cancels a pending retry but still accepts an in-flight acknowledgement.
  const deadline = new AbortController();
  const timeout = setTimeout(() => deadline.abort(), 15_000);
  const start = () => {
    stopped.throwIfAborted();
    return api('/api/ask/runs', { method: 'POST', body: JSON.stringify(request), signal: deadline.signal, cache: 'no-store' }, token);
  };
  try {
    // A lost 202 is safe to recover once using the original idempotency key.
    const body = await start().catch(async error => {
      if (!(error instanceof TypeError)) throw error;
      await backoff(500, stopped);
      return start();
    });
    const run = askRunSchema.safeParse(body);
    if (!run.success) throw new AskProtocolError();
    return run.data;
  } finally { clearTimeout(timeout); }
}

export async function cancelAsk(runId: string, token: string | null) {
  await api<void>('/api/ask/runs/' + runId, { method: 'DELETE', keepalive: true, cache: 'no-store' }, token);
}
