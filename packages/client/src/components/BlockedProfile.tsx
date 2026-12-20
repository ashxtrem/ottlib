import { useState } from 'react';
import { useProfiles, useDeselectProfile } from '../hooks/useProfile';
import { getLastProfileId, getProfileToken } from '../hooks/profileSession';
import { useProfileActions } from '../hooks/useProfileActions';
import { useIsLocalClient } from '../hooks/useIsLocalClient';
import { pinErrorMessage } from '../utils/pinInput';
import { ProfilePinDialog } from './ProfilePinDialog';

const button='rounded-lg border border-border-strong px-4 py-2 hover:bg-surface-raised disabled:opacity-60';

/** /me can be forbidden after a local reset. The server verifies the session and loopback on PUT. */
export function BlockedProfile({selectedId}:{selectedId?:number}) {
  const local=useIsLocalClient();
  const profiles=useProfiles();
  const deselect=useDeselectProfile();
  const {setPin}=useProfileActions();
  const [open,toggle]=useState(false);
  const id=selectedId ?? getLastProfileId();
  const profile=profiles.data?.find(p=>p.id===id && !p.hasPin);
  const setup=local && getProfileToken() && profile;
  return <main className="mx-auto max-w-lg space-y-4 p-6">
    <h1 className="text-xl font-semibold">Profile access blocked</h1>
    {setup?<p>Set a PIN for {setup.name} to continue while household restrictions are active.</p>:
      <p>For a profile without a PIN, open OttLib at localhost on the server computer and select that profile to set a PIN.</p>}
    <div className="flex flex-wrap gap-3">
      {setup && <button className={button} onClick={()=>{setPin.reset();toggle(true);}}>Set PIN for {setup.name}</button>}
      <button className={button} disabled={deselect.isPending || setPin.isPending} onClick={()=>deselect.mutate()}>Switch profile</button>
      <button className={button} onClick={()=>window.location.reload()}>Retry</button>
    </div>
    {setup && <ProfilePinDialog profile={open?setup:null} needsCurrentPin={false} pending={setPin.isPending}
      error={setPin.error?pinErrorMessage(setPin.error):null} onClose={()=>toggle(false)}
      onSubmit={input=>{
        if(input.pin)setPin.mutate({id:setup.id,input},{onSuccess:()=>window.location.replace('/')});
      }}/>}
  </main>;
}
