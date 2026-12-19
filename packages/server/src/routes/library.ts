import type { FastifyInstance } from 'fastify';
import { confirmRelinkSchema, deleteCopySchema, acceptCandidateSchema, acceptManualCandidateSchema, imdbLookupSchema, metadataRefreshSchema, moviePatchSchema, rematchSchema, watchStateSchema } from '@ottlib/shared';
import { MetadataMatchService } from '../services/metadataMatchService.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { PlaybackProgressService } from '../services/playbackProgressService.js';
import { LibraryService } from '../services/libraryService.js';
import { LibraryDeletionService } from '../services/libraryDeletionService.js';
import { LibraryRelinkService } from '../services/libraryRelinkService.js';
import { requireProfile } from './profileContext.js';
import { viewerOf } from './viewer.js';

function minRating(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const rating = Number(value); return Number.isFinite(rating) && rating >= 0 && rating <= 10 ? rating : undefined;
}
function collectionId(value: string | undefined): number | undefined {
  const parsed = Number(value); return value !== undefined && Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
function limit(value: string | undefined): number {
  const parsed = Number(value); return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 100) : 48;
}

export function registerLibraryRoutes(app: FastifyInstance, movies: MovieRepository, progress: PlaybackProgressService, matcher: MetadataMatchService, library: LibraryService, deletion: LibraryDeletionService): void {
  const relink = new LibraryRelinkService(movies);
  app.get('/api/movies', async (request) => {
    const query = request.query as { search?: string; watched?: string; availability?: string; mediaType?: string; sort?: string; genre?: string; actor?: string; quality?: string; audioLanguage?: string; minRating?: string; needsReview?: string; collection?: string; cursor?: string; limit?: string };
    const availability = query.availability === 'available' || query.availability === 'unavailable' ? query.availability : undefined;
    const mediaType = query.mediaType === 'movie' || query.mediaType === 'tv' ? query.mediaType : undefined;
    return library.listSummaries(requireProfile(request), { search: query.search, watched: query.watched === undefined ? undefined : query.watched === 'true', availability, mediaType, sort: query.sort, genre: query.genre, actor: query.actor, quality: query.quality, audioLanguage: query.audioLanguage, minRating: minRating(query.minRating), needsReview: query.needsReview === 'true', collection: collectionId(query.collection), cursor: query.cursor, limit: limit(query.limit) });
  });
  app.get('/api/movies/filter-options', async () => movies.listFilterOptions());
  app.get('/api/movies/backfill-auto-accept', async () => ({ eligible: matcher.countAutoAcceptableSuggestions() }));
  app.get('/api/movies/backfill-auto-accept/status', async () => matcher.backfillAutoAcceptStatus());
  app.post('/api/movies/backfill-auto-accept', async () => matcher.startBackfillAutoAccept());
  app.get('/api/movies/metadata-refresh/status', async () => matcher.metadataRefreshStatus());
  app.post('/api/movies/metadata-refresh', async (request, reply) => {
    const { movieIds } = metadataRefreshSchema.parse(request.body ?? {});
    if (movieIds && !movies.hasAll(movieIds)) return reply.code(404).send({ error: 'One or more titles were not found' });
    const run = movieIds ? matcher.startSelectedMetadataRefresh(movieIds) : matcher.startMetadataRefresh();
    return run ?? reply.code(409).send({ error: 'Another metadata refresh is running. Try again when it finishes.' });
  });
  app.get('/api/movies/:id', async (request, reply) => {
    const movie = library.get(Number((request.params as any).id), requireProfile(request)); if (!movie) return reply.code(404).send({ error: 'Movie not found' }); return movie;
  });
  app.patch('/api/movies/:id', async (request, reply) => {
    const id = Number((request.params as any).id); const profileId = requireProfile(request); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    movies.updateTitleOverride(id, moviePatchSchema.parse(request.body).titleOverride); return library.get(id, profileId);
  });
  app.put('/api/movies/:id/watch-state', async (request, reply) => {
    const id = Number((request.params as any).id); const viewer = viewerOf(request);
    if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' }); progress.setWatched(id, viewer, watchStateSchema.parse(request.body).watched); return library.get(id, viewer.profileId);
  });
  app.post('/api/movies/:id/rematch', async (request, reply) => {
    const id = Number((request.params as any).id); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const { title } = rematchSchema.parse(request.body ?? {});
    return matcher.findManualCandidates(id, title);
  });
  app.get('/api/movies/:id/candidates', async (request, reply) => {
    const id = Number((request.params as any).id); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    return movies.getCandidates(id);
  });
  app.get('/api/movies/:id/duplicates', async (request, reply) => {
    const id = Number((request.params as any).id); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const copies = library.listDuplicates(id, requireProfile(request));
    const eligible = copies.length ? await deletion.eligibleCopies([id, ...copies.map((copy) => copy.id)]) : new Map<number, number[]>();
    if ((request.query as { comparison?: string }).comparison === 'details') {
      return { movies: copies, deletableIds: [...eligible.keys()] };
    }
    const counterparts = new Set(eligible.get(id));
    return copies.filter((copy) => counterparts.has(copy.id));
  });
  app.get('/api/movies/:id/relink', async (request) => relink.candidate(Number((request.params as any).id)));
  app.post('/api/movies/:id/relink', async (request, reply) => {
    const id = Number((request.params as any).id);
    const input = confirmRelinkSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: 'Confirm the new file path to relink this title.' });
    const profileId = requireProfile(request);
    if (!relink.confirm(id, input.data.path)) return reply.code(409).send({ error: 'The move could no longer be verified. Scan your library and try again.' });
    return library.get(id, profileId);
  });
  app.delete('/api/movies/:id/file', async (request, reply) => {
    const details = (request.query as { comparison?: string }).comparison === 'details';
    if ((details || request.body !== undefined) && !deleteCopySchema.safeParse(request.body).success)
      return reply.code(400).send({ error: 'Confirm deletion of this copy.' });
    const result = await deletion.deleteCopy(Number((request.params as any).id));
    if (!result.ok) return reply.code(result.status).send({ error: result.error });
    return details ? { survivorId: result.survivorId } : reply.code(204).send();
  });
  app.post('/api/movies/:id/candidates/:candidateId/accept', async (request, reply) => {
    const id = Number((request.params as any).id); const profileId = requireProfile(request); const candidateId = Number((request.params as any).candidateId);
    if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const result = await matcher.accept(id, candidateId, acceptCandidateSchema.parse(request.body ?? {}));
    if (result === 'not-found') return reply.code(404).send({ error: 'Candidate not found' });
    if (result === 'needs-episode') return reply.code(400).send({ error: 'This is a TV show — provide a season and episode number' });
    return library.get(id, profileId);
  });
  app.post('/api/movies/:id/manual-candidates/accept', async (request, reply) => {
    const id = Number((request.params as any).id); const profileId = requireProfile(request); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const { candidate, season, episode } = acceptManualCandidateSchema.parse(request.body ?? {});
    const result = await matcher.acceptManualCandidate(id, candidate, { season, episode });
    if (result === 'not-found') return reply.code(404).send({ error: 'Candidate not found' });
    if (result === 'needs-episode') return reply.code(400).send({ error: 'This is a TV show — provide a season and episode number' });
    return library.get(id, profileId);
  });
  app.post('/api/movies/:id/candidates/reject', async (request, reply) => {
    const id = Number((request.params as any).id); const profileId = requireProfile(request); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    matcher.reject(id); return library.get(id, profileId);
  });
  app.post('/api/movies/:id/candidates/from-imdb', async (request, reply) => {
    const id = Number((request.params as any).id); const profileId = requireProfile(request); if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const result = await matcher.suggestFromImdb(id, imdbLookupSchema.parse(request.body).imdbId);
    if (result === 'invalid-id') return reply.code(400).send({ error: 'Enter a valid IMDb URL or ID (e.g. tt1375666)' });
    if (result === 'not-found') return reply.code(404).send({ error: 'No provider could find that IMDb title' });
    return library.get(id, profileId);
  });
}
