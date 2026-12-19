import type { FastifyInstance } from 'fastify';
import { AccessPinService } from '../services/accessPinService.js';
import { embeddedSubtitleRoute } from './embeddedSubtitles.js';
import { frameRoute } from './frames.js';
import { hlsRoutes } from './hls.js';
import { sessionToken } from './sessionCookie.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Query string presented by a grant-only client and verified by the access PIN guard. */
    streamGrantQuery?: string;
  }
}

/**
 * Routes that answer without signing in: discovery/compatibility probing, the sign-in itself, and the PIN reset
 * (which only answers loopback requests, so a forgotten access PIN can be cleared on the server machine).
 */
const publicRoutes = new Set(['/api/server-info', '/api/auth/status', '/api/auth/login', '/api/profiles/reset-local', '/api/maintenance/status']);
/** Routes an external player may open with the per-movie `?key=` from the playback source instead of a session. */
const streamKeyRoutes = new Set<string>([
  '/api/stream/:id', '/api/stream/:id/playlist.m3u', '/api/movies/:id/subtitles/:order', embeddedSubtitleRoute, frameRoute, hlsRoutes.playlist, hlsRoutes.init, hlsRoutes.segment
]);

/**
 * When an access PIN is set, every API and media route needs a session. Matching is on the route pattern Fastify
 * resolved, not the raw URL, so encoded or oddly-spelled paths cannot slip past. The web app's own files stay
 * public so its sign-in screen can load.
 */
export function registerAuthGuard(app: FastifyInstance, pins: AccessPinService): void {
  app.decorateRequest('streamGrantQuery', undefined);
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url;
    if (route === undefined || route === '/*' || publicRoutes.has(route)) return;
    const acceptsGrant = streamKeyRoutes.has(route);
    if ((acceptsGrant || route === '/api/movies/:id/playback') && pins.enabled()) reply.header('cache-control', 'no-store');
    if (pins.isAuthenticated(sessionToken(request))) return;
    if (acceptsGrant) {
      const id = Number((request.params as { id?: string }).id); const key = (request.query as { key?: unknown }).key;
      if (typeof key === 'string' && pins.verifyStreamKey(id, key)) {
        request.streamGrantQuery = `?key=${key}`;
        return;
      }
    }
    return reply.code(401).send({ error: 'Enter the access PIN to continue.' });
  });
}
