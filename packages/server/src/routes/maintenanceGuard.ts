import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { MaintenanceStatus } from '@ottlib/shared';
import { isTrustedLoopback } from './loopback.js';

const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
const maintenanceReadRoutes = new Set(['/api/movies/:id/relink']);
const viewerWrites = new Set([
  'POST /api/ask/runs',
  'DELETE /api/ask/runs/:runId',
  'PUT /api/ask/memory',
  'DELETE /api/ask/memory',
  'PATCH /api/ask/preferences',
  'DELETE /api/ask/history',
  'DELETE /api/ask/history/:id',
  'PUT /api/ask/feedback',
  'POST /api/ask/reset',
  'POST /api/movies/:id/media-grant',
  'DELETE /api/profiles/current/history',
  'PUT /api/movies/:id/activity',
  'POST /api/pairings',
  'POST /api/pairings/confirm',
  'DELETE /api/remote-sessions/:id',
  'POST /api/remote-sessions/:id/commands',
  'POST /api/movies/:id/displaced-state',
  'PUT /api/seasons/:id/watch-state',
  'PUT /api/profiles/current/list/:id',
  'DELETE /api/profiles/current/list/:id',
  'PATCH /api/profiles/current/preferences',
  'POST /api/profiles/current/filters',
  'PATCH /api/profiles/current/filters/:id',
  'DELETE /api/profiles/current/filters/:id',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/profiles/:id/select',
  'POST /api/profiles/deselect',
  'POST /api/profiles/reset-local', // The route has its own, stricter reset checks.
  'PATCH /api/profiles/:id', // The route checks cross-profile operations.
  'PUT /api/profiles/:id/pin',
  'PUT /api/profiles/current/auto-skip',
  'PUT /api/movies/:id/watch-state',
  'PUT /api/movies/:id/auto-skip',
  'PUT /api/movies/:id/progress',
  'DELETE /api/movies/:id/progress',
  'POST /api/movies/:id/complete',
  'POST /api/movies/:id/plays',
  'POST /api/hides',
  'DELETE /api/hides',
  'POST /api/hides/import',
  'DELETE /api/hls/:id/:sessionId',
  'POST /api/hls/:id/:sessionId/keepalive',
  'POST /api/movies/:id/subtitles/search',
  'POST /api/torrents/search',
  'DELETE /api/torrents/search/:searchId',
]);

export const maintenanceDenied = { error: 'Library maintenance is only available on the server machine. Open OttLib at localhost.' };

export function canMaintain(request: FastifyRequest, localOnly: boolean): boolean {
  return !request.restricted && (!localOnly || isTrustedLoopback(request));
}

/** Shared mutations require a direct local connection when enabled, regardless of profile. */
export function registerMaintenanceGuard(app: FastifyInstance, localOnly: boolean): void {
  app.get('/api/maintenance/status', async (request, reply): Promise<MaintenanceStatus> => {
    reply.header('cache-control', 'no-store');
    return { localOnly, canMaintain: canMaintain(request, localOnly) };
  });
  if (!localOnly) return;

  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url;
    if (!route?.startsWith('/api/')) return;
    if (readMethods.has(request.method) && !maintenanceReadRoutes.has(route)) return;
    if (viewerWrites.has(request.method + ' ' + route) || canMaintain(request, localOnly)) return;
    return reply.code(403).send(maintenanceDenied);
  });
}
