import type { Preferences } from '@ottlib/shared/catalog';

type Defaults={preferences?:Preferences};

// null means the first read is pending. Older servers and failed reads use browser defaults.
export function playbackDefaults(initial:Defaults|null,query:{active:boolean;isPending:boolean;data?:Preferences}):Defaults|null {
  if(initial)return initial;
  if(query.active && query.isPending)return null;
  return {preferences:query.active?query.data:undefined};
}
