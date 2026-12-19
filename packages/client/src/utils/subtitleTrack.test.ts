import { describe, expect, it, vi } from 'vitest';
import { enableSubtitleTrack } from './subtitleTrack';

function fakeTrack(cueCount: number, onEnable?: (element: EventTarget) => void) {
  const element = new EventTarget();
  return Object.assign(element, {
    readyState: 0, LOADED: 2, ERROR: 3,
    track: {
      cues: { length: cueCount },
      set mode(_mode: string) { onEnable?.(element); },
    }
  }) as unknown as HTMLTrackElement;
}

describe('enableSubtitleTrack', () => {
  it('observes a non-bubbling track error even if loading fails as soon as the track is enabled', () => {
    const element = fakeTrack(0, (track) => track.dispatchEvent(new Event('error')));
    const onError = vi.fn();
    const detach = enableSubtitleTrack(element, 'hidden', onError);
    expect(onError).toHaveBeenCalledTimes(1);
    detach();
    element.dispatchEvent(new Event('error'));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('reports a successful load with no parsed cues and accepts the next track with cues', () => {
    const onError = vi.fn();
    const empty = fakeTrack(0);
    const detach = enableSubtitleTrack(empty, 'hidden', onError);
    empty.dispatchEvent(new Event('load'));
    expect(onError).toHaveBeenCalledTimes(1);
    detach();

    const valid = fakeTrack(1);
    const detachValid = enableSubtitleTrack(valid, 'showing', onError);
    valid.dispatchEvent(new Event('load'));
    expect(onError).toHaveBeenCalledTimes(1);
    detachValid();
  });
});
