import type { FastifyInstance } from 'fastify';
import type { Movie } from '@ottlib/shared';
import type { ScannedVersion } from '../services/scanner/fileIdentity.js';
import type { HouseholdPolicy } from '../services/householdPolicy.js';
import { profileRequired } from '../services/profileError.js';
import { profileToken } from './profileContext.js';
import { isTrustedLoopback } from './loopback.js';
import { hlsRoutes } from './hls.js';
import { embeddedSubtitleRoute } from './embeddedSubtitles.js';
import { frameRoute } from './frames.js';

const publicPaths=new Set(['/api/server-info','/api/auth/status','/api/auth/login','/api/auth/logout',
  '/api/profiles/:id/select','/api/profiles/deselect','/api/profiles/reset-local']);
const media=new Set<string>(['/api/artwork/:id/:kind/:width/:rev','/api/stream/:id','/api/movies/:id/subtitles/:order',
  embeddedSubtitleRoute,frameRoute,hlsRoutes.playlist,hlsRoutes.init,hlsRoutes.segment]);
const byMovie=new Set(['/api/movies/:id','/api/movies/:id/playback','/api/movies/:id/next',
  '/api/movies/:id/progress','/api/movies/:id/watch-state','/api/movies/:id/complete','/api/movies/:id/activity',
  '/api/movies/:id/media-grant','/api/movies/:id/markers',hlsRoutes.session,hlsRoutes.keepalive]);
const scoped=new Set(['/api/profiles/me','/api/capabilities','/api/home','/api/home/rows/:id','/api/catalog',
  '/api/catalog/file/:movieId','/api/search','/api/search/suggest','/api/titles/:id','/api/titles/:id/versions','/api/series/:id',
  '/api/series/:id/seasons/:seasonId','/api/seasons/:id/watch-state','/api/profiles/current/preferences',
  '/api/profiles/current/history','/api/profiles/current/list','/api/profiles/current/list/:id',
  '/api/pairings','/api/pairings/confirm','/api/remote-sessions','/api/remote-sessions/:id',
  '/api/remote-sessions/:id/commands','/api/remote-sessions/commands']);

declare module 'fastify' {
  interface FastifyRequest {
    restricted?:boolean;
    verifiedMedia?:ScannedVersion;
  }
}

export function registerHouseholdGuard(app:FastifyInstance,policy:HouseholdPolicy) {
  const epochs=new WeakMap<object,number>();
  app.addHook('onRequest',async(r,reply)=>{
    const path=r.routeOptions.url;
    if (path==='/api/maintenance/status') {
      policy.refresh();
      r.restricted=policy.active && (!r.profileId || !policy.adultWithPin(r.profileId));
      return;
    }
    if (!path || path==='/*' || publicPaths.has(path) || (path==='/api/profiles' && ['GET','HEAD'].includes(r.method))) return;
    if (!policy.active && !policy.flags.kids) return;
    epochs.set(r,policy.refresh());
    if (!policy.active) return;
    const id=Number((r.params as {id?:string}).id);
    const grant=(r.query as {grant?:unknown}).grant;
    const deny=()=>reply.code(403).send({error:'Unavailable for this profile.'});
    // A stream key alone cannot stand in for either the access session or the profile.
    if (r.streamGrantQuery) return deny();
    if (media.has(path) && typeof grant==='string') {
      const profile=policy.resolve(grant,id);
      if (!profile || (r.profileId && r.profileId!==profile)) return deny();
      r.profileId=profile;
      r.streamGrantQuery='?grant='+grant;
    }
    if (!r.profileId) throw profileRequired();
    r.restricted=policy.restricted(r.profileId);
    if (!r.restricted) {
      if (policy.adultWithPin(r.profileId)) return;
      // A local PIN reset must not open the adult library to LAN clients.
      if (isTrustedLoopback(r) && path==='/api/profiles/:id/pin' && r.profileId===id) return;
      return deny();
    }
    if (scoped.has(path)) return;
    // Downloaded and neighboring files have no verified association with this cut.
    if (path==='/api/movies/:id/subtitles/:order') return deny();
    if (!media.has(path) && !byMovie.has(path)) return deny();
    if (path==='/api/movies/:id' && !['GET','HEAD'].includes(r.method)) return deny();
    if (!Number.isSafeInteger(id) || !policy.allowed(r.profileId,id)) return deny();
    if (media.has(path) || path==='/api/movies/:id/playback' || path==='/api/movies/:id/media-grant' ||
        path===hlsRoutes.keepalive) {
      r.verifiedMedia=await policy.verifiedMedia(id);
      if (!r.verifiedMedia) return deny();
    }
  });
  app.addHook('preHandler',async(r,reply)=>{
    const epoch=epochs.get(r);
    if (epoch!==undefined && epoch!==policy.refresh()) return reply.code(403).send({error:'Policy changed.'});
    if (policy.active && r.routeOptions.url==='/api/profiles/:id/pin' && !(r.body as {pin?:string})?.pin)
      return reply.code(403).send({error:'Keep a PIN while household restrictions are active.'});
  });
  app.addHook('preSerialization',async(r,_reply,payload)=>{
    if (!r.restricted || typeof (payload as Movie)?.filePath!=='string') return payload;
    const movie=payload as Movie;
    return {...movie,filePath:'',rawFilename:'',shelves:[],collection:null,trailerKey:null};
  });
  app.addHook('onSend',async(r,reply,payload)=>{
    const token=profileToken(r);
    if (token && (policy.active || policy.flags.pairing) && reply.statusCode<300 &&
      ['/api/profiles/:id/select','/api/auth/logout'].includes(r.routeOptions.url ?? ''))
      r.profileSessions.deselect(token);
    const epoch=epochs.get(r);
    if (epoch===undefined) return payload;
    if (policy.active || policy.flags.kids) reply.header('Cache-Control','private, no-store');
    // A probe, frame extraction or segment request may have waited for a file that changed.
    if (reply.statusCode>=400) return payload;
    const artwork = r.routeOptions.url === '/api/artwork/:id/:kind/:width/:rev';
    const id = Number((r.params as {id?:string})?.id);
    // CatalogArtwork verifies the file immediately before its final synchronous
    // session and policy checks. Never reopen an async gap after those checks.
    const stale = !artwork && r.verifiedMedia && !await policy.verifiedMedia(id);
    const revoked = artwork && ((r.streamGrantQuery && policy.resolve(r.streamGrantQuery.slice('?grant='.length), id) !== r.profileId) ||
      (token && r.profileSessions.sessionProfile(token) !== r.profileId));
    if (stale || revoked || ((r.verifiedMedia || ['GET','HEAD'].includes(r.method)) && epoch!==policy.refresh())) {
      (payload as {destroy?:()=>void})?.destroy?.();
      reply.code(403).removeHeader('content-length').removeHeader('content-range');
      return null;
    }
    return payload;
  });
}
