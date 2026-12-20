import { onlineManager, QueryClient } from '@tanstack/react-query';
import { expect,it } from 'vitest';
import { catalogPageKey,connectionGeneration,connectionReady } from './connection';

it('isolates old catalogue pages across a delayed or failed reconnect',()=>{
  const client=new QueryClient();
  const previous=connectionGeneration();
  const pageKey=()=>catalogPageKey('profile','/api/home',true,connectionGeneration(),0);
  client.setQueryData(pageKey(),{artwork:'old'});
  try {
    onlineManager.setOnline(false);
    expect(connectionReady(previous,false)).toBe(false);
    onlineManager.setOnline(true);
    expect(connectionReady(previous,false)).toBe(false);
    const current=connectionGeneration();
    expect(connectionReady(current,true)).toBe(false);
    expect(connectionReady(current,false)).toBe(true);
    expect(client.getQueryData(pageKey())).toBeUndefined();
    client.setQueryData(pageKey(),{artwork:'new'});
    expect(client.getQueryData(pageKey())).toEqual({artwork:'new'});
  } finally {
    onlineManager.setOnline(true);
    client.clear();
  }
});
