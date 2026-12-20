import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CatalogIdentity } from '../services/catalogIdentity.js';
import { recoverStateSchema, identitySchema, browseQuerySchema, preferencesSchema, filterInputSchema, seasonWatchSchema } from '@ottlib/shared/catalog';
import { CatalogError, type CatalogService } from '../services/catalogService.js';
import type { CatalogArtwork } from '../services/catalogArtwork.js';
import { profileToken } from './profileContext.js';
import { sessionToken } from './sessionCookie.js';
import { viewerOf } from './viewer.js';
import { canMaintain } from './maintenanceGuard.js';

const params=z.object({id:z.string().min(1).max(100)});
const id=(request:FastifyRequest)=>params.parse(request.params).id;
const query=(request:FastifyRequest)=>browseQuerySchema.parse(request.query);

export function registerCatalogRoutes(server:FastifyInstance,catalog:CatalogService,art:CatalogArtwork,localOnly:boolean,identity:CatalogIdentity,enabled:boolean) {
  server.register(async app=>{
    const scope=(r:FastifyRequest)=>({...viewerOf(r),localOnly,canMaintain:!r.restricted && canMaintain(r,localOnly)});
    app.setErrorHandler((error,_request,reply)=>{
      if (error instanceof CatalogError) return reply.code(error.status).send({error:error.message,restart:error.message==='REVISION_CONFLICT'});
      throw error;
    });
    app.addHook('preHandler',async(request,reply)=>{
      reply.header('Cache-Control','private, no-store');
      viewerOf(request);
      if (!['/api/capabilities','/api/artwork/:id/:kind/:width/:rev'].includes(request.routeOptions.url ?? '')) await catalog.drainProjection();
    });
    app.get('/api/capabilities',async r=>catalog.capabilities(scope(r)));
    if (!enabled) return;
    app.get('/api/movies/:id/displaced-state',async r=>identity.archived(scope(r),z.coerce.number().int().positive().parse(id(r))));
    app.post('/api/movies/:id/displaced-state',async r=>{
      const {archiveId}=recoverStateSchema.parse(r.body);
      return identity.recover(scope(r),z.coerce.number().int().positive().parse(id(r)),archiveId);
    });
    app.get('/api/catalog/review',async r=>identity.review(scope(r)));
    app.post('/api/catalog/identity',async r=>identity.apply(scope(r),identitySchema.parse(r.body)));
    app.get('/api/catalog/file/:movieId',async r=>catalog.resolveFile(scope(r),
      z.object({movieId:z.coerce.number().int().positive().safe()}).parse(r.params).movieId));
    app.get('/api/catalog',async r=>catalog.browse(scope(r),query(r)));
    app.get('/api/search',async r=>catalog.browse(scope(r),query(r),'search'));
    app.get('/api/search/suggest',async r=>{
      const q=query(r);
      return catalog.browse(scope(r),{...q,limit:Math.min(10,q.limit)},'suggest');
    });
    app.get('/api/titles/:id',async r=>catalog.detail(scope(r),id(r)));
    app.get('/api/titles/:id/versions',async r=>catalog.detail(scope(r),id(r)).versions);
    app.get('/api/series/:id',async r=>catalog.detail(scope(r),id(r),true));
    app.get('/api/series/:id/seasons/:seasonId',async r=>{
      const {seasonId}=z.object({seasonId:z.string().max(100)}).parse(r.params);
      return catalog.season(scope(r),id(r),seasonId,query(r));
    });
    app.put('/api/seasons/:id/watch-state',async r=>catalog.mark(scope(r),id(r),seasonWatchSchema.parse(r.body)));
    app.get('/api/home',async r=>catalog.home(scope(r)));
    app.get('/api/home/rows/:id',async r=>catalog.row(scope(r),id(r),query(r)));
    app.get('/api/profiles/current/list',async r=>catalog.browse(scope(r),query(r),'list'));
    app.put('/api/profiles/current/list/:id',async r=>catalog.membership(scope(r),id(r),true));
    app.delete('/api/profiles/current/list/:id',async r=>catalog.membership(scope(r),id(r),false));
    app.get('/api/profiles/current/preferences',async r=>catalog.prefs(scope(r)));
    app.patch('/api/profiles/current/preferences',async r=>catalog.prefs(scope(r),preferencesSchema.partial().parse(r.body)));
    app.get('/api/profiles/current/filters',async r=>catalog.saved(scope(r)));
    app.post('/api/profiles/current/filters',async r=>catalog.save(scope(r),filterInputSchema.parse(r.body)));
    app.patch('/api/profiles/current/filters/:id',async r=>catalog.save(scope(r),filterInputSchema.partial().parse(r.body),id(r)));
    app.delete('/api/profiles/current/filters/:id',async (r,reply)=>{
      catalog.remove(scope(r),id(r));
      return reply.code(204).send();
    });
    app.get('/api/artwork/:id/:kind/:width/:rev',async(r,reply)=>{
      const p=z.object({id:z.coerce.number().int().positive().safe(),kind:z.enum(['poster','backdrop','still','fallback']),
        width:z.coerce.number().int().positive(),rev:z.string().regex(/^[a-f0-9]{16}$/)}).parse(r.params);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      reply.raw.once('close', cancel);
      try {
        const image = await art.render(p.id, p.kind, p.width, p.rev, scope(r).profileId, {
          signal: controller.signal, profileToken: profileToken(r), accessToken: sessionToken(r),
          grant: r.streamGrantQuery?.slice('?grant='.length), verifiedMedia: r.verifiedMedia
        });
        if (image === null) return reply.header('Retry-After', '1').code(503).send({error:'BUSY'});
        if (!image) return reply.code(404).send({error:'UNAVAILABLE_ARTWORK'});
        return reply.type('image/jpeg').send(image);
      } finally {
        reply.raw.removeListener('close', cancel);
      }
    });
  });
}
