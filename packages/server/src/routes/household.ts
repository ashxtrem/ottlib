import type { FastifyInstance,FastifyRequest } from 'fastify';
import { z } from 'zod';
import { activitySchema, classificationSchema, confirmInvitationSchema, historyQuerySchema, invitationInputSchema,
  markerInputSchema, policySchema, remoteCommandRequestSchema } from '@ottlib/shared/household';
import type { HouseholdPolicy } from '../services/householdPolicy.js';
import type { RemoteRelay } from '../services/remoteRelay.js';
import type { MarkerTrial } from '../services/credits/markerTrial.js';
import type { MediaMarkers } from '../services/mediaMarkers.js';
import type { PlaybackHistoryService } from '../services/playbackHistoryService.js';
import { profileRequired,ProfileError } from '../services/profileError.js';
import { profileToken } from './profileContext.js';
import { canMaintain } from './maintenanceGuard.js';
import { viewerOf } from './viewer.js';

const id=(r:FastifyRequest)=>z.object({id:z.coerce.number().int().positive().safe()}).parse(r.params).id;
const device=(r:FastifyRequest)=>z.object({id:z.string().uuid()}).parse(r.params).id;
const token=(r:FastifyRequest)=>profileToken(r)!;

export function registerHousehold(app:FastifyInstance,policy:HouseholdPolicy,history:PlaybackHistoryService,
  relay:RemoteRelay,markers:MediaMarkers,trial:MarkerTrial,localOnly:boolean) {
  app.register(async api=>{
    api.addHook('preHandler',async(r,reply)=>{
      reply.header('Cache-Control','private, no-store');
      if (!r.profileId) throw profileRequired();
    });
    if (policy.flags.kids || policy.active) api.post('/api/movies/:id/media-grant',async r=>policy.issue(r.profileId!,token(r),id(r)));
    if (policy.flags.history) {
      api.get('/api/profiles/current/history',async r=>history.recent(r.profileId!,historyQuerySchema.parse(r.query),policy.allowed));
      api.delete('/api/profiles/current/history',async(r,reply)=>{
        z.object({confirm:z.literal('true')}).parse(r.query);
        history.clear(r.profileId!);
        return reply.code(204).send();
      });
      api.put('/api/movies/:id/activity',async(r,reply)=>{
        const {generation,playedMs}=activitySchema.parse(r.body);
        history.report(viewerOf(r),id(r),generation,playedMs);
        return reply.code(204).send();
      });
    }
    const manager=(r:FastifyRequest)=>{
      if (!canMaintain(r,localOnly)) throw new ProfileError(403,'Local maintenance required.');
      policy.owner(r.profileId!);
      return r.profileId!;
    };
    if (policy.flags.kids) {
      api.get('/api/profiles/:id/policy',async r=>policy.policy(manager(r),id(r)));
      api.put('/api/profiles/:id/policy',async r=>policy.policy(manager(r),id(r),policySchema.nullable().parse(r.body)));
      api.get('/api/movies/:id/classification',async r=>policy.classify(manager(r),id(r)));
      api.put('/api/movies/:id/classification',async r=>policy.classify(manager(r),id(r),classificationSchema.parse(r.body).age));
    }
    if (policy.flags.markerAnalysis) api.post('/api/movies/:id/markers/analyze',async r=>{
      manager(r);
      return trial.review(id(r));
    });
    if (policy.flags.markers) {
      api.get('/api/movies/:id/markers',async r=>markers.ranges(id(r)));
      api.put('/api/movies/:id/markers',async r=>{
        manager(r);
        return markers.ranges(id(r),markerInputSchema.parse(r.body));
      });
    }
    if (policy.flags.pairing) {
      api.post('/api/pairings',async r=>relay.invite(token(r),invitationInputSchema.parse(r.body).tvName));
      api.post('/api/pairings/confirm',async r=>{
        const {code,tvName,deviceName}=confirmInvitationSchema.parse(r.body);
        return relay.confirm(token(r),code,tvName,deviceName);
      });
      api.get('/api/remote-sessions',async r=>relay.list(token(r)));
      api.delete('/api/remote-sessions/:id',async(r,reply)=>{
        relay.revoke(token(r),device(r));
        return reply.code(204).send();
      });
      api.post('/api/remote-sessions/:id/commands',async(r,reply)=>{
        relay.send(token(r),device(r),remoteCommandRequestSchema.parse(r.body));
        return reply.code(204).send();
      });
      api.get('/api/remote-sessions/commands',async r=>relay.receive(token(r)));
    }
  });
}
