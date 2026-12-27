import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { generateId } from '../utils/id';
import { button } from '../catalog/Cards';
import { SettingsIcon } from '../components/icons';
import { ToastProvider } from '../components/ToastProvider';
import { useToast } from '../hooks/useToast';
import { useHiddenTitles } from '../hooks/useHiddenTitles';
import { useAskStatus, askError } from '../hooks/useAskData';
import { AskIcon, AskSpinner } from './AskIcons';
import { AskComposer } from './AskComposer';
import { AskHistory } from './AskHistory';
import { AskResults } from './AskResults';
import { useAskViewer } from './context';
import { busy, noticeText, summarizePicks, visiblePicks } from './reducer';
import { referenceDraft, retryReferenceAvailable } from './request';

const stages = {
  preparing: 'Preparing your search…', library: 'Checking your library…', ranking: 'Choosing your best matches…',
  discovery: 'Checking titles outside your library…', finishing: 'Finishing your list…',
};

function Picker() {
  const { session, profileName } = useAskViewer();
  const { show } = useToast();
  const status = useAskStatus();
  const [history, setHistory] = useState(false);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { keys } = useHiddenTitles();
  const picks = visiblePicks(state.picks, keys);
  const summary = summarizePicks(picks);
  const input = useRef<HTMLTextAreaElement>(null);
  const [editing, setEditing] = useState(() => state.draft ? session.draftGeneration : -1);
  const compact = !!state.question && !state.draft && editing !== session.draftGeneration;
  const openDraft = () => {
    setEditing(session.draftGeneration);
    requestAnimationFrame(() => { if (session.current()) input.current?.focus(); });
  };
  const running = busy(state);
  const stage = state.phase === 'reconnecting' ? 'Reconnecting…' : stages[state.stage];
  const local = status.data && status.data.state !== 'ready';
  const seedAvailable = retryReferenceAvailable(state, keys);

  useEffect(() => {
    const announce = () => {
      if (!session.current() || document.hidden || history) return;
      for (const notice of state.notices) {
        if (['MODEL_FALLBACK', 'EFFORT_FALLBACK'].includes(notice.code) && !session.announced.has(notice.code)) {
          session.announced.add(notice.code);
          show(noticeText(notice), 'info');
        }
      }
      if (state.phase === 'complete' && !session.announced.has('finished')) {
        session.announced.add('finished');
        show(summary, 'success');
      }
    };
    announce();
    document.addEventListener('visibilitychange', announce);
    return () => document.removeEventListener('visibilitychange', announce);
  }, [state, history, show, session, summary]);

  const newConversation = () => {
    session.startOver();
    requestAnimationFrame(() => input.current?.focus());
  };
  const retry = () => {
    if (state.request && !running && seedAvailable) {
      void session.submit({ ...state.request, requestId: generateId(), excludedKeys: [...keys] });
    }
  };

  return <section className="space-y-6 pb-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <AskIcon name="sparkle" className="size-6 text-accent"/>
        <h1 className="shrink-0 text-lg font-semibold">Ask OttLib</h1>
        <span className="max-w-32 truncate border-l border-border pl-3 text-sm text-muted">{profileName}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {(state.question || state.draft) && <button type="button" className={button} disabled={running} onClick={newConversation}>Start over</button>}
        {!state.private && <button type="button" className={button + ' inline-flex items-center gap-2'} disabled={running}
          onClick={() => setHistory(true)}><AskIcon name="history" className="size-4"/>History</button>}
        <Link className={button + ' inline-flex items-center gap-2'} to="/settings#ask" aria-label="Ask settings">
          <SettingsIcon className="size-4"/>Settings
        </Link>
      </div>
    </header>

    <div className={(state.question ? '' : 'mx-auto max-w-4xl py-4 sm:py-12 ') + 'space-y-5'}>
      {state.question ? <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="mb-1 text-xs font-semibold uppercase tracking-widest text-muted">
            {state.phase === 'history' ? 'Saved search' : state.private ? 'Private search' : 'Your request'}
          </div>
          <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-base font-medium leading-relaxed sm:text-lg">{state.question}</p>
        </div>
        {compact && <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={button} onClick={openDraft}>
            {state.private ? 'Ask another question' : 'Ask a follow-up'}
          </button>
          {!running && <button type="button" className="rounded-lg text-sm font-medium text-accent-soft-foreground underline underline-offset-4"
            onClick={() => { session.update({ draft: state.question ?? '' }); openDraft(); }}>
            Edit original request
          </button>}
        </div>}
      </div> : <h2 className="font-display text-3xl leading-tight sm:text-4xl">What do you feel like watching?</h2>}

      {status.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted"><AskSpinner/>Checking server availability…</p>}
      {status.isError && <p role="alert" className="text-sm text-error-foreground">{askError(status.error)}
        <button type="button" className={button + ' ml-3'} onClick={() => status.refetch()}>Reconnect</button></p>}
      {local && !state.notices.length && !state.message && <p role="status" className="text-sm text-muted">
        {state.scopes.includes('library') ? 'Using local picks while the AI provider is unavailable.' : 'Discovery needs an available AI provider. Try your library instead.'}
      </p>}
      {!compact && <AskComposer key={session.draftGeneration} state={state} status={status.isError ? undefined : status.data}
        hidden={keys} picks={picks} input={input} suspended={history}/>}
    </div>

    {running && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-accent-soft-border bg-accent-soft/60 px-4 py-3">
      <AskSpinner/>
      <div className="min-w-0 flex-1">
        <p className="font-medium tabular-nums">{picks.length ? picks.length + (picks.length === 1 ? ' pick ready' : ' picks ready') + ' · Still searching…' : 'Searching…'}</p>
        <p role="status" aria-live="polite" className="text-sm text-muted">{stage}</p>
      </div>
      <button type="button" className={button + ' bg-surface'} onClick={() => void session.stop()}>Stop</button>
    </div>}
    {state.notices.filter(notice => noticeText(notice) !== state.message).map(notice =>
      <p role="status" key={notice.code} className="text-sm text-muted">{noticeText(notice)}</p>)}
    {state.phase === 'cancelled' && <p role="status" className="text-sm text-muted">Search stopped. {picks.length ? summary : ''}</p>}
    {state.message && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-warning-border bg-surface px-4 py-3 text-sm">
      {state.message}
      {state.retryable && (seedAvailable ? <button type="button" className={button} onClick={retry}>Retry search</button>
        : <span>The original pick is no longer available. Ask for another title.</span>)}
    </div>}
    {state.question && !running && !picks.length && !state.message && state.phase !== 'cancelled' && !state.notices.some(n => n.code === 'NO_MATCHES') &&
      <p className="text-muted">No matching titles to show. Try changing a filter or asking for a different mood.</p>}
    <AskResults picks={picks} running={running} privateSearch={state.private} request={state.request}
      onReference={reference => {
        const replace = !state.draft || (state.reference && state.draft === referenceDraft(state.reference));
        session.update({ reference, draft: replace ? referenceDraft(reference) : state.draft });
        openDraft();
      }}/>
    {history && <AskHistory onClose={() => setHistory(false)}/>}
  </section>;
}

/** Scope announcements to this page so navigating into playback cannot leave a toast over the picture. */
export function AskPage() {
  return <ToastProvider><Picker/></ToastProvider>;
}
