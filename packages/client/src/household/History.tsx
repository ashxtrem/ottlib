import { useState } from 'react';
import type { History } from '@ottlib/shared/household';
import { button,field,minutes } from '../catalog/Cards';
import { useChange,usePrivate } from './useHousehold';

const path='/api/profiles/current/history';
export function historyRange(from:string,to:string,offset:number) {
  const params=new URLSearchParams({offset:String(offset)});
  if(from)params.set('fromMs',String(new Date(from+'T00:00').getTime()));
  if(to){
    const end=new Date(to+'T00:00');
    end.setDate(end.getDate()+1);
    params.set('toMs',String(end.getTime()));
  }
  return params;
}

export function HistoryPage() {
  const [from,start]=useState('');
  const [to,end]=useState('');
  const [offset,page]=useState(0);
  const query=usePrivate<History>(path+'?'+historyRange(from,to,offset));
  const clear=useChange();
  const data=query.data;
  return <section className="space-y-5">
    <h1 className="text-2xl font-semibold">Your viewing history</h1>
    <div className="flex flex-wrap items-center gap-4">
      <label>From <input className={field} type="date" min="1970-01-01" max={to} value={from} onChange={e=>{start(e.target.value);page(0);}}/></label>
      <label>Through <input className={field} type="date" min={from || '1970-01-01'} value={to} onChange={e=>{end(e.target.value);page(0);}}/></label>
      <button className={button} disabled={clear.isPending} onClick={()=>{
        if(confirm('Clear all history for this profile across all dates? Watched status and My List will stay.'))
          clear.mutate({path:path+'?confirm=true',method:'DELETE'},{onSuccess:()=>page(0)});
      }}>Clear all history</button>
    </div>
    {clear.error && <p role="alert">{clear.error.message}</p>}
    {data?<><p role="status">{data.total-data.handoffs} plays · {data.completed} completed · {minutes(data.viewedMs)} watched · {data.handoffs} external handoffs</p>
      <ol className="divide-y divide-border">{data.items.map((item,i)=><li key={i} className="flex flex-wrap justify-between gap-2 py-3">
        <span>{item.title} · {new Date(item.startedAt).toLocaleString()}</span>
        <span>{item.method==='android_app'?minutes(item.viewedMs)+(item.completed?' · Completed':''):'External handoff · '+item.method}</span>
      </li>)}</ol>
      {offset>0 && <button className={button} onClick={()=>page(offset-30)}>Previous</button>}
      {offset+30<data.total && <button className={button} onClick={()=>page(offset+30)}>Next</button>}
    </>:<button className={button} onClick={()=>query.refetch()}>{query.isPending?'Loading…':'Retry history'}</button>}
  </section>;
}
