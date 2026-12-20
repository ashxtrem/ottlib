import { expect,it } from 'vitest';
import type { Preferences } from '@ottlib/shared/catalog';
import { playbackDefaults } from './playbackDefaults';

it('only delays the start of a run, preserving its defaults during a delayed reconnect',()=>{
  const loading={isPending:true};
  const loaded={isPending:false,data:{audioLanguage:'hin'} as Preferences};
  expect(playbackDefaults(null,true,loading)).toBeNull();
  const playing=playbackDefaults(null,true,loaded);
  expect(playing?.preferences).toBe(loaded.data);
  expect(playbackDefaults(playing,true,loading)).toBe(playing);
  expect(playbackDefaults(playing,true,{isPending:false})).toBe(playing);
  expect(playbackDefaults(null,true,loading)).toBeNull();
});

it('can start with browser defaults if the server lacks preferences or the read fails',()=>{
  expect(playbackDefaults(null,false,{isPending:true})).not.toBeNull();
  expect(playbackDefaults(null,true,{isPending:false})).not.toBeNull();
});
