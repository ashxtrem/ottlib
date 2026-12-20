import { z } from 'zod';
import { playMethods } from './profiles.js';

const id = z.number().int().positive().safe();
const ms = z.number().int().nonnegative().safe();
const age = z.number().int().min(0).max(18);
export const policySchema = z.object({
  ceiling: age, allowUnrated: z.boolean(), allow: z.array(id).max(500), deny: z.array(id).max(500)
}).strict();
export type Policy = z.infer<typeof policySchema>;
export const classificationSchema = z.object({ age: age.nullable() }).strict();
export const mediaGrantSchema = z.object({ grant: z.string(), expiresAtMs: ms });

export const activitySchema = z.object({ generation:z.string().uuid(), playedMs:ms });
export const historyQuerySchema = z.object({
  fromMs:z.coerce.number().int().min(0).max(8640000000000000).optional(),
  toMs:z.coerce.number().int().min(0).max(8640000000000000).optional(),
  offset:z.coerce.number().int().min(0).default(0), limit:z.coerce.number().int().min(1).max(100).default(30)
});
export const historyItemSchema = z.object({
  movieId:id, title:z.string(), startedAt:z.string(), completed:z.boolean(), viewedMs:ms, method:z.enum(playMethods)
});
export const historySchema = z.object({
  items:z.array(historyItemSchema), total:ms, viewedMs:ms, completed:ms, handoffs:ms
});
export type History = z.infer<typeof historySchema>;
export type HistoryItem = z.infer<typeof historyItemSchema>;

const range = z.object({ kind:z.enum(['intro','recap','credits']), startMs:ms, endMs:ms });
export const markerAnalysisSchema = z.object({
  candidate:range.extend({kind:z.literal('intro'),source:z.literal('repeated'),confidence:z.number().min(0).max(1)}).nullable()
});
export type MarkerAnalysis = z.infer<typeof markerAnalysisSchema>;
export const markerInputSchema = z.object({markers:z.array(range).max(12)});
export const markerSchema = range.extend({source:z.enum(['owner','chapter']), confidence:z.number().min(0).max(1)});
export const markersSchema = z.object({markers:z.array(markerSchema)});
export type Marker = z.infer<typeof markerSchema>;
export type MarkerInput = z.infer<typeof markerInputSchema>;

const name = z.string().trim().min(1).max(60).regex(/^[^\p{C}]+$/u);
export const invitationInputSchema = z.object({tvName:name});
export const invitationSchema = invitationInputSchema.extend({code:z.string().length(32),expiresAtMs:ms});
export const confirmInvitationSchema = invitationSchema.omit({expiresAtMs:true}).extend({deviceName:name});
export const remoteDeviceSchema = invitationSchema.omit({code:true}).extend({id:z.string().uuid(),deviceName:name});
export const remoteDevicesSchema = z.object({devices:z.array(remoteDeviceSchema)});
export const remoteCommandSchema = z.union([
  z.object({action:z.enum(['play','pause','stop'])}).strict(),
  z.object({action:z.literal('seek'),positionMs:ms}).strict(),
  z.object({action:z.literal('text'),text:z.string().max(128).regex(/^[^\p{C}]*$/u)}).strict(),
  z.object({action:z.literal('choose'),movieId:id}).strict()
]);
export const remoteCommandRequestSchema = z.union([
  remoteCommandSchema.options[0].extend({commandId:z.string().uuid()}),
  remoteCommandSchema.options[1].extend({commandId:z.string().uuid()}),
  remoteCommandSchema.options[2].extend({commandId:z.string().uuid()}),
  remoteCommandSchema.options[3].extend({commandId:z.string().uuid()})
]);
export type RemoteCommandRequest=z.infer<typeof remoteCommandRequestSchema>;
export const remoteCommandsSchema = z.object({commands:z.array(remoteCommandSchema)});
export type RemoteCommand = z.infer<typeof remoteCommandSchema>;
export type RemoteDevice = z.infer<typeof remoteDeviceSchema>;
export type Invitation = z.infer<typeof invitationSchema>;
