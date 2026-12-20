import { describe, expect, it } from 'vitest';
import { END_TOLERANCE_MS, playbackDuration, isRealVideoEnd, isRealEnd } from './playbackEnd';

const HOUR = 3_600_000;

describe('isRealEnd', () => {
  it('treats an ended mid-file as false', () => {
    expect(isRealEnd(HOUR / 2, HOUR)).toBe(false);
  });

  it('treats an ended within 15 s of the end as real', () => {
    expect(isRealEnd(HOUR - END_TOLERANCE_MS, HOUR)).toBe(true);
    expect(isRealEnd(HOUR, HOUR)).toBe(true);
    expect(isRealEnd(HOUR - END_TOLERANCE_MS - 1, HOUR)).toBe(false);
  });

  it('trusts the event when the guard duration is null, NaN, infinite or not positive', () => {
    expect(isRealEnd(1_000, null)).toBe(true);
    expect(isRealEnd(1_000, Number.NaN)).toBe(true);
    expect(isRealEnd(1_000, Number.POSITIVE_INFINITY)).toBe(true);
    expect(isRealEnd(1_000, 0)).toBe(true);
    expect(isRealEnd(1_000, -5)).toBe(true);
  });

  it('never promotes repeated early HLS failures into a completed play',()=>{
    const guard={durationMs:HOUR};
    expect(playbackDuration(1800,guard,null)).toBe(HOUR);
    expect(playbackDuration(1800,{durationMs:null},null)).toBe(HOUR/2);
    for(const currentTime of [1800,1802,1800,1795,1807]){
      expect(isRealVideoEnd({currentTime} as HTMLVideoElement,guard)).toBe(false);
    }
  });
});
