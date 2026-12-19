import { describe, expect, it } from 'vitest';
import { SubtitleFormatError, subripToWebVtt } from './subripWebVtt.js';

describe('subripToWebVtt', () => {
  it('keeps multiline dialogue and fractional cue times from a UTF-16 sidecar', () => {
    const text = '\uFEFF2\r0:01:15,105 --> 0:01:19,789\r次の台詞\r   \r1\r0:00:01,050 --> 0:00:35,200\rनमस्ते\r<b>Next --> here</b>\r';
    const converted = subripToWebVtt(Buffer.from(text, 'utf16le'));
    expect(converted).toBe('WEBVTT\n\n00:00:01.050 --> 00:00:35.200\nनमस्ते\n<b>Next --&gt; here</b>\n\n00:01:15.105 --> 00:01:19.789\n次の台詞\n');
  });

  it.each(['No cue', '1\n00:00:05,000 --> 00:00:04,000\nCaption', '1\n00:00:01,000 --> 00:00:02,000'])('rejects invalid SubRip text', (text) => {
    expect(() => subripToWebVtt(Buffer.from(text))).toThrow(SubtitleFormatError);
  });
});
