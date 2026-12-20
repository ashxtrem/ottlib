import { intentSchema, type NextDecision, type QueueIntent } from '@ottlib/shared/catalog';

export function entry(params:URLSearchParams,state?:unknown) {
  const parsed=intentSchema.safeParse(params.get('intent') ?? (state as {intent?:unknown}|null)?.intent);
  const shelf=Number(params.get('shelf'));
  const shelfId=Number.isSafeInteger(shelf) && shelf>0 && parsed.data==='orderedShelf'?shelf:undefined;
  const intent:QueueIntent=parsed.data==='orderedShelf' && !shelfId?'single':parsed.data ?? 'single';
  return {intent,shelfId};
}

export function startQuery(intent?:QueueIntent,shelfId?:number) {
  if(!intent) return '';
  return '&intent='+intent+(intent==='orderedShelf' && shelfId?'&shelfId='+shelfId:'');
}

export function canAdvance(d:NextDecision|null|undefined) {
  return !!d?.target && !d.target.missing && !d.gap && !d.requiresConfirmation && d.autoplay;
}

// Older queue responses omit the resolved resume context.
export function continuation(decision:NextDecision, fallback:QueueIntent, shelf?:number) {
  const resolved=intentSchema.safeParse('intent' in decision?decision.intent:undefined);
  const intent=resolved.data ?? fallback;
  const id='shelfId' in decision && typeof decision.shelfId==='number'?decision.shelfId:shelf;
  return {intent,shelfId:intent==='orderedShelf'?id:undefined};
}

export function sameDecision(a:NextDecision,b:NextDecision) {
  const left=continuation(a,'single');
  const right=continuation(b,'single');
  return left.intent===right.intent && left.shelfId===right.shelfId && a.target?.id===b.target?.id && !b.target?.missing && a.reason===b.reason &&
    a.requiresConfirmation===b.requiresConfirmation && a.gap===b.gap && a.autoplay===b.autoplay;
}
