import { describe, expect, it, vi } from 'vitest';
import { speechAttempt } from './useVoiceCapture';

function device() {
  const input: Parameters<typeof speechAttempt>[0] = {
    start: vi.fn(), abort: vi.fn(), onerror: vi.fn(), onresult: vi.fn(), onend: vi.fn(),
  };
  const text = vi.fn();
  const failed = vi.fn();
  const recording = speechAttempt(input, text, failed);
  return { input, text, failed, recording };
}

describe('browser dictation', () => {
  it('never starts before a deliberate press and delivers a long transcript once for editing', () => {
    const { input, recording, text, failed } = device();
    expect(input.start).not.toHaveBeenCalled();
    recording.start();
    expect(input.start).toHaveBeenCalledOnce();
    const sentence = 'a'.repeat(1001);
    input.onresult({ results: [[{ transcript: '  A mystery' }], [{ transcript: sentence }]] });
    input.onend();
    input.onresult({ results: [[{ transcript: 'late result' }]] });
    expect(text).toHaveBeenCalledExactlyOnceWith('A mystery ' + sentence);
    expect(failed).not.toHaveBeenCalled();
  });

  it('keeps a cancelled utterance from editing a later draft even when the recognizer aborts synchronously', () => {
    const { input, recording, text, failed } = device();
    input.abort = vi.fn(() => { input.onerror({ error: 'aborted' }); input.onend(); });
    recording.start();
    recording.cancel();
    recording.cancel();
    input.onresult({ results: [[{ transcript: 'stale' }]] });
    expect(input.abort).toHaveBeenCalledOnce();
    expect(text).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
  });

  it('keeps the typed draft intact after microphone denial, empty speech or device failure', () => {
    for (const cause of ['denied', 'empty', 'device']) {
      const { input, recording, text, failed } = device();
      if (cause === 'device') input.start = () => { throw new Error('internal device error'); };
      recording.start();
      if (cause === 'denied') input.onerror({ error: 'not-allowed' });
      if (cause === 'empty') input.onresult({ results: [] });
      input.onend();
      expect(text).not.toHaveBeenCalled();
      expect(failed).toHaveBeenCalledOnce();
      expect(String(failed.mock.calls[0][0])).toMatch(/type|Try speaking/i);
    }
  });
});
