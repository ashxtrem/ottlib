import { useState } from 'react';
import type { ProfileSummary } from '@ottlib/shared';
import type { Policy } from '@ottlib/shared/household';
import { askProviderIdSchema, askSettingsSchema, type AskProviderId, type AskProviderInfo, type AskProviderState,
  type AskSettings, type AskSettingsResponse } from '@ottlib/shared/ask';
import { useCapabilities } from '../catalog/useCatalog';
import { usePrivate } from '../household/useHousehold';
import { useToast } from '../hooks/useToast';
import { useProfiles } from '../hooks/useProfile';
import { askError, useAskProbe, useAskSaveSettings, useAskSettings } from '../hooks/useAskData';
import { button, field, primary } from '../catalog/Cards';
import { AskSpinner } from './AskIcons';

const names: Record<AskProviderId, string> = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
const descriptions: Record<AskProviderState, string> = {
  ready: 'Ready',
  not_installed: 'Not installed for the server account',
  needs_login: 'Sign in to the CLI on the server, then refresh',
  unsupported_version: 'Unsupported CLI version',
  usage_unverified: 'Included usage could not be verified',
  limited: 'Usage limit reached',
  unavailable: 'Unavailable',
};

type Checked = Partial<Record<AskProviderId, { info: AskProviderInfo; time: string }>>;

function ProfileChoice({ profile, checked, toggle }: { profile: ProfileSummary; checked: boolean; toggle: () => void }) {
  const { caps } = useCapabilities();
  const protectedMedia = caps?.features.protectedMedia === 1;
  const check = !profile.isOwner && protectedMedia && caps?.features.kids === 1;
  const policy = usePrivate<Policy | null>('/api/profiles/' + profile.id + '/policy', check);
  const reason = check && policy.data === undefined ? (policy.isError ? 'Cannot check access' : 'Checking…')
    : check && policy.data ? 'Restricted' : protectedMedia && !profile.hasPin ? 'PIN required' : '';
  // An owner may still need to remove a previously authorized profile after a policy change.
  return <label className={'flex max-w-full cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 has-[:disabled]:cursor-default has-[:disabled]:text-muted ' +
    (checked ? 'border-accent-soft-border bg-accent-soft' : 'border-border')}>
    <input type="checkbox" checked={checked} disabled={!!reason && !checked} className="size-4 shrink-0 accent-accent" onChange={toggle}/>
    <span className="truncate">{profile.name}</span>
    {(profile.isOwner || reason) && <span className="text-xs text-muted">{reason || 'Owner'}</span>}
  </label>;
}

function SettingsEditor({ response, loaded, reload }: { response: AskSettingsResponse; loaded: number; reload: () => void }) {
  const profiles = useProfiles();
  const { show } = useToast();
  const save = useAskSaveSettings();
  const probe = useAskProbe();
  const [draft, setDraft] = useState<AskSettings>();
  const [checks, setChecks] = useState<Checked>({});
  const value = draft ?? response.settings;
  const change = (next: Partial<AskSettings>) => {
    save.reset();
    setDraft({ ...value, ...next });
  };
  const info = (id: AskProviderId) => checks[id]?.info ?? response.providers.find(p => p.id === id);
  const provider = info(value.provider);
  const ready = provider?.state === 'ready';
  const models = provider?.models ?? [];
  const defaultModel = models.find(model => model.isDefault);
  const selected = value.model ? models.find(model => model.id === value.model) : defaultModel;
  const efforts = selected?.efforts ?? [];
  const supported = (!value.model || !!selected) && (!value.effort || efforts.includes(value.effort));
  const waiting = save.isPending || probe.isPending;
  const saved = response.settings;
  const needsReady = (value.enabled && !saved.enabled) || value.provider !== saved.provider ||
    value.model !== saved.model || value.effort !== saved.effort;
  const valid = askSettingsSchema.safeParse(value).success && (!needsReady || (ready && supported));
  const switchProvider = (id: AskProviderId) => {
    change({ provider: id, model: saved.provider === id ? saved.model : null, effort: saved.provider === id ? saved.effort : null });
  };
  const refresh = (id: AskProviderId) => probe.mutate(id, { onSuccess: result => {
    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    setChecks(current => ({ ...current, [id]: { info: result, time } }));
  } });
  const reset = () => {
    save.reset();
    probe.reset();
    setDraft(undefined);
    setChecks({});
    void profiles.refetch();
    reload();
  };

  return <div className="space-y-4 text-sm">
    <div>
      <p className="leading-relaxed text-muted">Ask uses the CLI account signed in on the server. Only allow profiles authorized to use that subscription. Check included usage and spending limits with the provider. OttLib never switches to an API key.</p>
    </div>
    <fieldset disabled={waiting} className="min-w-0 space-y-5">
      <label className="flex items-center gap-2.5 font-semibold">
        <input className="size-4 accent-accent" type="checkbox" checked={value.enabled} onChange={e => change({ enabled: e.target.checked })}/>
        Enable Ask OttLib
      </label>
      <fieldset>
        <legend className="mb-2 font-medium">Profiles with access</legend>
        {profiles.isError && <button type="button" className={button} onClick={() => profiles.refetch()}>Reload profiles</button>}
        {profiles.isPending && <p className="text-muted">Loading profiles…</p>}
        <div className="flex flex-wrap gap-2">
          {profiles.data?.map(profile => {
            const checked = value.allowedProfileIds.includes(profile.id);
            return <ProfileChoice key={profile.id} profile={profile} checked={checked}
              toggle={() => change({
                allowedProfileIds: checked ? value.allowedProfileIds.filter(id => id !== profile.id) : [...value.allowedProfileIds, profile.id],
              })}/>;
          })}
        </div>
        {value.enabled && !value.allowedProfileIds.length &&
          <p className="mt-2 text-muted">Select a profile to make Ask visible. Restricted profiles always stay excluded.</p>}
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="mb-2 font-medium">CLI provider</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {askProviderIdSchema.options.map(id => {
            const current = info(id);
            const checked = value.provider === id;
            const status = current?.state ?? 'unavailable';
            const pending = probe.isPending && probe.variables === id;
            return <div key={id} className={'flex min-w-0 flex-col rounded-xl border p-3 ' +
              (checked ? 'border-accent bg-accent-soft/50' : 'border-border')}>
              <label className="flex flex-1 items-start gap-2">
                <input className="mt-0.5 size-4 shrink-0 accent-accent" type="radio" name="ask-provider" checked={checked}
                  disabled={status !== 'ready' && id !== response.settings.provider} onChange={() => switchProvider(id)}/>
                <span className="min-w-0">
                  <span className="block font-semibold">{names[id]}</span>
                  {current?.version && <span className="block break-words font-mono text-xs text-muted">{current.version}</span>}
                  <span className={'mt-1 block text-xs leading-relaxed ' + (status === 'ready' ? 'text-success-foreground' : 'text-muted')}>
                    {descriptions[status]}
                  </span>
                </span>
              </label>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" className={button + ' inline-flex items-center gap-1.5 bg-surface px-2.5 text-xs'}
                  aria-label={'Refresh ' + names[id]} onClick={() => refresh(id)}>{pending && <AskSpinner/>}{pending ? 'Checking…' : 'Refresh'}</button>
                <span className="text-xs text-muted">{checks[id] ? 'Checked ' + checks[id].time :
                  'Loaded ' + new Date(loaded).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
              </div>
            </div>;
          })}
        </div>
        {probe.isError && <p role="alert" className="mt-2 text-error-foreground">{askError(probe.error)}</p>}
        {!ready && <p className="mt-2 text-muted">{needsReady ? 'Refresh or choose a ready CLI before enabling Ask or changing its model.'
          : 'Ask will use local library matches while ' + names[value.provider] + ' is unavailable.'}</p>}
      </fieldset>

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <label className="grid min-w-0 gap-1 font-medium">Model
          <select className={field + ' w-full font-normal'} value={value.model ?? ''} disabled={!ready}
            onChange={e => change({ model: e.target.value || null, effort: null })}>
            <option value="">Auto{defaultModel ? ' · ' + defaultModel.name : ''}</option>
            {value.model && !selected && <option value={value.model} disabled>{value.model} · Unlisted</option>}
            {models.map(model => <option key={model.id} value={model.id}>
              {model.name}{model.name !== model.id ? ' · ' + model.id : ''}
            </option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 font-medium">Effort
          <select className={field + ' w-full font-normal'} value={value.effort ?? ''} disabled={!ready || (!efforts.length && !value.effort)}
            onChange={e => change({ effort: e.target.value || null })}>
            <option value="">Auto{selected?.defaultEffort ? ' · ' + selected.defaultEffort : ''}</option>
            {value.effort && !efforts.includes(value.effort) && <option value={value.effort} disabled>{value.effort} · Unlisted</option>}
            {efforts.map(effort => <option key={effort} value={effort}>{effort}</option>)}
          </select>
        </label>
      </div>
      {ready && !supported && <p className="text-muted">The saved model or effort is no longer listed. Choose Auto or another available option.</p>}
      <label className="flex items-start gap-2.5">
        <input className="mt-0.5 size-4 shrink-0 accent-accent" type="checkbox" checked={value.fallback} onChange={e => change({ fallback: e.target.checked })}/>
        Use this provider’s default if a saved model or effort is retired.
      </label>
      <div className="grid grid-cols-2 gap-3">
        {(['libraryLimit', 'discoverLimit'] as const).map(key => <label key={key} className="grid min-w-0 gap-1 font-medium">
          {key === 'libraryLimit' ? 'Library picks' : 'Discovery picks'}
          <select className={field + ' w-full font-normal'} value={value[key]} onChange={e => change({ [key]: Number(e.target.value) })}>
            {Array.from({ length: key === 'libraryLimit' ? 15 : 10 }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
          </select>
        </label>)}
      </div>
    </fieldset>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={primary + ' disabled:opacity-50'} disabled={waiting || !valid || !draft}
        onClick={() => save.mutate(value, { onSuccess: () => {
          setDraft(undefined);
          setChecks({});
          show('Ask server settings saved.', 'success');
        } })}>
        {save.isPending ? 'Saving…' : 'Save server settings'}
      </button>
      {(draft || save.isError) && <button type="button" className={button} disabled={waiting} onClick={reset}>Reload</button>}
      {save.isError && <p role="alert" className="text-error-foreground">{askError(save.error)}</p>}
    </div>
  </div>;
}

export function AskAdmin() {
  const settings = useAskSettings();
  if (!settings.data) return settings.isPending ? <p role="status" className="text-sm text-muted">Loading server settings…</p>
    : <p role="alert" className="text-sm text-error-foreground">{askError(settings.error)} <button className={button} type="button" onClick={() => settings.refetch()}>Retry</button></p>;
  return <SettingsEditor response={settings.data} loaded={settings.dataUpdatedAt} reload={() => void settings.refetch()}/>;
}
