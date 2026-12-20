import type { Home, Preferences } from '@ottlib/shared/catalog';
import { personal, useCatalog, useEdit, usePreferences } from './useCatalog';
import { Status, button, field } from './Cards';

export function HomeSettings() {
  const home=useCatalog<Home>('/api/home');
  const preferences=usePreferences();
  const prefs=preferences.data;
  const rows=home.data?.rows ?? [];
  const edit=useEdit();
  if(!prefs || !home.data || home.offline || preferences.offline)
    return <><Status query={home}/><Status query={preferences}/></>;
  const save=(body:Partial<Preferences>)=>edit.mutate({path:personal+'/preferences',method:'PATCH',body});
  const ids=rows.map(row=>row.id);
  return <section className="mx-auto max-w-3xl">
    <h1 className="text-2xl font-semibold">Customize Home</h1>
    <fieldset disabled={edit.isPending} className="mt-3 space-y-3">
      {(['personalization','autoplaySeries','autoplayShelf'] as const).map((key,i)=>
        <label className="block" key={key}><input type="checkbox" checked={prefs[key]} onChange={e=>save({[key]:e.target.checked})}/>
          {' '+['Personal recommendations','Autoplay series','Autoplay ordered shelves'][i]}</label>)}
      {(['audioLanguage','subtitleLanguage'] as const).map((key,i)=>
        <label className="block" key={key}>{i?'Subtitles':'Audio'} <input className={field+" max-w-full"} placeholder="Language code" maxLength={100}
          defaultValue={prefs[key] ?? ''} onBlur={e=>{if(e.target.value.trim()!==(prefs[key] ?? ''))save({[key]:e.target.value.trim() || null});}}/></label>)}
      <h2 className="pt-4 text-lg font-semibold">Home rows</h2>
      {rows.slice(0,50).map(({id,title},i)=><div role="group" aria-label={title} className="flex flex-wrap items-center gap-2 border-t border-border pt-3" key={id}>
        <span className="mr-auto break-words">{i+1}. {title}</span>
        {[-1,1].map(delta=><button key={delta} className={button} disabled={!ids[i+delta] || i+delta>=50} onClick={()=>{
          const order=ids.slice(0,50); order.splice(i,1);order.splice(i+delta,0,id);save({rowOrder:order});
        }}>{delta<0?'Move up':'Move down'}</button>)}
        <button className={button} disabled={prefs.hiddenRows.length>=50} onClick={()=>save({hiddenRows:[...prefs.hiddenRows,id]})}>Hide</button>
      </div>)}
      <button className={button} onClick={()=>save({rowOrder:[],hiddenRows:[]})}>Reset row order and visibility</button>
    </fieldset>
  </section>;
}
