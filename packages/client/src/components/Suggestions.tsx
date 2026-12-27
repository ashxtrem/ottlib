import { useId } from 'react';
import { Link } from 'react-router-dom';
import type { FindMode, TitleSuggestion } from '@ottlib/shared';
import { FindButton } from './FindButton';
import { NoArtworkCard } from './NoArtworkCard';
import { PosterImage } from './PosterImage';
import { focusRing, liftable } from './interactionStyles';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useFindMode } from '../hooks/useFindMode';
import { usePersonSuggestions, useTitleSuggestions } from '../hooks/useSuggestions';
import { previewLink } from '../utils/titlePreview';

/** Marks the cards for useBrowseAnchor, so Back from a details page lands on the card that opened it. */
const cardRow = 'suggestions';

/** "TV · 2017 · ★ 7.5" */
export function suggestionFacts({ mediaType, year, rating }: Pick<TitleSuggestion, 'mediaType' | 'year' | 'rating'>): string {
  return [mediaType === 'tv' ? 'TV' : null, year, rating ? `★ ${rating.toFixed(1)}` : null].filter(Boolean).join(' · ');
}

export function SuggestionCard({ item, findMode, transient = false }: { item: TitleSuggestion; findMode: FindMode; transient?: boolean }) {
  const find = findMode === 'hashlark' ? 'Find in Hashlark' : 'Find';
  const link = previewLink(item);
  return <>
    <Link to={link.to} state={transient ? undefined : link.state} aria-label={`${item.title}${item.year ? ` (${item.year})` : ''}${transient ? ' · Not in your library' : ''}`} className={`relative block aspect-[2/3] overflow-hidden rounded-xl bg-surface-raised ring-1 ring-border hover:ring-accent ${liftable} ${focusRing}`}>
      {item.posterUrl ? <PosterImage src={item.posterUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <NoArtworkCard title={item.title} year={item.year} status="matched" />}
      {transient && <span className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] rounded-lg bg-black/80 px-2 py-1 text-xs font-medium text-white">Not in your library</span>}
    </Link>
    <p className="mt-2 line-clamp-2 break-words text-sm font-medium">{item.title}</p>
    <p className="text-xs text-muted">{suggestionFacts(item)}</p>
    {item.role && <p className="line-clamp-1 text-xs text-subtle">as {item.role}</p>}
    <FindButton mode={findMode} query={{ title: item.title, year: item.year, mediaType: item.mediaType }} label={find} ariaLabel={`${find}: ${item.title}`} className={`mt-1 inline-flex rounded-md py-1 text-left text-xs font-medium text-accent hover:underline ${focusRing}`} />
  </>;
}

type SuggestionsViewProps = { heading: string; items: TitleSuggestion[]; findMode: FindMode; layout: 'row' | 'grid' };

/** Titles the library does not have. The poster opens the details; while Find is on, the button under it sends the title straight there. */
export function SuggestionsView({ heading, items, findMode, layout }: SuggestionsViewProps) {
  const headingId = useId();
  if (!items.length) return null;
  return <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface p-5">
    <h2 id={headingId} className="font-semibold">{heading}</h2>
    <ul className={`mt-4 gap-4 ${layout === 'row' ? 'flex overflow-x-auto pb-2' : 'grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))]'}`}>
      {items.map((item) => <li key={`${item.mediaType}-${item.tmdbId}`} data-card-row={cardRow} data-card-id={`${item.mediaType}-${item.tmdbId}`} className={layout === 'row' ? 'w-36 shrink-0' : undefined}><SuggestionCard item={item} findMode={findMode} /></li>)}
    </ul>
  </section>;
}

export function TitleSuggestions({ movieId }: { movieId: string | number }) {
  const suggestions = useTitleSuggestions(movieId);
  const findMode = useFindMode();
  if (suggestions.isLoading) return <span hidden data-row-pending={cardRow} />;
  return <SuggestionsView heading="More like this, not in your library" items={suggestions.data ?? []} findMode={findMode} layout="row" />;
}

/** `name` may come straight from a filter box: it is looked up once typing pauses. */
export function PersonSuggestions({ name }: { name: string }) {
  const person = useDebouncedValue(name.trim());
  const suggestions = usePersonSuggestions(person);
  const findMode = useFindMode();
  if (suggestions.isLoading) return <span hidden data-row-pending={cardRow} />;
  return person ? <div className="mt-8"><SuggestionsView heading={`More with ${person}, not in your library`} items={suggestions.data ?? []} findMode={findMode} layout="grid" /></div> : null;
}
