import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MovieRepository } from '../repositories/movieRepository.js';
import type { SuggestionService } from '../services/suggestions/suggestionService.js';
import { requireProfile } from './profileContext.js';

const personQuerySchema = z.object({ name: z.string().trim().min(1).max(200) });

/** Titles the library does not have. Restricted profiles never get here: the household guard refuses routes it does not list. */
export function registerSuggestionRoutes(app: FastifyInstance, movies: MovieRepository, suggestions: SuggestionService): void {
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
}
