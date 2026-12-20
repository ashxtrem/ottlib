import { useState } from 'react';
import { invitationSchema,remoteCommandRequestSchema,type RemoteDevice,type RemoteCommand } from '@ottlib/shared/household';
import { generateId } from '../utils/id';
import { useCurrentProfile } from '../hooks/useProfile';
import { button,field,primary } from '../catalog/Cards';
import { useChange,usePrivate } from './useHousehold';

export function readInvitation(text:string) {
  const invite=invitationSchema.parse(JSON.parse(text));
  if(invite.expiresAtMs<=Date.now())throw Error('Expired');
  return invite;
}

type Detector=new(options:{formats:string[]})=>{detect:(image:ImageBitmap)=>Promise<{rawValue:string}[]>};
function Pair() {
  const [tvName,tv]=useState('');
  const [deviceName,device]=useState('Browser');
  const [code,enter]=useState('');
  const [error,message]=useState('');
  const pair=useChange<RemoteDevice>();
  const Detector=(window as Window & {BarcodeDetector?:Detector}).BarcodeDetector;
  const scan=async(file:File)=>{
    message('');
    try {
      if(!Detector)throw Error();
      const image=await createImageBitmap(file);
      try {
        const [qr]=await new Detector({formats:['qr_code']}).detect(image);
        const invite=readInvitation(qr.rawValue);
        tv(invite.tvName);enter(invite.code);
      } finally {image.close();}
    } catch {message('Cannot read a current invitation. Enter the TV name and code manually.');}
  };
  return <form className="grid max-w-lg gap-3" onSubmit={e=>{
    e.preventDefault();
    if(confirm('Control '+tvName+' from '+deviceName+'?'))
      pair.mutate({path:'/api/pairings/confirm',method:'POST',body:{tvName,deviceName,code}},{onSuccess:()=>enter('')});
  }}>
    {Detector && <label>Scan TV invitation <input type="file" accept="image/*" capture="environment" onChange={e=>{
      const file=e.target.files?.[0];if(file)void scan(file);e.target.value='';
    }}/></label>}
    {error && <p role="alert">{error}</p>}
    <label>TV name <input required maxLength={60} value={tvName} className={field} onChange={e=>tv(e.target.value)}/></label>
    <label>Invitation code <input autoComplete="off" required minLength={32} maxLength={32} className={field} value={code} onChange={e=>enter(e.target.value.trim())}/></label>
    <label>This device <input required maxLength={60} className={field} value={deviceName} onChange={e=>device(e.target.value)}/></label>
    <button className={primary} disabled={pair.isPending}>Confirm TV</button>
    {pair.error && <p role="alert">{pair.error.message} Request a fresh invitation on the TV.</p>}
  </form>;
}

function Controls({device}:{device:RemoteDevice}) {
  const [text,type]=useState('');
  const [seconds,seek]=useState('');
  const [file,select]=useState('');
  const change=useChange();
  const path='/api/remote-sessions/'+device.id;
  const send=(command:RemoteCommand)=>change.mutate({path:path+'/commands',method:'POST',
    body:remoteCommandRequestSchema.parse({...command,commandId:generateId()})});
  return <fieldset disabled={change.isPending} className="space-y-4 rounded-xl border border-border p-4">
    <legend>{device.tvName} · {device.deviceName} · expires {new Date(device.expiresAtMs).toLocaleTimeString()}</legend>
    <div className="flex flex-wrap gap-2">{(['play','pause','stop'] as const).map(action=>
      <button key={action} className={button+' capitalize'} onClick={()=>send({action})}>{action}</button>)}</div>
    <div><input className={field} type="number" min="0" placeholder="Seconds" aria-label="Seek to seconds" value={seconds} onChange={e=>seek(e.target.value)}/>
      <button className={button} disabled={!seconds || Number(seconds)<0 || !Number.isSafeInteger(Number(seconds)*1000)} onClick={()=>send({action:'seek',positionMs:Number(seconds)*1000})}>Seek</button></div>
    <div><input className={field} maxLength={128} aria-label="TV text" value={text} onChange={e=>type(e.target.value)}/>
      <button className={button} disabled={/\p{C}/u.test(text)} onClick={()=>send({action:'text',text})}>Send text</button></div>
    <div><input type="number" min="1" className={field} aria-label="File number from title details" placeholder="File number" value={file} onChange={e=>select(e.target.value)}/>
      <button className={button} disabled={Number(file)<1 || !Number.isSafeInteger(Number(file))} onClick={()=>send({action:'choose',movieId:Number(file)})}>Choose on TV</button></div>
    <button className={button} onClick={()=>change.mutate({path,method:'DELETE'})}>Revoke remote</button>
    {change.error && <p role="alert">{change.error.message}</p>}
    {change.isSuccess && <p role="status">Command sent</p>}
  </fieldset>;
}

export function Remote() {
  const devices=usePrivate<{devices:RemoteDevice[]}>('/api/remote-sessions',true,5000);
  const profile=useCurrentProfile().data;
  return <section className="space-y-5">
    <h1 className="text-2xl font-semibold">TV remote</h1>
    <p>Open pairing on the TV using this server ({location.host}) and profile ({profile?.profile.name}). Only pair on a trusted network.</p>
    {profile?.token?<Pair/>:<p>Select your profile again to pair this browser.</p>}
    <h2 className="text-lg font-semibold">Connected devices</h2>
    {devices.data?.devices.map(device=><Controls key={device.id} device={device}/>)}
    {!devices.data?.devices.length && <p role="status">{devices.error?'Cannot reach devices.':'No connected remotes.'}</p>}
    <p>If the server is asleep, wake the host computer manually, check its network connection and reconnect. This browser cannot wake it directly.</p>
  </section>;
}
