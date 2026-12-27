import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskEvent } from '@ottlib/shared/ask';
import { ApiError } from '../hooks/apiClient';
import { askEvents, AskProtocolError, followRun, startAsk } from './stream';
import { discovery, envelope, finished, id, owned, request, run } from './askFixtures';

vi.mock('../hooks/useDeviceId', () => ({ getDeviceId: () => 'web-1' }));
const fetchMock = vi.fn<typeof fetch>();
const headers = { 'Content-Type': 'application/x-ndjson; charset=utf-8' };
const encode = (text: string) => new TextEncoder().encode(text);
const line = (event: unknown) => JSON.stringify(event) + '\n';
const ndjson = (...events: unknown[]) => new Response(events.map(line).join(''), { headers });
const first = { ...envelope(1), ...owned() };
const second = { ...envelope(2), ...discovery() };

function channel() {
  let output!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({ start(controller) { output = controller; }, cancel });
  return { data: new Response(stream, { headers }), write: (text: string) => output.enqueue(encode(text)), output, cancel };
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Ask stream framing', () => {
  it('renders an entire UTF-8 card before EOF when every byte is split, including inside emoji, then handles CRLF heartbeats', async () => {
    const socket = channel();
    const events = askEvents(socket.data, new AbortController().signal);
    for (const byte of encode('\n \r\n' + line(second))) socket.output.enqueue(Uint8Array.of(byte));
    expect(await events.next()).toMatchObject({ value: second, done: false });
    socket.write('\r\n' + line(finished(3)) + '{"v":');
    socket.output.close();
    expect(await events.next()).toMatchObject({ value: finished(3) });
    expect((await events.next()).done).toBe(true);
  });

  it('cancels a blocked read immediately when Stop is pressed', async () => {
    const socket = channel();
    const active = new AbortController();
    const reading = askEvents(socket.data, active.signal).next();
    active.abort();
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(socket.cancel).toHaveBeenCalledOnce();
    expect(socket.data.body?.locked).toBe(false);
  });

  it.each([
    ['unexpected media', () => new Response('not a stream')],
    ['unknown event', () => ndjson({ ...envelope(1), kind: 'tool' })],
    ['extra data', () => ndjson({ ...first, rawPrompt: 'must not reach the UI' })],
    ['malformed JSON', () => new Response('{"v"\n', { headers })],
    ['malformed UTF-8', () => new Response(Uint8Array.of(0x80, 10), { headers })],
    ['oversized line without newline', () => new Response('x'.repeat(128 * 1024 + 1), { headers })],
  ] as const)('rejects %s without exposing raw data', async (_name, response) => {
    await expect(askEvents(response(), new AbortController().signal).next()).rejects.toBeInstanceOf(AskProtocolError);
  });
});

describe('Ask transport', () => {
  it('replays a gap and a truncated final record with a sequence cursor, skipping duplicates and never posting a new request', async () => {
    fetchMock.mockResolvedValueOnce(ndjson(first, first, finished(3)))
      .mockResolvedValueOnce(new Response(line(first) + line(second) + '{"v":', { headers }))
      .mockResolvedValueOnce(ndjson(second, finished(3)));
    const seen: AskEvent[] = [];
    const reconnect = vi.fn();
    const result = followRun(run.runId, 'viewer-a', new AbortController().signal, event => seen.push(event), reconnect);
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([first]);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([first, second]);
    await vi.advanceTimersByTimeAsync(2000);
    await result;
    expect(seen).toEqual([first, second, finished(3)]);
    expect(reconnect).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([0, 1, 2].map(after =>
      '/api/ask/runs/' + run.runId + '/events?after=' + after));
    for (const [, options] of fetchMock.mock.calls) {
      const sent = new Headers(options?.headers);
      expect(sent.get('x-profile-session')).toBe('viewer-a');
      expect(sent.get('x-device-id')).toBe('web-1');
      expect(sent.get('Accept')).toBe('application/x-ndjson');
      expect(options?.cache).toBe('no-store');
    }
  });

  it('times out a silent reader, with every heartbeat extending the read timeout', async () => {
    const socket = channel();
    fetchMock.mockResolvedValueOnce(socket.data).mockResolvedValueOnce(ndjson(finished(1)));
    const result = followRun(run.runId, null, new AbortController().signal, vi.fn(), vi.fn());
    await vi.advanceTimersByTimeAsync(20_000);
    socket.write('\n');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(socket.cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(11_000);
    await result;
    expect(socket.cancel).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('bounds retries to one, two and four seconds after unexpected EOF', async () => {
    fetchMock.mockImplementation(async () => ndjson());
    const result = expect(followRun(run.runId, null, new AbortController().signal, vi.fn(), vi.fn())).rejects.toThrow('interrupted');
    await vi.advanceTimersByTimeAsync(6999);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('does not retry a lost acknowledgement after the viewer has pressed Stop', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    const active = new AbortController();
    const result = expect(startAsk(request, 'profile', active.signal)).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(100);
    active.abort();
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects a different run and refuses to replay revoked access', async () => {
    const emit = vi.fn();
    const reconnect = vi.fn();
    fetchMock.mockResolvedValueOnce(ndjson({ ...first, runId: id(200) }))
      .mockResolvedValueOnce(Response.json({ error: 'DENIED' }, { status: 403 }));
    const read = () => followRun(run.runId, null, new AbortController().signal, emit, reconnect);
    await expect(read()).rejects.toBeInstanceOf(AskProtocolError);
    await expect(read()).rejects.toBeInstanceOf(ApiError);
    expect(emit).not.toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('recovers a lost acknowledgement with the identical payload but never retries busy automatically', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(Response.json(run, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ error: 'BUSY' }, { status: 429 }));
    const start = () => startAsk(request, 'profile', new AbortController().signal);
    const recovered = start();
    await vi.advanceTimersByTimeAsync(500);
    await expect(recovered).resolves.toEqual(run);
    await expect(start()).rejects.toMatchObject({ code: 'BUSY' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [path, options] of fetchMock.mock.calls) {
      expect(path).toBe('/api/ask/runs');
      expect(options?.method).toBe('POST');
      expect(JSON.parse(String(options?.body))).toEqual(request);
    }
  });
});
