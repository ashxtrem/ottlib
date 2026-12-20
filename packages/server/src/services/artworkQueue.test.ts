import { expect, it, vi } from 'vitest';
import { artworkLimits as limits } from '../config/artwork.js';
import { ArtworkQueue } from './artworkQueue.js';

it('bounds admission and wait time, and removes cancelled work', async () => {
  vi.useFakeTimers();
  try {
    const queue = new ArtworkQueue();
    let release!: () => void;
    const active = queue.submit('running',false,()=>new Promise(resolve=>{
      release=()=>resolve(undefined);
    }),()=>true);
    const controller = new AbortController();
    const work = vi.fn(async()=>undefined);
    const add = (id:number, optional=false, signal?:AbortSignal) =>
      queue.submit(String(id),optional,work,()=>true,signal);
    const cancelled = add(0,false,controller.signal);
    const waiting = Array.from({length:limits.jobs-2},(_,i)=>add(i+1,i<limits.optionalJobs));
    expect(add(99)).toBeNull();
    controller.abort();
    expect(await cancelled).toBeUndefined();
    expect(add(99,true)).toBeNull();
    const last = add(99);
    expect(last).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(limits.waitMs);
    expect(await Promise.all([...waiting,last])).toEqual(Array(limits.jobs-1).fill(null));
    release();
    await active;
    expect(work).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('prioritizes cards without starving stills when requests keep arriving', async () => {
  const queue = new ArtworkQueue();
  const order:string[] = [];
  const add = (name:string, optional=false) => queue.submit(name,optional,async()=>{
    order.push(name);
    return undefined;
  },()=>true);
  await Promise.all([add('first'),add('still',true),...Array.from({length:10},(_,i)=>add(String(i)))]);
  expect(order[1]).toBe('0');
  expect(order.indexOf('still')).toBe(limits.cardsPerStill);
});
