import { useState } from 'react';
import { Modal } from '../components/Modal';
import { button } from '../catalog/Cards';
import { useAskForget, useAskHistory, useAskOpen, askError } from '../hooks/useAskData';
import { useAskViewer } from './context';
import { AskSpinner } from './AskIcons';

export function AskHistory({ onClose }: { onClose: () => void }) {
  const { session } = useAskViewer();
  const history = useAskHistory();
  const open = useAskOpen();
  const forget = useAskForget();
  const [confirm, setConfirm] = useState<string | null>(null);
  const pending = open.isPending || forget.isPending;
  const error = history.error ?? open.error ?? forget.error;

  function erase(id: string | null) {
    forget.mutate(id, { onSuccess: () => {
      void session.clear();
      setConfirm(null);
    } });
  }
  return <Modal open title="Ask history" subtitle="Reopen a search to continue the conversation." maxWidthClassName="max-w-2xl" onClose={onClose}>
    <div className="overflow-y-auto px-5 pb-5">
      {error && <p role="alert" className="py-4 text-sm text-error-foreground">{askError(error)}
        {history.error && <button type="button" className={button + ' ml-2'} onClick={() => history.refetch()}>Reload</button>}
      </p>}
      {history.isPending && <p role="status" className="flex items-center gap-2 py-4"><AskSpinner/>Loading history…</p>}
      {history.data?.entries.length === 0 && <p className="pt-5 text-muted">No saved searches. Private searches never appear here.</p>}
      {!!history.data?.entries.length && <>
        <ul className="divide-y divide-border">
          {history.data.entries.map(entry => <li key={entry.id} className="flex flex-wrap items-center gap-2 py-3">
            <button type="button" className="min-w-0 flex-1 basis-44 rounded-xl p-2 text-left hover:bg-surface-raised"
              disabled={pending} onClick={() => open.mutate(entry.id, { onSuccess: result => { session.showHistory(result); onClose(); } })}>
              <span className="block line-clamp-2 break-words font-medium">{entry.text}</span>
              <span className="mt-1 flex items-center gap-2 text-xs text-muted">
                {open.isPending && open.variables === entry.id && <AskSpinner/>}
                {new Date(entry.createdAtMs).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
              </span>
            </button>
            <button type="button" disabled={pending} className="rounded-lg px-2 py-2 text-sm text-muted hover:text-error"
              onClick={() => setConfirm(entry.id)}>Remove</button>
            {confirm === entry.id && <div className="flex w-full flex-wrap items-center gap-2 text-sm">
              Remove this search? Your saved preferences and feedback will stay.
              <button type="button" className={button} disabled={pending} onClick={() => setConfirm(null)}>Cancel</button>
              <button type="button" className={button + ' text-error-foreground'} disabled={pending} onClick={() => erase(entry.id)}>Confirm removal</button>
            </div>}
          </li>)}
        </ul>
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm">
          {confirm === 'all' ? <>
            Clear saved searches for this profile? Your preferences and feedback will stay.
            <button type="button" className={button} disabled={pending} onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className={button + ' text-error-foreground'} disabled={pending} onClick={() => erase(null)}>Confirm clear</button>
          </> : <button type="button" className={button} disabled={pending} onClick={() => setConfirm('all')}>Clear history</button>}
        </div>
      </>}
    </div>
  </Modal>;
}
