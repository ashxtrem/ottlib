import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { FindMode, TitleSuggestion } from '@ottlib/shared';
import { SuggestionsView, suggestionFacts } from './Suggestions';
import { ToastProvider } from './ToastProvider';

const film: TitleSuggestion = { tmdbId: '1491', mediaType: 'movie', title: 'The Illusionist', year: 2006, posterUrl: '/media/posters/a.jpg', rating: 7.31, role: 'Sophie' };
const render = (findMode: FindMode, items = [film]) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><ToastProvider><MemoryRouter>
  <SuggestionsView heading="More with Jessica Biel, not in your library" items={items} findMode={findMode} layout="grid" />
</MemoryRouter></ToastProvider></QueryClientProvider>);

describe('SuggestionsView', () => {
  it('shows the poster, facts and role', () => {
    const markup = render('off');
    expect(markup).toContain('More with Jessica Biel, not in your library');
    expect(markup).toContain('src="/media/posters/a.jpg"');
    expect(markup).toContain('2006 · ★ 7.3');
    expect(markup).toContain('as Sophie');
  });

  it('opens the details from the poster, whatever Find does', () => {
    for (const mode of ['off', 'hashlark', 'qbittorrent'] as const) expect(render(mode)).toMatch(/<a[^>]*aria-label="The Illusionist \(2006\)"[^>]*href="\/suggested\/movie\/1491"/);
  });

  it('sends a title straight to Hashlark or the torrent search, and offers neither when Find is off', () => {
    expect(render('hashlark')).toMatch(/<button[^>]*aria-label="Find in Hashlark: The Illusionist"/);
    expect(render('qbittorrent')).toContain('href="/torrents?q=The%20Illusionist&amp;year=2006"');
    expect(render('qbittorrent', [{ ...film, mediaType: 'tv', title: 'The Sinner' }])).toContain('href="/torrents?q=The%20Sinner"');
    expect(render('off')).not.toMatch(/<button[^>]*Find|href="\/torrents/);
  });

  it('renders no section without suggestions', () => {
    expect(render('hashlark', [])).not.toContain('<section');
  });
});

describe('suggestionFacts', () => {
  it('marks shows and skips what is unknown', () => {
    expect(suggestionFacts({ mediaType: 'tv', year: 2017, rating: null })).toBe('TV · 2017');
    expect(suggestionFacts({ mediaType: 'movie', year: null, rating: null })).toBe('');
  });
});
