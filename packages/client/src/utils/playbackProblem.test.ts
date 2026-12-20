import { describe, expect, it } from 'vitest';
import type { PlaybackSource } from '@ottlib/shared';
import { ApiError } from '../hooks/apiClient';
import { canConvert, recoveryPosition, playbackProblem } from './playbackProblem';

const source = (reasons?: string[]): PlaybackSource => ({ kind: 'direct', streamUrl: '/api/stream/1', mimeType: 'video/x-matroska', durationMs: 1000, resumePositionMs: null, subtitles: [], reasons, credits: null, autoSkipCredits: false, framePreviewUrl: '/api/movies/1/frame?' });

describe('playbackProblem', () => {
  it('keeps explicit start over on pre-metadata failure and retains an active position',()=>{
    const loading={readyState:0,currentTime:0} as HTMLVideoElement;
    expect(recoveryPosition(loading,null,0)).toBe(0);
    expect(recoveryPosition(loading,null,45000)).toBe(45000);
    expect(recoveryPosition(null,25000,0)).toBe(25000);
    expect(recoveryPosition({readyState:2,currentTime:5} as HTMLVideoElement,25000,0)).toBe(5000);
  });
  it('offers conversion once and only for a compatible alternative',()=>{
    expect(canConvert(source(),false,true)).toBe(true);
    expect(canConvert(source(),true,true)).toBe(false);
    expect(canConvert(source(),false,false)).toBe(false);
    expect(canConvert(source(['ffmpeg-missing']),false,true)).toBe(false);
    expect(canConvert({...source(),mode:'transcode'},false,true)).toBe(false);
    expect(playbackProblem(new TypeError('fetch failed'),null,null)).toMatch(/network/);
  });
  it('explains a missing ffmpeg', () => {
    expect(playbackProblem(null, source(['ffmpeg-missing', 'video-codec']), null)).toBe('This file needs ffmpeg on the server to play in the browser.');
  });
  it('explains a busy server and other request failures', () => {
    expect(playbackProblem(new ApiError('busy', 503, 'TRANSCODE_BUSY'), null, null)).toMatch(/already converting/);
    expect(playbackProblem(new ApiError('Movie not found', 404), null, null)).toBe('This title is no longer in your library.');
    expect(playbackProblem(new ApiError('Boom', 500), null, null)).toBe('Boom');
  });
  it('reports media errors and stays quiet when all is well', () => {
    expect(playbackProblem(null, source(), 'media')).toBe("This browser couldn't play the video.");
    expect(playbackProblem(null, source(['container']), null)).toBeNull();
  });
});
