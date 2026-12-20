import { useEffect, useId, useRef, useState } from 'react';
import { useCapabilities } from '../catalog/useCatalog';
import { Link } from 'react-router-dom';
import { useMaintenanceStatus } from '../hooks/useMaintenanceStatus';
import { useStartScan, useScanStatus } from '../hooks/useScanStatus';
import { useToast } from '../hooks/useToast';
import { useCurrentProfile, useDeselectProfile, useProfiles } from '../hooks/useProfile';
import { canSwitchProfile } from '../utils/profileRights';
import { ProfileAvatar } from './ProfileAvatar';
import { focusRing, pressable } from './interactionStyles';

const itemClassName = `block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-raised focus-visible:bg-surface-raised ${focusRing}`;

/** Header chip for the current profile, with "Switch profile" (back to the picker) and a link to manage profiles. */
export function ProfileMenu({ className = '' }: { className?: string }) {
  const {catalog,caps}=useCapabilities();
  const grouped=catalog && caps?.features.home===1;
  const maintenance = useMaintenanceStatus();
  const scan = useStartScan();
  const scanning = useScanStatus().data?.status === 'running' || scan.isPending;
  const { show } = useToast();
  const dismiss = () => { setOpen(false); root.current?.querySelector('button')?.focus(); };
  const profile = useCurrentProfile().data?.profile;
  const count = useProfiles().data?.length ?? 1;
  const deselect = useDeselectProfile();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss(); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeOnEscape); };
  }, [open]);

  if (!profile) return null;
  return <div ref={root} className={`relative ${className}`} onBlur={(event) => { if (!root.current?.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
    <button type="button" onClick={() => setOpen((value) => !value)} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} title={`Profile: ${profile.name}`}
      className={`flex items-center gap-2 rounded-full border border-border bg-surface py-1 pl-1 pr-1 text-sm font-medium hover:bg-surface-raised sm:pr-3 ${focusRing} ${pressable}`}>
      <ProfileAvatar name={profile.name} color={profile.color} />
      <span className="hidden max-w-[10rem] truncate sm:inline">{profile.name}</span>
      <span className="sr-only sm:hidden">Profile: {profile.name}</span>
    </button>
    {open && <div id={menuId} role="menu" aria-label="Profile" onKeyDown={event => {
      const entries = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)'));
      const current = entries.indexOf(event.target as HTMLElement);
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      entries[next]?.focus();
    }} className="absolute right-0 top-full z-40 mt-2 max-h-[60dvh] w-56 overflow-y-auto animate-pop-in rounded-xl border border-border bg-surface p-1 shadow-lg">
      <p className="truncate px-3 py-2 text-xs text-muted">Watching as <span className="font-semibold text-foreground">{profile.name}</span></p>
      {canSwitchProfile(profile, count) && <button type="button" role="menuitem" disabled={deselect.isPending} onClick={() => deselect.mutate(undefined, { onSettled: () => setOpen(false) })} className={itemClassName}>{deselect.isPending ? 'Switching…' : 'Switch profile'}</button>}
      {grouped && caps.features.preferences===1 && <Link to="/customize-home" role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>Customize Home</Link>}
      {grouped && <Link to="/library" role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>All files</Link>}
      {grouped && !caps.features.protectedMedia && <Link to="/classic" role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>Classic Home</Link>}
      <Link to="/settings" role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>Settings</Link>
      <Link to="/hidden" role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>Hidden titles</Link>
      {maintenance.data?.canMaintain && <button type="button" role="menuitem" disabled={scanning} className={itemClassName} onClick={() => {
        dismiss();
        scan.mutate(undefined, { onSuccess: () => show('Library scan started.', 'success'), onError: error => show(error.message, 'error') });
      }}>{scanning ? 'Scanning…' : 'Scan library'}</button>}
      <Link to="/settings#profiles"  role="menuitem" onClick={() => setOpen(false)} className={itemClassName}>Manage profiles</Link>
    </div>}
  </div>;
}
