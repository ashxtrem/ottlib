import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { formatRuntime, type FindMode, type UnownedTitle } from '@ottlib/shared';
import { CastRow } from '../components/CastRow';
import { FindButton } from '../components/FindButton';
import { NoArtworkCard } from '../components/NoArtworkCard';
import { PosterImage } from '../components/PosterImage';
import { RatingsStrip } from '../components/RatingsStrip';
import { DelayedSkeleton, SkeletonDetail } from '../components/Skeleton';
import { TitleHeading } from '../components/TitleHeading';
import { TrailerDialog } from '../components/TrailerDialog';
import { focusRing, pressable } from '../components/interactionStyles';
import { useFindMode } from '../hooks/useFindMode';
import { useUnownedTitle } from '../hooks/useSuggestions';
import { previewFromState, type TitlePreview } from '../utils/titlePreview';
import { useAskAccess } from '../ask/context';

const secondaryButton = `rounded-lg border border-border-strong px-4 py-2 text-sm hover:bg-surface-raised ${pressable} ${focusRing}`;

type UnownedTitleViewProps = {
  /** The card that opened the page; the details replace it once they are in. */
  title: TitlePreview;
  details?: UnownedTitle;
  /** Why the details are missing, when loading them failed. */
  problem?: string;
  findMode: FindMode;
  onRetry: () => void;
};

/** A title the library does not have: what a title page shows, with Find where Play would be. Find works from the card alone, so it never waits for the details. */
export function UnownedTitleView({ title, details, problem, findMode, onRetry }: UnownedTitleViewProps) {
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const shown = details ?? title;
  const facts = [title.mediaType === 'tv' ? 'TV show' : null, formatRuntime(details?.runtime), details?.directors.length ? `Directed by ${details.directors.join(', ')}` : null];
  return <div className="space-y-6">
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      {details?.backdropUrl && !broken && <div className="h-56 overflow-hidden md:h-80"><img onError={() => setBroken(true)} src={details.backdropUrl} alt="" className="h-full w-full object-cover opacity-60" /></div>}
      <div className="grid gap-6 p-5 md:grid-cols-[220px_minmax(0,1fr)] md:p-8">
        <div className="hidden aspect-[2/3] overflow-hidden rounded-xl bg-surface-raised md:block">
          {shown.posterUrl ? <PosterImage src={shown.posterUrl} alt={`${shown.title} poster`} decoding="async" className="h-full w-full object-cover" /> : <NoArtworkCard title={shown.title} year={shown.year} status="matched" />}
        </div>
        <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
          <div>
            <p className="mb-3 w-fit rounded-full border border-border-strong px-2.5 py-1 text-xs font-medium text-muted">Not in your library</p>
            <TitleHeading title={shown.title} year={shown.year} logoUrl={details?.logoUrl ?? null} />
            <p className="mt-2 text-sm text-muted">{facts.filter(Boolean).join(' · ')}</p>
            {details && <div className="mt-2"><RatingsStrip ratings={details.ratings} fallback={details.rating} /></div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FindButton mode={findMode} query={{ title: shown.title, year: shown.year, imdbId: details?.imdbId, mediaType: title.mediaType }} label={findMode === 'hashlark' ? 'Find in Hashlark' : 'Find'}
              className={`inline-flex rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground hover:bg-accent-hover ${pressable} ${focusRing}`} />
            {details?.trailerKey && <button type="button" onClick={() => setTrailerOpen(true)} className={secondaryButton}>Trailer</button>}
            {details?.imdbId && <a href={`https://www.imdb.com/title/${details.imdbId}/`} target="_blank" rel="noopener noreferrer" className={secondaryButton}>IMDb</a>}
          </div>
          {!details && (problem
            ? <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted"><span>{problem}</span><button type="button" onClick={onRetry} className={secondaryButton}>Try again</button></div>
            : <p role="status" className="text-sm text-muted">Loading details…</p>)}
          {details && <p className="max-w-3xl leading-7 text-foreground/90">{details.overview ?? 'No description available.'}</p>}
          {!!details?.genres.length && <ul aria-label="Genres" className="flex flex-wrap gap-2">{details.genres.map((genre) => <li key={genre} className="rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted">{genre}</li>)}</ul>}
        </div>
      </div>
    </div>
    {!!details?.cast.length && <CastRow members={details.cast} />}
    {details?.trailerKey && <TrailerDialog trailerKey={details.trailerKey} title={details.title} open={trailerOpen} onClose={() => setTrailerOpen(false)} />}
  </div>;
}

/** `/suggested/:mediaType/:tmdbId`: read about a suggested title or a missing collection part before sending it to Find. */
export function UnownedTitlePage() {
  const { mediaType, tmdbId } = useParams();
  const navigate = useNavigate();
  const { state, pathname } = useLocation();
  const anchor = useAskAccess()?.session.anchor;
  const askPreview = anchor?.path === pathname && anchor.pick.kind === 'discover' ? anchor.pick.suggestion : undefined;
  const query = useUnownedTitle(mediaType, tmdbId);
  const findMode = useFindMode();
  const title = query.data ?? askPreview ?? previewFromState(state, mediaType, tmdbId);
  const problem = query.isFetching ? undefined : query.error?.message;
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'auto' }); }, [mediaType, tmdbId]);
  return <section className="space-y-6">
    <button type="button" onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate('/')} className={`rounded-md text-sm text-accent hover:underline ${focusRing}`}>← Back</button>
    {title
      ? <UnownedTitleView key={`${mediaType}-${tmdbId}`} title={title} details={query.data} problem={problem} findMode={findMode} onRetry={() => void query.refetch()} />
      : problem
        ? <div role="alert" className="rounded-xl border border-error-border bg-error-soft/30 p-6 text-center"><h1 className="text-xl font-semibold">Details unavailable</h1><p className="mt-2 text-sm text-muted">{problem}</p><button type="button" onClick={() => void query.refetch()} className={`mt-5 ${secondaryButton}`}>Try again</button></div>
        : <DelayedSkeleton><SkeletonDetail /></DelayedSkeleton>}
  </section>;
}
