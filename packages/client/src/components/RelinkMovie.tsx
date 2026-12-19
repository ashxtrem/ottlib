import { useState } from 'react';
import type { Movie } from '@ottlib/shared';
import { useConfirmRelink, useRelinkCandidate } from '../hooks/useMovies';
import { useMaintenanceStatus } from '../hooks/useMaintenanceStatus';
import { Modal } from './Modal';

export function RelinkMovie({ movie }: { movie: Movie }) {
  const canMaintain = useMaintenanceStatus().data?.canMaintain === true;
  const candidate = useRelinkCandidate(movie.id, movie.missing && canMaintain);
  const confirm = useConfirmRelink(movie.id);
  const [path, setPath] = useState<string>();
  if (!canMaintain || !candidate.data) return null;

  const close = () => { if (!confirm.isPending) setPath(undefined); };
  return <>
    <button type="button" onClick={() => setPath(candidate.data?.path)} className="rounded-lg border border-border-strong px-3 py-1.5 text-sm font-medium hover:bg-surface-raised">Relink moved file…</button>
    <Modal open={Boolean(path)} onClose={close} title="Relink moved file" subtitle="Keep your watch history and title details at the new file path." footer={<>
      <button type="button" onClick={close} disabled={confirm.isPending} className="rounded-lg border border-border-strong px-4 py-2 text-sm">Cancel</button>
      <button type="button" disabled={confirm.isPending} onClick={() => { if (path) confirm.mutate(path, { onSuccess: () => setPath(undefined) }); }} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">{confirm.isPending ? 'Relinking…' : 'Relink file'}</button>
    </>}>
      <div className="space-y-3 break-all p-5 text-sm">
        <p><span className="font-semibold">Previous location</span><br />{movie.filePath}</p>
        <p><span className="font-semibold">New location</span><br />{path}</p>
      </div>
    </Modal>
  </>;
}
