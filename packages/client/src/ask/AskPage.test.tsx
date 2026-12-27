import { createRef, type ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskSettingsResponse, AskStatus } from '@ottlib/shared/ask';
import { ToastProvider } from '../components/ToastProvider';
import { scopeOf } from '../catalog/useCatalog';
import { profileKeys } from '../hooks/useProfile';
import { useFindMode } from '../hooks/useFindMode';
import { useBackToLibraryLabel } from '../hooks/useBackToLibrary';
import { AskContext, type AskAccess } from './context';
import { AskSettingsSection } from './AskSettingsSection';
import { AskSession } from './session';
import { AskShortcut } from './AskShortcut';
import { AskPage } from './AskPage';
import { AskProvider } from './AskProvider';
import { AskResults } from './AskResults';
import { AskComposer } from './AskComposer';
import { newSearch, type AskState } from './reducer';
import { discovery, owned, request, run } from './askFixtures';

vi.mock('../hooks/useFindMode', () => ({ useFindMode: vi.fn() }));
vi.mock('../household/media', () => ({ useArt: (path?: string) => path }));
const status: AskStatus = { state: 'ready', provider: 'codex', enabled: true, model: null, scopes: ['library', 'discover'] };
const inventory: AskSettingsResponse = {
  settings: { provider: 'codex', model: null, effort: null, enabled: true, fallback: true,
    allowedProfileIds: [1], revision: 3, libraryLimit: 3, discoverLimit: 2 },
  providers: [
    { id: 'codex', state: 'ready', version: '0.12.3',
      models: [{ name: 'Example', id: 'example-id', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'low' }] },
    { id: 'claude', state: 'needs_login', version: null, models: [] },
    { id: 'antigravity', state: 'not_installed', version: null, models: [] },
  ],
};
let client: QueryClient;
let session: AskSession;
const seed = (path: string, data: unknown) => client.setQueryData(['ask', session.key, path], data);

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.mocked(useFindMode).mockReturnValue('off');
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  session = new AskSession(null, vi.fn());
  seed('status', status);
  seed('settings', inventory);
  seed('preferences', { memory: true, history: true, personalization: true });
  client.setQueryData(profileKeys.list, [{ id: 1, name: 'Alex', isOwner: true, color: '#e50914', hasPin: true }]);
});
afterEach(() => vi.unstubAllGlobals());

function render(children: ReactNode, options: Partial<AskAccess> = {}, path = '/ask') {
  return renderToStaticMarkup(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[path]}>
      <AskContext.Provider value={{ canAsk: true, admin: false, profileName: 'Alex', grouped: false, session, ...options }}>
        <ToastProvider>{children}</ToastProvider>
      </AskContext.Provider>
    </MemoryRouter>
  </QueryClientProvider>);
}
function composer(state: Partial<AskState>, availability = status, hidden = new Set<string>()) {
  return render(<AskComposer state={{ ...newSearch(), ...state }} hidden={hidden} status={availability}
    picks={state.picks ?? []} input={createRef()}/>);
}

function capabilities(features: Record<string, number>, canMaintain = true) {
  const profile = { id: 1, name: 'Alex', isOwner: true, hasPin: true, color: '#e50914' };
  const caps = { installationId: 'home', dataEpoch: 'first', policyRevision: 'a', catalogueRevision: 'b',
    profileId: 1, permissions: { localOnly: true, canMaintain }, features };
  client.setQueryData([...profileKeys.me, null], { profile, token: null });
  client.setQueryData(['capabilities', 1], caps);
  return scopeOf(caps);
}

describe('Ask entry and composer', () => {
  it('respects server capabilities for old, restricted, classic and grouped viewers independently of administration', () => {
    const gates = () => render(<AskProvider><AskShortcut/><AskSettingsSection maintenanceRestricted={false}/></AskProvider>, {}, '/settings');
    for (const features of [{}, { ask: 1, askAdmin: 1, restricted: 1 }]) {
      capabilities(features as Record<string, number>);
      const html = gates();
      expect(html).not.toContain('href="/ask"');
      expect(html).not.toContain('AI recommendations');
    }
    for (const catalog of [false, true]) {
      capabilities({ ask: 1, askAdmin: 1, ...(catalog && { catalog: 1, home: 1 }) }, false);
      const html = gates();
      expect(html).toContain('href="/ask"');
      expect(html).toContain('Personal settings');
      expect(html).not.toContain('Server settings');
    }
    capabilities({ askAdmin: 1 });
    const owner = gates();
    expect(owner).not.toContain('href="/ask"');
    expect(owner).toContain('Server settings');
  });
  it('hides shortcuts for other profiles and old servers and uses a plain URL in both modes', () => {
    expect(renderToStaticMarkup(<AskShortcut/>)).toBe('');
    expect(render(<AskShortcut/>, { canAsk: false, admin: true })).not.toContain('/ask');
    expect(render(<AskShortcut/>)).toContain('href="/ask"');
    expect(render(<AskShortcut compact/>, { grouped: true })).toContain('href="/ask"');
  });

  it('offers typing without browser speech support, never auto-submits and preserves a long editable draft', () => {
    const submit = vi.spyOn(session, 'submit');
    const empty = composer({ draft: '  ' });
    expect(empty).toContain('id="ask-draft"');
    expect(empty).toContain('>Type</button>');
    expect(empty).not.toContain('>Speak</button>');
    expect(empty).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    const text = 'x'.repeat(1001);
    const overlong = composer({ draft: text });
    expect(overlong).toContain(text);
    expect(overlong).toContain('Shorten your request');
    expect(overlong).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    expect(submit).not.toHaveBeenCalled();
  });

  it('permits local searches even when the provider is down and disables Send while searching or resolving a row', () => {
    const draft = 'A mystery';
    const local = { ...status, state: 'unavailable' as const };
    seed('status', local);
    session.update({ draft });
    const initial = render(<AskPage/>);
    expect(initial).toContain('Using local picks');
    expect(initial).toContain('Alex');
    expect(initial).toContain('href="/settings#ask"');
    expect(initial).not.toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    expect(composer({ draft, phase: 'starting' })).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    const ambiguous = composer({ draft: 'More like the first one', picks: [owned(), discovery()] });
    expect(ambiguous).toContain('Which pick did you mean?');
    expect(ambiguous).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
  });

  it('immediately clears a hidden reference and its automatic prompt without erasing user edits', () => {
    const hidden = new Set(['m:1']);
    const reference = owned();
    const generated = composer({ draft: 'More like Story 1', reference }, status, hidden);
    expect(generated).not.toContain('Story 1');
    expect(generated).not.toContain('Remove reference');
    expect(generated).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    const edited = composer({ draft: 'Something lighter', reference }, status, hidden);
    expect(edited).not.toContain('Story 1');
    expect(edited).toContain('Something lighter');
    expect(edited).not.toMatch(/<button [^>]*disabled=""[^>]*>Send /);
  });

  it('offers a row clarification for an exact question without choosing a similarity seed', () => {
    const picks = [owned(), discovery()];
    const ambiguous = composer({ draft: 'What was the first movie?', picks, reference: owned() });
    expect(ambiguous).toContain('Which pick did you mean?');
    expect(ambiguous).not.toContain('Remove reference');
    expect(ambiguous).not.toContain('Story 1');
    expect(ambiguous).toMatch(/<button [^>]*disabled=""[^>]*>Send /);
    const resolved = composer({ draft: 'What was the first movie in discovery?', picks });
    expect(resolved).not.toContain('Which pick did you mean?');
    expect(resolved).not.toMatch(/<button [^>]*disabled=""[^>]*>Send /);
  });

  it('keeps partial cards usable alongside the running status and offers Stop', () => {
    vi.spyOn(session, 'getSnapshot').mockReturnValue({
      ...newSearch(), phase: 'running', question: request.text, runId: run.runId, stage: 'ranking',
      request, picks: [owned()], private: true,
    });
    const html = render(<AskPage/>);
    expect(html).toContain('1 pick ready');
    expect(html).toContain('Still searching');
    expect(html).toContain('Choosing your best matches');
    expect(html).toContain('animate-spin');
    expect(html).toContain('>Stop</button>');
    expect(html).toContain('Private search');
    expect(html).toContain('Ask another question');
    expect(html).not.toContain('id="ask-draft"');
    expect(html).toContain('href="/movie/1"');
    expect(html).not.toContain('>History</button>');
    expect(html).not.toContain('I like this');
  });
});

describe('recommendation cards and navigation', () => {
  const cards = () => {
    const show = owned(2);
    show.item.kind = 'series';
    return <AskResults picks={[owned(), show, discovery()]} running={false} privateSearch={false} onReference={vi.fn()}/>;
  };

  it('uses existing movie and series destinations in grouped mode and standalone file details in classic mode', () => {
    const classic = render(cards());
    const grouped = render(cards(), { grouped: true });
    expect(classic).toContain('href="/movie/1"');
    expect(classic).toContain('href="/movie/2"');
    expect(grouped).toContain('href="/titles/title%3A1"');
    expect(grouped).toContain('href="/series/title%3A2"');
    for (const html of [classic, grouped]) {
      expect(html).toContain('A lighthearted mystery.');
      expect(html).toContain('Not in your library');
      expect(html).toContain('href="/suggested/movie/1"');
      expect(html).toContain('I like this');
      expect(html).toContain('Not for me');
      expect(html).toContain('More like this');
      expect(html).not.toContain('Find in Hashlark');
    }
  });

  it('uses the existing handoff gate and shows a separate Find action only when allowed', () => {
    vi.mocked(useFindMode).mockReturnValue('hashlark');
    const html = render(cards());
    expect(html).toContain('Find in Hashlark');
    expect(html).toContain('href="/suggested/movie/1"');
    expect(html).not.toContain('href="/torrents');
  });

  it('offers the Ask return route only for the current in-memory anchor', () => {
    function Back() { return <button>{useBackToLibraryLabel()}</button>; }
    session.anchor = { pick: owned(), path: '/movie/1', top: 50, index: 0, y: 90 };
    expect(render(<Back/>, {}, '/movie/1')).toContain('Back to Ask OttLib');
    expect(render(<Back/>, {}, '/movie/2')).toContain('Back to library');
  });
});

describe('Ask settings', () => {
  const section = (restricted = false) => <AskSettingsSection maintenanceRestricted={restricted}/>;

  it('keeps personal controls outside maintenance permission and hides the global editor', () => {
    const html = render(section(true), { admin: true }, '/settings#ask');
    expect(html).toContain('Personal settings');
    expect(html).toContain('Learn my taste');
    expect(html).toContain('View and edit memory');
    expect(html).toContain('Reset Ask');
    expect(html).not.toContain('Server settings');
    expect(html).not.toContain('Codex');
    expect(render(section(), { admin: false }, '/settings#ask')).not.toContain('Server settings');
  });

  it('opens inventory only on explicit entry and shows version, model IDs and effort for an authorized owner even if disabled for the viewer', () => {
    const access = { admin: true, canAsk: false };
    const collapsed = render(section(), access, '/settings');
    expect(collapsed).toContain('Server settings');
    expect(collapsed).not.toContain('Refresh Codex');
    const editor = render(section(), access, '/settings#ask');
    expect(editor).not.toContain('Personal settings');
    expect(editor).toContain('Enable Ask OttLib');
    expect(editor).toContain('Refresh Codex');
    expect(editor).toContain('Claude Code');
    expect(editor).toContain('Sign in to the CLI');
    expect(editor).toContain('Antigravity');
    expect(editor).toContain('Not installed');
    expect(editor).toContain('0.12.3');
    expect(editor).toContain('example-id');
    expect(editor).toContain('Auto');
    expect(editor).toContain('high');
    expect(editor).toContain('Save server settings');
  });

  it('retains an unavailable saved provider and pinned choice until explicitly changed', () => {
    seed('settings', { ...inventory, settings: { ...inventory.settings, provider: 'claude', model: 'retired-id', effort: 'old' } });
    const html = render(section(), { admin: true }, '/settings#ask');
    expect(html).toContain('retired-id · Unlisted');
    expect(html).toContain('old · Unlisted');
    expect(html).toContain('local library matches while Claude Code is unavailable');
  });

  it('blocks adding a restricted profile and distinguishes an owner from other viewers', () => {
    const scope = capabilities({ protectedMedia: 1, kids: 1, askAdmin: 1 });
    client.setQueryData(profileKeys.list, [
      { id: 1, name: 'Alex', isOwner: true, hasPin: true, color: '#e50914' },
      { id: 2, name: 'Family', isOwner: false, hasPin: false, color: '#f5a524' },
    ]);
    client.setQueryData(['household', scope, '/api/profiles/2/policy'], { ceiling: 8, allowUnrated: false, allow: [], deny: [] });
    const html = render(section(), { admin: true }, '/settings#ask');
    expect(html).toContain('Owner');
    expect(html).toMatch(/<input type="checkbox"[^>]*disabled=""[^>]*\/><span[^>]*>Family<\/span>/);
    expect(html).toContain('Restricted');
  });
});
