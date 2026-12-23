import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MovieRepository } from '../repositories/movieRepository.js';
import type { SuggestionService } from '../services/suggestions/suggestionService.js';
import type { UnownedTitleService } from '../services/suggestions/unownedTitleService.js';
import { requireProfile } from './profileContext.js';

const personQuerySchema = z.object({ name: z.string().trim().min(1).max(200) });
const titleParamsSchema = z.object({ mediaType: z.enum(['movie', 'tv']), tmdbId: z.string().regex(/^\d{1,10}$/) });

/** Titles the library does not have. Restricted profiles never get here: the household guard refuses routes it does not list. */
export function registerSuggestionRoutes(app: FastifyInstance, movies: MovieRepository, suggestions: SuggestionService, titles: UnownedTitleService): void {
  app.get('/api/movies/:id/suggestions', async (request, reply) => {
    requireProfile(request);
    const id = Number((request.params as { id: string }).id);
    if (!movies.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    return suggestions.forMovie(id);
  });
  app.get('/api/people/suggestions', async (request, reply) => {
    requireProfile(request);
    const query = personQuerySchema.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: 'Give the name of a person' });
    return suggestions.forPerson(query.data.name);
  });
  app.get('/api/suggestions/:mediaType/:tmdbId', async (request, reply) => {
    requireProfile(request);
    const params = titleParamsSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'Give a movie or tv id' });
    try {
      return await titles.get(params.data.mediaType, params.data.tmdbId) ?? reply.code(404).send({ error: 'TMDb has no details for this title.' });
    } catch (error) {
      request.log.warn(error);
      return reply.code(502).send({ error: "TMDb didn't answer. Try again in a moment." });
    }
  });
}
