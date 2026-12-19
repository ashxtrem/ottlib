import { Writable } from 'node:stream';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { registerRequestLogging, requestLoggingOptions } from './requestLogging.js';

it('logs route, status and timing without query strings, bodies, headers or error contents', async () => {
  const lines: string[] = [];
  const stream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } });
  const app = Fastify({ ...requestLoggingOptions, logger: { stream } });
  registerRequestLogging(app);
  app.get('/api/movies', async () => ({ total: 0 }));
  app.get('/api/stream/:id', async () => { throw new Error('Example sensitive exception with ?key=grant-marker'); });
  try {
    await app.inject({ url: '/api/movies?q=search-marker', headers: { authorization: 'Bearer header-marker' } });
    await app.inject({ url: '/api/stream/123?key=grant-marker' });
    await app.inject({ url: '/unregistered?key=unknown-route-marker' });
    const logs = lines.join('');
    expect(logs).not.toMatch(/search-marker|grant-marker|header-marker|unknown-route-marker|sensitive exception/);
    expect(logs).toContain('"route":"/api/movies"');
    expect(logs).toContain('"route":"/api/stream/:id"');
    expect(logs).toContain('"statusCode":500');
    expect(logs).toContain('"responseTime":');
  } finally { await app.close(); }
});
