import { useState } from 'react';
import { askMemoryUpdateSchema, type AskMemory, type AskPreferences } from '@ottlib/shared/ask';
import { button, field, primary } from '../catalog/Cards';
import { Modal } from '../components/Modal';
import { askError, useAskClear, useAskMemory, useAskPreferences, useAskSaveMemory, useAskSavePreferences } from '../hooks/useAskData';
import { useAskViewer } from './context';

const choices: Record<keyof AskPreferences, [string, string]> = {
  memory: ['Learn my taste', 'Learn and use saved viewing preferences from my requests.'],
  history: ['Save conversations', 'Reopen past requests and their suggestions on my other devices.'],
  personalization: ['Personalize suggestions', 'Use my viewing activity, list and feedback when choosing titles.'],
};

const fields = { likes: 'I like', avoids: 'Avoid', preferences: 'Other preferences' };
type Field = keyof typeof fields;
const lines = (text: string) => text.split(/\r?\n/).map(value => value.trim()).filter(Boolean);

function MemoryEditor({ memory, reload }: { memory: AskMemory; reload: () => void }) {
  const save = useAskSaveMemory();
  const [review, setReview] = useState(false);
  const [draft, setDraft] = useState<{ revision: number; likes: string; avoids: string; preferences: string }>();
  const value = draft ?? {
    revision: memory.revision, likes: memory.likes.join('\n'), avoids: memory.avoids.join('\n'),
    preferences: memory.preferences.join('\n'),
  };
  const checked = askMemoryUpdateSchema.safeParse({
    revision: value.revision, likes: lines(value.likes), avoids: lines(value.avoids), preferences: lines(value.preferences),
  });
  const removed = (Object.keys(fields) as Field[]).flatMap(key =>
    memory[key].filter(line => !lines(value[key]).includes(line)).map(line => fields[key] + ' · ' + line));
  const submit = () => {
    setReview(false);
    if (checked.success) save.mutate(checked.data, { onSuccess: () => setDraft(undefined) });
  };
  const discard = () => { save.reset(); setDraft(undefined); reload(); };

  return <div className="space-y-3 rounded-xl border border-border bg-canvas p-4">
    <p className="text-muted">Edit your preferences here. Removing a line forgets that preference when you save. Use up to 24 lines per section and 160 characters per line.</p>
    {(Object.keys(fields) as Field[]).map(key => <label className="grid gap-1 font-medium" key={key}>{fields[key]}
      <textarea className={field + ' w-full resize-y font-normal'} value={value[key]} rows={2} autoComplete="off" disabled={save.isPending}
        onChange={e => { save.reset(); setDraft({ ...value, [key]: e.target.value }); }}/>
    </label>)}
    {!checked.success && <p role="alert" className="text-error-foreground">Check line lengths, line counts and special characters.</p>}
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={!draft || !checked.success || save.isPending} className={primary + ' disabled:opacity-50'}
        onClick={() => removed.length ? setReview(true) : submit()}>
        {save.isPending ? 'Saving…' : 'Save preferences'}
      </button>
      {draft && <button type="button" disabled={save.isPending} className={button} onClick={discard}>{save.isError ? 'Reload' : 'Discard edits'}</button>}
      {save.isSuccess && <p role="status" className="text-success-foreground">Preferences saved.</p>}
      {save.isError && <p role="alert" className="text-error-foreground">{askError(save.error)}</p>}
    </div>
    {review && <Modal open title="Replace or forget these preferences?" onClose={() => setReview(false)}>
      <div className="space-y-4 overflow-y-auto px-5 py-4">
        <p>Saving will remove these lines from the current profile and keep your edits.</p>
        <ul className="list-inside list-disc space-y-1 break-words text-sm text-muted">
          {removed.map((line, index) => <li key={index}>{line}</li>)}
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} onClick={() => setReview(false)}>Cancel</button>
          <button type="button" className={primary} onClick={submit}>Save changes</button>
        </div>
      </div>
    </Modal>}
    {!!memory.hints.length && <div>
      <p className="font-medium">Learned from activity</p>
      <ul className="mt-1 list-inside list-disc break-words text-muted">{memory.hints.map((hint, index) => <li key={index}>{hint}</li>)}</ul>
      <p className="mt-1 text-xs text-muted">Turn off personalization to stop using activity hints.</p>
    </div>}
    <details>
      <summary className="cursor-pointer py-1 font-medium">View MEMORY.md</summary>
      <p className="my-2 text-muted">This is the saved version. Edit it in Settings because OttLib can rebuild the file on the server.</p>
      <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-3 text-xs leading-relaxed">{memory.markdown}</pre>
    </details>
  </div>;
}

function MemoryPanel() {
  const memory = useAskMemory();
  if (!memory.data) return memory.isPending ? <p role="status" className="text-muted">Loading preferences…</p>
    : <p role="alert" className="text-error-foreground">{askError(memory.error)} <button type="button" className={button} onClick={() => memory.refetch()}>Retry</button></p>;
  return <MemoryEditor memory={memory.data} reload={() => void memory.refetch()}/>;
}

const actions = {
  memory: ['Forget memory', 'Remove saved preferences and learned hints. Personalization can still learn from your recent activity.'],
  history: ['Clear history', 'Delete saved requests and their recommendation lists.'],
  all: ['Reset Ask', 'Remove saved preferences, history and feedback. Your privacy choices and server settings will stay the same.'],
};
type Action = keyof typeof actions;

export function AskPersonal() {
  const { session, profileName } = useAskViewer();
  const preferences = useAskPreferences();
  const save = useAskSavePreferences();
  const clear = useAskClear();
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<Action>();
  return <div className="space-y-4 text-sm">
    <div>
      <h3 className="break-words text-base font-semibold">Personal settings · {profileName}</h3>
      <p className="mt-1 text-muted">Changing these switches leaves existing data in place. Use Private for a one-time request without saved context.</p>
    </div>
    <fieldset className="space-y-2.5" disabled={save.isPending || clear.isPending}>
      {preferences.isPending && <p role="status" className="text-muted">Loading options…</p>}
      {preferences.isError && <p role="alert" className="text-error-foreground">{askError(preferences.error)} <button className={button} type="button" onClick={() => preferences.refetch()}>Retry</button></p>}
      {preferences.data && (Object.keys(choices) as (keyof AskPreferences)[]).map(key =>
        <label key={key} className="flex items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-accent" checked={preferences.data[key]}
            onChange={e => { clear.reset(); save.mutate({ [key]: e.target.checked }); }}/>
          <span><span className="font-medium">{choices[key][0]}</span><span className="block text-muted">{choices[key][1]}</span></span>
        </label>)}
      {save.isError && <p role="alert" className="text-error-foreground">{askError(save.error)}</p>}
      {save.isSuccess && <p role="status" className="text-success-foreground">Personal settings saved.</p>}
    </fieldset>
    <button type="button" className={button} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close memory' : 'View and edit memory'}</button>
    {open && <MemoryPanel/>}
    <div className="flex flex-wrap gap-2">
      {(Object.keys(actions) as Action[]).map(key => <button key={key} type="button" disabled={clear.isPending || save.isPending}
        className={button + (key === 'all' ? ' text-error-foreground' : '')}
        onClick={() => { clear.reset(); setAction(key); }}>{actions[key][0]}</button>)}
    </div>
    {clear.isSuccess && <p role="status" className="text-success-foreground">Your Ask data was updated.</p>}
    {action && <Modal open title={actions[action][0] + ' for ' + profileName + '?'} onClose={() => { if (!clear.isPending) setAction(undefined); }}>
      <div className="space-y-4 px-5 py-4">
        <p>{actions[action][1]} This cannot be undone. Older backups may still contain this data.</p>
        {clear.isError && <p role="alert" className="text-error-foreground">{askError(clear.error)}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={button} disabled={clear.isPending} onClick={() => setAction(undefined)}>Cancel</button>
          <button type="button" className={primary} disabled={clear.isPending} onClick={() => clear.mutate(action, { onSuccess: () => {
            void session.clear(); save.reset(); setAction(undefined); setOpen(false);
          } })}>{clear.isPending ? 'Clearing…' : actions[action][0]}</button>
        </div>
      </div>
    </Modal>}
  </div>;
}
