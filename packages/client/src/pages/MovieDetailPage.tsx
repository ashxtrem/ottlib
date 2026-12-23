import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { formatRuntime, hiddenDisplayTitle, hideKeyOf, type ManualMatchCandidate } from '@ottlib/shared';
import { MatchCandidateRow } from '../components/MatchCandidateRow';
import { MovieActionButtons } from '../components/MovieActionButtons';
import { MediaInfoPanel } from '../components/MediaInfoPanel';
import { useMatchCandidates, useMovie, useMovieActions, useMovieDuplicates, useNextTitle } from '../hooks/useMovies';
import { useCapabilities } from '../catalog/useCatalog';
import { Displaced } from '../catalog/Review';
import { NextTitlePanel } from '../components/NextTitlePanel';
import { MovieShelfDialog } from '../components/MovieShelfDialog';
import { useShelfActions, useShelves } from '../hooks/useShelves';
import { getTitleOriginShelfId, useBackToLibrary, useBackToLibraryLabel } from '../hooks/useBackToLibrary';
import { useBrowseAnchor } from '../hooks/useBrowseAnchor';
import { NoArtworkCard } from '../components/NoArtworkCard';
import { ErrorState } from '../components/ErrorState';
import { MetadataRefreshDialog } from '../components/MetadataRefreshDialog';
import { useMaintenanceStatus } from '../hooks/useMaintenanceStatus';
import { useMetadataRefresh } from '../hooks/useMetadataRefresh';
import { DelayedSkeleton, SkeletonDetail } from '../components/Skeleton';
import { PosterImage } from '../components/PosterImage';
import { DuplicateCompareDialog } from '../components/DuplicateCompareDialog';
import { SubtitleDialog } from '../components/SubtitleDialog';
import { RecommendationsRow } from '../components/RecommendationsRow';
import { TitleSuggestions } from '../components/Suggestions';
import { useHiddenTitles } from '../hooks/useHiddenTitles';
import { useToast } from '../hooks/useToast';
import { TitleHeading } from '../components/TitleHeading';
import { RatingsStrip } from '../components/RatingsStrip';
import { CastRow } from '../components/CastRow';
import { CollectionRow } from '../components/CollectionRow';
import { RelinkMovie } from '../components/RelinkMovie';
import { TrailerDialog } from '../components/TrailerDialog';


function BrowseFilterChips({ label, values, parameter }: { label: string; values: string[]; parameter: 'genre' | 'actor' }) {
  return <div><h2 className="text-xs font-semibold uppercase tracking-wide text-subtle">{label}</h2><div className="mt-2 flex flex-wrap gap-2">{values.length ? values.map((value) => <Link key={value} to={`/library?${parameter}=${encodeURIComponent(value)}`} className="rounded-full border border-accent-soft-border bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent-soft-foreground hover:bg-accent-soft/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" aria-label={`Browse ${parameter} ${value}`}>{value}</Link>) : <span className="text-sm text-muted">—</span>}</div></div>;
}

export function MovieDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const movie = useMovie(id);
  const { state } = useLocation();
  const canMaintain = useMaintenanceStatus().data?.canMaintain === true;
  const [broken, setBroken] = useState<string[]>([]);
  const duplicates = useMovieDuplicates(id);
  const shelfId = getTitleOriginShelfId(useLocation().state);
  const detailed=useCapabilities().caps?.features.queue===1;
  const collectionEntry=useLocation().state?.intent==='collection';
  const intent=movie.data?.resumePositionMs!=null?'resume':movie.data?.mediaType==='tv'?'series':collectionEntry?'collection':'single';
  const next = useNextTitle(id, shelfId,detailed?intent:undefined);
  const actions = useMovieActions();
  const [override, setOverride] = useState<string>();
  const [manualCandidates, setManualCandidates] = useState<ManualMatchCandidate[] | null>(null);
  const [imdbInput, setImdbInput] = useState('');
  const [shelfManagerOpen, setShelfManagerOpen] = useState(false);
  const [refreshDialogOpen, setRefreshDialogOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [subtitlesOpen, setSubtitlesOpen] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const backdrop = useRef<HTMLImageElement>(null);
  const shelves = useShelves(); const shelfActions = useShelfActions();
  const metadataRefresh = useMetadataRefresh();
  const hiddenTitles = useHiddenTitles(); const { show } = useToast();
  const backToLibrary = useBackToLibrary();
  const backToLibraryLabel = useBackToLibraryLabel();
  // Set when Back returns here from a card (a suggestion or a missing collection part): that card is scrolled to instead.
  const returningToCard = useBrowseAnchor()?.id !== undefined;
  useEffect(() => {
    if (!returningToCard) window.scrollTo({ top: 0, behavior: 'auto' });
    setManualCandidates(null);
    setOverride(undefined);
    setImdbInput("");
    setCompareOpen(false);
  }, [id]);
  useEffect(() => {
    if (!movie.data?.backdropUrl || document.documentElement.classList.contains('reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (backdrop.current) backdrop.current.style.transform = `translate3d(0, ${Math.min(window.scrollY * 0.08, 24)}px, 0) scale(1.03)`;
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update(); window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); if (frame) window.cancelAnimationFrame(frame); };
  }, [movie.data?.backdropUrl]);
  const needsReview = movie.data?.metadataStatus === 'suggested';
  const candidates = useMatchCandidates(id, needsReview && manualCandidates === null);

  if (movie.isLoading) return <DelayedSkeleton><SkeletonDetail /></DelayedSkeleton>;
  if (!movie.data) return <ErrorState resource="title" error={movie.error} retrying={movie.isFetching} onRetry={movie.refetch} />;

  const item = movie.data;
  const baseTitle = item.metadataStatus === 'matched' ? item.title : item.title.replace(/ · S\d+E\d+$/, '');
  const activeTitle = override ?? item.titleOverride ?? baseTitle;
  const compare = duplicates.data?.movies.length ? <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted"><span>{duplicates.data.movies.length} possible match{duplicates.data.movies.length === 1 ? '' : 'es'}</span><button type="button" onClick={() => setCompareOpen(true)} className="rounded-lg border border-border-strong px-3 py-1.5 text-sm font-medium text-foreground hover:bg-surface-raised">Compare</button></div> : null;
  const runtime = formatRuntime(item.runtime, item.mediaInfo?.durationMs);
  const castMembers = item.castMembers.length ? item.castMembers : item.cast.map((name) => ({ name, photoUrl: null }));
  const toggleHidden = () => {
    const name = hiddenDisplayTitle(item.title, item.showKey);
    if (hiddenTitles.isHidden(item)) { hiddenTitles.unhide(hideKeyOf(item)); show(`${name} is visible again.`, 'success'); return; }
    hiddenTitles.hide(item);
    show(`${name} is hidden on this device.`, 'success', { action: { label: 'Undo', onClick: () => hiddenTitles.unhide(hideKeyOf(item)) } });
  };
  const imdbUrl = item.imdbId ? `https://www.imdb.com/title/${item.imdbId}/` : `https://www.imdb.com/find/?q=${encodeURIComponent(`${item.title}${item.year ? ` ${item.year}` : ''}`)}&s=tt`;
  return <section className="space-y-6">
    <button type="button" onClick={backToLibrary} className="text-sm text-accent hover:underline">← {backToLibraryLabel}</button>
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      {item.backdropUrl && !broken.includes(item.backdropUrl) && <div className="h-56 overflow-hidden md:h-80"><img ref={backdrop} onError={() => setBroken(list => [...list, item.backdropUrl!])} src={item.backdropUrl} alt="" className="h-full w-full object-cover opacity-60" style={{ viewTransitionName: 'title-backdrop' }} /></div>}
      <div className="grid gap-6 p-5 md:grid-cols-[220px_minmax(0,1fr)] md:p-8">
        <div className="hidden aspect-[2/3] overflow-hidden md:block rounded-xl bg-surface-raised">
          {item.posterUrl && !broken.includes(item.posterUrl) ? <PosterImage onError={() => setBroken(list => [...list, item.posterUrl!])} src={item.posterUrl} alt={`${item.title} poster`} loading="lazy" decoding="async" className="h-full w-full object-cover" style={{ viewTransitionName: 'poster' }} /> : <NoArtworkCard title={item.title} year={item.year} status={item.metadataStatus} />}
        </div>
        <div className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
          <div><TitleHeading title={item.title} year={item.year} logoUrl={item.logoUrl} /><p className="mt-2 text-sm text-muted">{[runtime, item.metadataSource ?? 'Unmatched'].filter(Boolean).join(' · ')}</p><div className="mt-2"><RatingsStrip ratings={item.ratings} fallback={item.rating} /></div></div>
          {item.missing && <RelinkMovie key={item.id} movie={item} />}
          {item.missing && compare}
          <MovieActionButtons key={item.id} canMaintain={canMaintain} imdbUrl={imdbUrl} movie={item} onManageShelves={() => setShelfManagerOpen(true)} onSubtitles={() => setSubtitlesOpen(true)} onToggleWatched={() => actions.watch.mutate({ id: item.id, watched: !item.watched })} watchPending={actions.watch.isPending} hidden={hiddenTitles.isHidden(item)} onToggleHidden={toggleHidden} onTrailer={() => setTrailerOpen(true)}>
            {!item.missing && compare}
            <div className="mt-4"><MediaInfoPanel mediaInfo={item.mediaInfo} filePath={item.filePath} /></div>
            {canMaintain && <a href="#match-tools" className="mt-3 inline-block text-sm text-accent underline">Fix match or refresh metadata</a>}
          </MovieActionButtons>
          <Displaced id={item.id}/>
          {next.data?.target && <NextTitlePanel current={item} next={next.data.target} shelfId={shelfId}
            decision={next.data} intent={detailed?intent:undefined}
            recheck={async ()=>{const result=await next.refetch();return result.isError?undefined:result.data;}}/>}
          {!next.data?.target && next.data?.gap && <p>The next episode or file is missing.</p>}
          {item.overview && <p className="max-w-3xl leading-7 text-foreground/90">{item.overview}</p>}
          <BrowseFilterChips label="Genres" values={item.genres} parameter="genre" />
        </div>
      </div>
    </div>
    {!!castMembers.length && <CastRow members={castMembers} />}
    {id && <CollectionRow movieId={id} />}
    {id && <RecommendationsRow movieId={id} />}
    {id && <TitleSuggestions movieId={id} />}
    {canMaintain && <><form id="match-tools" className="scroll-mt-28 rounded-xl border border-border bg-surface p-5" onSubmit={(event) => { event.preventDefault(); actions.titleOverride.mutate({ id: item.id, titleOverride: activeTitle.trim() || null }); }}>
      <h2 className="font-semibold">Fix this match</h2>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <input aria-label="Title override" value={activeTitle} onChange={(event) => { setOverride(event.target.value); setManualCandidates(null); }} className="flex-1 rounded-lg border border-border bg-field px-3 py-2" />
        <button disabled={actions.titleOverride.isPending} className="rounded-lg border border-border-strong px-4 py-2 hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-60">{actions.titleOverride.isPending ? 'Saving…' : 'Save title'}</button>
        <button type="button" onClick={() => actions.rematch.mutate({ id: item.id, title: activeTitle }, { onSuccess: setManualCandidates })} disabled={actions.rematch.isPending} className="rounded-lg bg-accent px-4 py-2 font-medium text-accent-foreground hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60">{actions.rematch.isPending ? 'Searching…' : 'Find matches'}</button>
      </div>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row">
        <input aria-label="IMDb URL or ID" value={imdbInput} onChange={(event) => setImdbInput(event.target.value)} placeholder="Paste an IMDb URL or ID (e.g. tt1375666)" className="flex-1 rounded-lg border border-border bg-field px-3 py-2 placeholder:text-subtle" />
        <button type="button" onClick={() => actions.lookupImdb.mutate({ id: item.id, imdbId: imdbInput }, { onSuccess: () => setManualCandidates(null) })} disabled={actions.lookupImdb.isPending || !imdbInput.trim()} className="rounded-lg border border-border-strong px-4 py-2 hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-60">{actions.lookupImdb.isPending ? 'Looking up…' : 'Fetch from IMDb'}</button>
      </div>
      <div className="mt-4 border-t border-border pt-4"><p className="text-sm text-muted">Refreshes this title's automatic metadata and artwork. Your saved title override is kept.</p><button type="button" onClick={() => setRefreshDialogOpen(true)} disabled={metadataRefresh.status.data?.status === 'running'} className="mt-3 rounded-lg border border-warning-border px-4 py-2 text-sm font-medium text-warning hover:bg-warning-border/15 disabled:cursor-not-allowed disabled:opacity-60">Refresh metadata</button></div>
    </form>
    {(needsReview || manualCandidates !== null) && <div className="rounded-xl border border-warning-border/50 bg-surface p-5">
      <h2 className="font-semibold text-warning">{manualCandidates !== null ? 'Match results — pick one' : 'Suggested matches — pick one'}</h2>
      <p className="mt-1 text-sm text-muted">Accept a suggestion to replace this title's metadata and artwork. Fields the provider doesn't have will stay blank.</p>
      {manualCandidates === null && candidates.isLoading && <p className="mt-3 text-sm text-muted">Loading suggestions…</p>}
      {manualCandidates !== null && manualCandidates.length === 0 && <p className="mt-3 text-sm text-muted">No candidates found. Try adjusting the title above and searching again.</p>}
      {manualCandidates === null && candidates.data && candidates.data.length === 0 && <p className="mt-3 text-sm text-muted">No candidates found. Try adjusting the title above and searching again.</p>}
      <ul className="mt-3 space-y-2">
        {manualCandidates?.map((candidate) => <MatchCandidateRow key={`${candidate.provider}-${candidate.providerId}-${candidate.mediaType}`} candidate={candidate} rawFilename={item.rawFilename} pending={actions.acceptManualCandidate.isPending}
          onAccept={(season, episode) => actions.acceptManualCandidate.mutate({ id: item.id, candidate, season, episode }, { onSuccess: () => setManualCandidates(null) })} />)}
        {manualCandidates === null && candidates.data?.map((candidate) => <MatchCandidateRow key={candidate.id} candidate={candidate} rawFilename={item.rawFilename} pending={actions.acceptCandidate.isPending}
          onAccept={(season, episode) => actions.acceptCandidate.mutate({ id: item.id, candidateId: candidate.id, season, episode })} />)}
      </ul>
      {manualCandidates === null && candidates.data && candidates.data.length > 0 && <button type="button" onClick={() => actions.rejectCandidates.mutate(item.id)} disabled={actions.rejectCandidates.isPending} className="mt-3 text-sm text-muted hover:text-foreground hover:underline">None of these</button>}
    </div>}
    <MovieShelfDialog open={shelfManagerOpen} movie={item} shelves={shelves.data ?? []} saving={shelfActions.updateMovieShelves.isPending} onClose={() => setShelfManagerOpen(false)} onSave={({ shelfIds, newShelfName }) => shelfActions.updateMovieShelves.mutate({ movieId: item.id, shelfIds, newShelfName }, { onSuccess: () => setShelfManagerOpen(false) })} />
    <MetadataRefreshDialog open={refreshDialogOpen} title="Refresh title metadata" count={1} running={metadataRefresh.start.isPending} onClose={() => setRefreshDialogOpen(false)} onConfirm={() => metadataRefresh.start.mutate([item.id], { onSuccess: () => setRefreshDialogOpen(false) })} />
    </>}
    <DuplicateCompareDialog open={compareOpen} onClose={() => setCompareOpen(false)} primary={item} duplicates={duplicates.data?.movies ?? []} deletableIds={duplicates.isSuccess && !duplicates.isFetching ? duplicates.data.deletableIds : []} onDeleted={(deletedId, survivorId) => { if (deletedId === item.id) { setCompareOpen(false); navigate(`/movie/${survivorId}`, { replace: true, state }); } }} />
    {canMaintain && subtitlesOpen && <SubtitleDialog key={item.id} movie={item} onClose={() => setSubtitlesOpen(false)} />}
    {item.trailerKey && <TrailerDialog trailerKey={item.trailerKey} title={item.title} open={trailerOpen} onClose={() => setTrailerOpen(false)} />}
  </section>;
}
