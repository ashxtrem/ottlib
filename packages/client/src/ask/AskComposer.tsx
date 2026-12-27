import { useEffect, useRef, useState, type RefObject } from 'react';
import { ASK_TEXT_LIMIT, type AskPick, type AskScope, type AskStatus } from '@ottlib/shared/ask';
import { CloseIcon, LockIcon } from '../components/icons';
import { useVoiceCapture } from '../hooks/useVoiceCapture';
import { useAskViewer } from './context';
import { AskIcon } from './AskIcons';
import { busy, pickTitle, type AskState } from './reducer';
import { makeRequest, pickReferences, recallSections, reviewReference, specifySection, validateDraft } from './request';

const prompts = [
  'A clever mystery under two hours',
  'Something uplifting for family night',
  'Science fiction with a human story',
];
const sourceNames: Record<AskScope, string> = { library: 'In my library', discover: 'Discover more' };

interface Props {
  state: AskState;
  status?: AskStatus;
  hidden: ReadonlySet<string>;
  picks: AskPick[];
  input: RefObject<HTMLTextAreaElement | null>;
  suspended?: boolean;
}

export function AskComposer({ state: snapshot, status, hidden, picks, input, suspended }: Props) {
  const { session } = useAskViewer();
  const voice = useVoiceCapture(suspended);
  const [selection, setSelection] = useState(false);
  const previousDraft = useRef('');
  const state = reviewReference(snapshot, hidden);
  useEffect(() => {
    if (state === snapshot || session.getSnapshot() !== snapshot) return;
    previousDraft.current = '';
    session.update({ reference: undefined, draft: state.draft });
  }, [session, snapshot, state]);

  const scopes = state.scopes.filter(scope => status?.scopes.includes(scope) ?? true);
  const choices = state.reference || state.private ? [] : pickReferences(state.draft, picks);
  const sections = state.private ? [] : recallSections(state.draft, picks);
  const validation = validateDraft(state.draft, scopes, hidden);
  const running = busy(state);
  const canSend = !!status?.enabled && !!state.draft.trim() && !validation && !voice.listening && !running && !suspended &&
    choices.length < 2 && !sections.length;
  const generation = session.draftGeneration;
  const focus = (cursor?: number) => requestAnimationFrame(() => {
    if (!session.current() || generation !== session.draftGeneration) return;
    input.current?.focus();
    if (cursor !== undefined) input.current?.setSelectionRange(cursor, cursor);
  });
  const speak = (replace = false) => {
    const field = input.current;
    const text = state.draft;
    const start = replace ? 0 : field?.selectionStart ?? text.length;
    const end = replace ? text.length : field?.selectionEnd ?? text.length;
    const apply = session.prepareDictation(text, start, end);
    voice.listen(transcript => {
      const cursor = apply(transcript);
      if (cursor === undefined) return;
      previousDraft.current = text;
      setSelection(false);
      focus(cursor);
    });
  };
  const toggle = (scope: AskScope) => session.update({
    scopes: state.scopes.includes(scope) ? state.scopes.filter(value => value !== scope) : [...state.scopes, scope],
  });
  const edit = (draft: string) => {
    previousDraft.current = '';
    session.update({ draft });
  };
  const send = () => {
    if (!canSend) return;
    previousDraft.current = '';
    void session.submit(makeRequest(state, scopes, hidden, choices[0]));
  };

  return <div className="space-y-3">
    <div className="rounded-2xl border border-border-strong bg-surface p-3 shadow-sm transition-colors focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15 sm:p-4">
      {state.reference && <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-lg bg-accent-soft px-2.5 py-1.5 text-sm text-accent-soft-foreground">
        <span className="truncate">Like {pickTitle(state.reference)}</span>
        <button type="button" aria-label="Remove reference" onClick={() => session.update({ reference: undefined })}>
          <CloseIcon className="size-4"/>
        </button>
      </div>}
      <label className="sr-only" htmlFor="ask-draft">What do you feel like watching?</label>
      <textarea id="ask-draft" ref={input} rows={state.question ? 2 : 3} value={state.draft}
        autoComplete="off" readOnly={voice.listening} aria-invalid={!!validation} aria-describedby="ask-draft-help"
        onChange={e => edit(e.target.value)}
        onSelect={e => setSelection(e.currentTarget.selectionStart !== e.currentTarget.selectionEnd)}
        className="block w-full resize-y bg-transparent px-1 py-1 text-base leading-relaxed placeholder:text-subtle focus-visible:outline-none md:text-lg"
        placeholder={voice.listening ? 'Listening…' : state.conversationId ? 'Refine these picks, or ask for something different…' : 'Mention a mood, a movie you liked, or how much time you have…'} />
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {voice.supported && <button type="button" onClick={() => voice.listening ? voice.cancel() : speak()}
          disabled={running}
          className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-soft-foreground hover:ring-1 hover:ring-accent disabled:opacity-50">
          <AskIcon name="mic"/>{voice.listening ? 'Cancel' : selection ? 'Speak over selection' : state.draft ? 'Speak again' : 'Speak'}
        </button>}
        {voice.supported && state.draft && !voice.listening && !running && <button type="button" onClick={() => speak(true)}
          className="min-h-10 rounded-lg px-2 text-sm text-muted hover:bg-surface-raised">Replace all</button>}
        {previousDraft.current && !voice.listening && !running && <button type="button"
          className="rounded-lg p-2 text-muted hover:bg-surface-raised" aria-label="Undo dictation" title="Undo dictation"
          onClick={() => { edit(previousDraft.current); focus(); }}><AskIcon name="undo"/></button>}
        <button type="button" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:bg-surface-raised disabled:opacity-50"
          disabled={voice.listening} onClick={() => focus()}><AskIcon name="edit" className="size-4"/>{voice.supported ? 'Edit' : 'Type'}</button>
        <div className="ml-auto flex items-center gap-3">
          {state.draft.length > ASK_TEXT_LIMIT * .8 && <span className="text-xs tabular-nums text-muted">{state.draft.length}/{ASK_TEXT_LIMIT}</span>}
          <button type="button" onClick={send} disabled={!canSend}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent-hover px-5 py-2 font-semibold text-accent-foreground transition-colors hover:bg-accent-hover/90 disabled:cursor-not-allowed disabled:bg-surface-raised disabled:text-muted dark:bg-accent dark:disabled:bg-surface-raised">
            Send <AskIcon name="send"/>
          </button>
        </div>
      </div>
    </div>
    <div id="ask-draft-help">
      {(voice.supported || validation) && <p role="status" className={'text-xs ' + (voice.error || validation ? 'text-error-foreground' : 'text-muted')}>
        {voice.listening ? 'Listening… Review the words before sending.' : voice.error || validation || 'Speech may go to your browser’s recognition service. Review or edit before sending.'}
      </p>}
      {(choices.length > 1 || sections.length > 1) && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
        Which pick did you mean?
        {sections.map(scope => <button type="button" className="rounded-lg border border-border-strong px-3 py-2 hover:bg-surface-raised"
          key={scope} onClick={() => { edit(specifySection(state.draft, scope)); focus(); }}>{sourceNames[scope]}</button>)}
        {choices.map(pick => <button type="button" className="rounded-lg border border-border-strong px-3 py-2 hover:bg-surface-raised"
          key={pick.pickId} onClick={() => { session.update({ reference: pick }); focus(); }}>{sourceNames[pick.kind]} · {pickTitle(pick)}</button>)}
      </div>}
    </div>
    <fieldset disabled={running || voice.listening} className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm disabled:opacity-75">
      <legend className="sr-only">Search options</legend>
      {(['library','discover'] as const).map(scope => {
        const disabled = status && !status.scopes.includes(scope);
        return <label key={scope} className="flex min-h-9 items-center gap-2 has-[:disabled]:text-muted">
          <input type="checkbox" className="size-4 accent-accent" disabled={disabled}
            checked={scopes.includes(scope)} onChange={() => toggle(scope)}/>{sourceNames[scope]}
        </label>;
      })}
      <label className="flex min-h-9 items-center gap-2">
        <input type="checkbox" className="size-4 accent-accent" checked={state.unwatched}
          onChange={e => session.update({ unwatched: e.target.checked })}/>Unwatched
      </label>
      <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border px-3 py-1.5 hover:bg-surface-raised aria-pressed:border-accent-soft-border aria-pressed:bg-accent-soft aria-pressed:text-accent-soft-foreground sm:ml-auto"
        aria-pressed={state.private} onClick={() => { previousDraft.current = ''; session.setPrivate(!state.private); }}>
        <LockIcon className="size-4"/>Private{state.private && <AskIcon name="check" className="size-4"/>}
      </button>
    </fieldset>
    {state.private && <p className="text-sm text-muted">This search skips memory, history and feedback. The model and speech service may still process your words remotely.</p>}
    {!state.question && !state.draft && !voice.listening && <div className="flex flex-wrap gap-2 pt-3">
      {prompts.map(prompt => <button key={prompt} type="button" onClick={() => { edit(prompt); focus(prompt.length); }}
        className="rounded-full border border-border bg-surface px-3.5 py-2 text-left text-sm text-muted transition-colors hover:border-accent hover:text-foreground">
        {prompt}
      </button>)}
    </div>}
  </div>;
}
