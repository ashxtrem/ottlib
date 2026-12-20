import type { MarkerInput } from '@ottlib/shared/household';
import { creditsConfig } from '../../config/credits.js';
import type { ChapterSpan } from './chapterReader.js';

/** Only unambiguous, explicitly labeled ranges. Never extend a chapter into a post-credit scene. */
export function chapterRanges(spans:ChapterSpan[],duration:number):MarkerInput {
  const markers:MarkerInput['markers']=[];
  for (const kind of ['intro','recap','credits'] as const) {
    const candidates=spans.filter(s=>creditsConfig.markerPatterns[kind].test(s.title.trim()));
    if (candidates.length!==1) continue;
    const span=candidates[0];
    const {startMs,endMs}=span;
    if (startMs<0 || endMs>duration || endMs<=startMs) continue;
    if (spans.some(s=>s!==span && s.startMs<endMs && s.endMs>startMs)) continue;
    if (kind==='credits' ? startMs<duration*0.75 : endMs>duration*0.35 || endMs-startMs>240000) continue;
    markers.push({kind,startMs,endMs});
  }
  return {markers:markers.sort((a,b)=>a.startMs-b.startMs)};
}
