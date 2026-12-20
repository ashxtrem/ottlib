import { describe, expect, it } from 'vitest';
import { changeSearch, searchRequest } from './searchParams';

describe('search groups',()=>{
  const actor=new URLSearchParams('group=actor&cursor=a&q=Sam&genre=Action&audioLanguage=hin&quality=4K');
  it('restores independent pages after reload and only sends the selected cursor',()=>{
    const episodes=changeSearch(actor,'group','episode');
    expect(episodes.has('cursor')).toBe(false);
    const second=changeSearch(episodes,'cursor','b');
    const restored=changeSearch(new URLSearchParams(second.toString()),'group','actor');
    expect(restored.get('cursor')).toBe('a');
    expect(searchRequest(restored)).not.toContain('page.');
    expect(changeSearch(restored,'group','episode').get('cursor')).toBe('b');
    expect(changeSearch(restored,'quality','HD').toString()).not.toMatch(/cursor|page\./);
  });
  it('scopes suggestions to the current filters without paging',()=>{
    expect(Object.fromEntries(new URLSearchParams(searchRequest(actor,true)))).toEqual({
      group:'actor',q:'Sam',genre:'Action',audioLanguage:'hin',quality:'4K'
    });
  });
});
