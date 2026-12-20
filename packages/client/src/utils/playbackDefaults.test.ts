import { expect,it } from 'vitest';
import type { Preferences } from '@ottlib/shared/catalog';
import { playbackDefaults } from './playbackDefaults';

it('only delays the start of a run, preserving its defaults during a delayed reconnect',()=>{
  const loading={active:true,isPending:true};
  const loaded={active:true,isPending:false,data:{audioLanguage:'hin'} as Preferences};
  expect(playbackDefaults(null,loading)).toBeNull();
  const playing=playbackDefaults(null,loaded);
  expect(playing?.preferences).toBe(loaded.data);
  expect(playbackDefaults(playing,loading)).toBe(playing);
  expect(playbackDefaults(playing,{active:true,isPending:false})).toBe(playing);
  expect(playbackDefaults(null,loading)).toBeNull();
});

it('can start with browser defaults if the server lacks preferences or the read fails',()=>{
  expect(playbackDefaults(null,{active:false,isPending:true})).not.toBeNull();
  expect(playbackDefaults(null,{active:true,isPending:false})).not.toBeNull();
});

it('ignores inactive catalogue preferences but waits for protected revalidation when active', () => {
  const pending = { active: false, isPending: true, data: { audioLanguage: 'hin' } as Preferences };
  expect(playbackDefaults(null, pending)).toEqual({ preferences: undefined });
  expect(playbackDefaults(null, { ...pending, active: true })).toBeNull();
});
