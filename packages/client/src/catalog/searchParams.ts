export const groups = { all:'All results', title:'Titles', episode:'Episodes', actor:'Cast', director:'Directors', collection:'Collections' };

// Keep the inactive cursors in the address bar for Back and reload, never in a server query.
export function searchRequest(params:URLSearchParams, suggest=false) {
  const next=new URLSearchParams(params);
  for(const group of Object.keys(groups)) next.delete('page.'+group);
  if(suggest) {
    next.delete('cursor');
    next.delete('seek');
  }
  return next.toString();
}

export function changeSearch(params:URLSearchParams,key:string,value:string) {
  const next=new URLSearchParams(params);
  if(key==='group') {
    const cursor=next.get('cursor');
    if(cursor) next.set('page.'+(params.get('group') || 'all'),cursor);
    const saved='page.'+(value || 'all');
    const restored=next.get(saved);
    next.delete(saved);
    if(restored) next.set('cursor',restored);
    else next.delete('cursor');
  } else if(key!=='cursor') {
    for(const group of Object.keys(groups)) next.delete('page.'+group);
    next.delete('cursor');
  }
  if(key==='sort'|| key==='q') next.delete('seek');
  if(key==='q' && !value) next.delete('group');
  if(value) next.set(key,value);
  else next.delete(key);
  return next;
}
