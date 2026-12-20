import { queueQuerySchema } from '@ottlib/shared/catalog';
import type { FastifyInstance } from 'fastify';
import { playbackOrderSchema } from '@ottlib/shared';
import { z } from 'zod';
import { NextPlaybackService } from '../services/nextPlaybackService.js';
import { PlaybackProgressService } from '../services/playbackProgressService.js';
import { LibraryService } from '../services/libraryService.js';
import { viewerOf } from './viewer.js';

const querySchema = z.object({ shelfId: z.coerce.number().int().positive().optional() });
const completionSchema = z.object({ order: playbackOrderSchema.optional() });
const paramsSchema = z.object({ id: z.coerce.number().int().positive() });

export function registerNextPlaybackRoutes(app: FastifyInstance, next: NextPlaybackService, progress: PlaybackProgressService, library: LibraryService): void {
  app.get('/api/movies/:id/next', async (request, reply) => {
    const { profileId } = viewerOf(request);
    const { id } = paramsSchema.parse(request.params);
    const { shelfId } = querySchema.parse(request.query);
    if (!library.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const query = z.object({decision:z.literal('details').optional(),generation:z.string().uuid().optional()}).parse(request.query);
    if (query.decision) {
      reply.header('Cache-Control','no-store');
      const {intent} = queueQuerySchema.parse(request.query);
      await next.drainProjection();
      const context = query.generation || !intent ? progress.decisionContext(id,profileId,query.generation) : next.capture(id,profileId,intent,shelfId);
      if (!context && query.generation) return reply.code(409).send({error:'PLAYBACK_SUPERSEDED'});
      const decision = next.decide(id,profileId,context ?? {intent:'single'});
      return {...decision,target:decision.target ? library.get(decision.target.id,profileId) ?? null : null};
    }
    const movie = next.next(id, profileId, shelfId);
    return movie ? library.get(movie.id, profileId) : null;
  });
  app.post('/api/movies/:id/complete', async (request, reply) => {
    const viewer = viewerOf(request);
    const { id } = paramsSchema.parse(request.params);
    const { shelfId } = querySchema.parse(request.query);
    if (!library.get(id)) return reply.code(404).send({ error: 'Movie not found' });
    const { order } = completionSchema.parse(request.body ?? {});
    if (order) await progress.prepareDecision(id,viewer.profileId);
    if (!progress.complete(id, viewer, shelfId, order)) {
      return reply.code(409).send({ error: 'PLAYBACK_SUPERSEDED', message: 'A newer playback session replaced this save.' });
    }
    return library.get(id, viewer.profileId);
  });
}
