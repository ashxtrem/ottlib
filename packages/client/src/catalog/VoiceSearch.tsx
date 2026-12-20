import { useEffect,useRef,useState } from 'react';
import { button } from './Cards';

interface SpeechInput {
  start():void;
  abort():void;
  onresult:(event:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void;
  onerror:()=>void;
  onend:()=>void;
}

export function VoiceSearch({onText}:{onText:(text:string)=>void}) {
  const platform=globalThis as typeof globalThis & {
    SpeechRecognition?:new()=>SpeechInput; webkitSpeechRecognition?:new()=>SpeechInput
  };
  const Engine=platform.SpeechRecognition ?? platform.webkitSpeechRecognition;
  const active=useRef<SpeechInput|null>(null);
  const [status,set]=useState('');
  useEffect(()=>()=>{const input=active.current;active.current=null;input?.abort();},[]);
  if(!Engine)return null;
  const start=()=>{
    if(active.current){active.current.abort();return;}
    try {
      const input=new Engine();
      active.current=input;
      input.onresult=event=>{
        if(active.current===input)onText(event.results[0][0].transcript.trim().slice(0,128));
      };
      input.onerror=()=>{if(active.current===input)set('Voice input unavailable. Type your search instead.');};
      input.onend=()=>{
        if(active.current!==input)return;
        active.current=null;
        set(s=>s==='Listening…'?'':s);
      };
      input.start();
      set('Listening…');
    } catch {active.current=null;set('Use text search on this device.');}
  };
  return <div className="text-sm text-muted"><button className={button} onClick={start}>{active.current?'Cancel':'Voice search'}</button>
    <span role="status"> {status || 'Your browser may send speech to its recognition service.'}</span></div>;
}
