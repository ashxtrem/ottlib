import { it, expect } from 'vitest';
import { rehearse } from './catalogRehearsal.js';

it('restores 24, checkpoints after 128 files and reconciles all profile projections twice',async()=>{
  const report=await rehearse();
  expect(report.source.version).toBe(24);
  expect(report.baseline.counts.playback_generations).toBe(1);
  expect(report.checkpoint).toEqual({remaining:132,next:129});
  expect(report.replay).toEqual({remaining:133,next:1});
  expect(report.drained).toEqual({remaining:0,next:null});
  expect(report.migrated).toMatchObject({extras:1,missing:2,counts:{shelf_movies:2,downloaded_subtitles:1,playback_history:1}});
  expect(report.shadow).toHaveLength(2);
  for (const viewer of report.shadow) {
    expect(viewer).toMatchObject({files:260,groups:131,mapped:259,missing:expect.arrayContaining([259,260]),unresolved:[260]});
  }
  expect(report.rerunStable).toBe(true);
});
