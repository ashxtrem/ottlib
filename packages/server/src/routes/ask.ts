import { Readable } from 'node:stream';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { deviceIdSchema, PROFILE_SESSION_HEADER } from '@ottlib/shared';
import {
  askFeedbackSchema, askMemoryUpdateSchema, askPreferencesSchema, askProviderIdSchema,
  askResetSchema, askSettingsSchema, askStartSchema
} from '@ottlib/shared/ask';
import type { AskModule } from '../askModule.js';
import { AskError, accessDenied } from '../services/ask/errors.js';
import { ProfileError, profileRequired } from '../services/profileError.js';
import { viewerOf } from './viewer.js';
import { sessionToken } from './sessionCookie.js';
import { profileToken, sendProfileError } from './profileContext.js';
import { canMaintain } from './maintenanceGuard.js';

const runPath = z.object({ runId: z.string().uuid() }).strict();
const historyPath = z.object({ id: z.string().uuid() }).strict();
const providerPath = z.object({ provider: askProviderIdSchema }).strict();
const cursor = z.object({ after: z.string().regex(/^(0|[1-9]\d{0,8})$/).default('0') }).strict();
const patch = askPreferencesSchema.partial().refine(value => Object.keys(value).length > 0);
const empty = z.object({}).strict().optional();

export function registerAsk(app: FastifyInstance, { access, config, memory, runs }: AskModule, localOnly: boolean) {
  const viewer = (request: FastifyRequest, admin = false) => {
    if (request.headers[PROFILE_SESSION_HEADER] !== undefined && !profileToken(request)) throw profileRequired();
    return access.bind({ ...viewerOf(request), localOnly, canMaintain: canMaintain(request, localOnly) },
      profileToken(request), sessionToken(request), admin);
  };

  app.addHook('onSend', async (request, reply, payload) => {
    const route = request.routeOptions.url;
    if (reply.statusCode < 300 && route && ['/api/profiles/:id/select', '/api/profiles/deselect', '/api/auth/logout'].includes(route)) {
      const id = deviceIdSchema.safeParse(request.headers['x-device-id']);
      runs.switchDevice(id.success ? id.data : null, request.profileId);
      runs.revalidate();
    }
    return payload;
  });
  app.addHook('preClose', async () => { config.close(); await runs.close(); });

  app.register(async api => {
    api.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      if (request.routeOptions.url !== '/api/ask/runs/:runId/events') empty.parse(request.query);
    });
    api.setErrorHandler((error, _request, reply) => {
      if (error instanceof ProfileError) return sendProfileError(reply, error);
      if (error instanceof AskError) return reply.code(error.status).send({ error: error.code, message: error.message });
      return reply.code(400).send({ error: 'INVALID_REQUEST', message: 'Check the submitted fields and try again.' });
    });

    api.get('/settings', async request => {
      const admin = viewer(request, true);
      const response = await config.inventory();
      if (!admin.live()) throw accessDenied();
      return response;
    });
    api.put('/settings', async request => {
      const admin = viewer(request, true);
      const result = await config.save(askSettingsSchema.parse(request.body), admin.live);
      runs.revalidate();
      if (!admin.live()) throw accessDenied();
      return result;
    });
    api.post('/providers/:provider/probe', async request => {
      const admin = viewer(request, true);
      empty.parse(request.body);
      const result = await config.probe(providerPath.parse(request.params).provider);
      if (!admin.live()) throw accessDenied();
      return result;
    });

    api.get('/status', async request => {
      const current = viewer(request);
      const status = await config.status();
      if (!current.live()) throw accessDenied();
      return status;
    });
    api.post('/runs', { bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
      const run = runs.start(viewer(request), askStartSchema.parse(request.body));
      return reply.code(202).send(run);
    });
    api.get('/runs/:runId/events', { exposeHeadRoute: false }, async (request, reply) => {
      const listener = new AbortController();
      const stream = runs.open(viewer(request), runPath.parse(request.params).runId,
        Number(cursor.parse(request.query).after), listener.signal);
      const body = Readable.from(stream, { objectMode: false, highWaterMark: 1 });
      reply.raw.once('close', () => { listener.abort(); body.destroy(); });
      return reply.type('application/x-ndjson; charset=utf-8').header('X-Accel-Buffering', 'no').send(body);
    });
    api.delete('/runs/:runId', async (request, reply) => {
      empty.parse(request.body);
      runs.stop(viewer(request), runPath.parse(request.params).runId);
      return reply.code(204).send();
    });

    api.get('/memory', async request => memory.memory(viewer(request).scope.profileId));
    api.put('/memory', async request => memory.edit(viewer(request).scope.profileId, askMemoryUpdateSchema.parse(request.body)));
    api.delete('/memory', async (request, reply) => {
      empty.parse(request.body);
      const profile = viewer(request).scope.profileId;
      memory.edit(profile);
      runs.invalidate(profile);
      return reply.code(204).send();
    });
    api.get('/preferences', async request => memory.preferences(viewer(request).scope.profileId));
    api.patch('/preferences', async request => {
      const profile = viewer(request).scope.profileId;
      const result = memory.preferences(profile, patch.parse(request.body));
      runs.invalidate(profile);
      return result;
    });
    api.get('/history', async request => memory.history(viewer(request).scope.profileId));
    api.get('/history/:id', async request => runs.historyDetail(viewer(request), historyPath.parse(request.params).id));
    for (const path of ['/history', '/history/:id']) {
      api.delete(path, async (request, reply) => {
        empty.parse(request.body);
        const profile = viewer(request).scope.profileId;
        memory.remove(profile, path.endsWith(':id') ? historyPath.parse(request.params).id : undefined);
        runs.invalidate(profile);
        return reply.code(204).send();
      });
    }
    api.put('/feedback', async (request, reply) => {
      await runs.feedback(viewer(request), askFeedbackSchema.parse(request.body));
      return reply.code(204).send();
    });
    api.post('/reset', async (request, reply) => {
      const profile = viewer(request).scope.profileId;
      askResetSchema.parse(request.body);
      runs.invalidate(profile);
      memory.reset(profile);
      return reply.code(204).send();
    });
  }, { prefix: '/api/ask' });
}
