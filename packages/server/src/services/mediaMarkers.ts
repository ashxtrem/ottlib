import type { Credits } from '@ottlib/shared';
import { markerInputSchema,type MarkerInput,type Marker } from '@ottlib/shared/household';
import type { MovieRepository } from '../repositories/movieRepository.js';
import { ProfileError } from './profileError.js';

export class MediaMarkers {
  constructor(private readonly movies:MovieRepository) {}

  canSkipToEnd(id:number,legacy:Credits|null) {
    if (!legacy || legacy.source==='series') return false;
    const file=this.movies.markerData(id);
    if (!file?.duration || file.ranges || !file.chapters) return false;
    const credits=this.ranges(id).markers.find(m=>m.kind==='credits');
    return credits?.startMs===legacy.startMs && credits.endMs===file.duration;
  }

  ranges(id:number,input?:MarkerInput):{markers:Marker[]} {
    const file=this.movies.markerData(id);
    if (!file?.duration) {
      if (input) throw new ProfileError(409,'Probe this file before adding markers.');
      return {markers:[]};
    }
    const duration=file.duration;
    const stored=file.ranges ?? file.chapters;
    const source=input || file.ranges ? 'owner' : 'chapter';
    const saved=input ?? (stored ? markerInputSchema.parse(JSON.parse(stored)) : null);
    if (saved) {
      const ordered=saved.markers.slice().sort((a,b)=>a.startMs-b.startMs);
      if (ordered.some((r,i)=>r.startMs>=r.endMs || r.endMs>duration ||
          (r.kind!=='credits' && r.endMs===duration) || (i>0 && ordered[i-1].endMs>r.startMs))) {
        if (input) throw new ProfileError(409,'Use separate ranges inside this file.');
        return {markers:[]};
      }
      // An empty correction explicitly suppresses the chapter suggestion.
      if (input) this.movies.saveMarkers(id,JSON.stringify(input));
      return {markers:ordered.map(r=>({...r,source,confidence:1}))};
    }
    return {markers:[]};
  }
}
