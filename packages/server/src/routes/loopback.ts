import type { FastifyRequest } from 'fastify';

/** True when a request comes from the server machine itself. */
export function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

const loopbackHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const proxyHeaders = new Set([
  'forwarded', 'via', 'x-real-ip', 'x-original-forwarded-for', 'x-original-host', 'cf-connecting-ip', 'true-client-ip',
]);

/** A direct local request, with a loopback authority and no indication of cross-origin or forwarded traffic. */
export function isTrustedLoopback(request: FastifyRequest): boolean {
  const { headers } = request;
  const host = headers.host;
  if (!isLoopback(request.socket.remoteAddress) || !host || !loopbackHost.test(host)) return false;
  if (Object.keys(headers).some((name) => name.startsWith('x-forwarded-') || proxyHeaders.has(name))) return false;
  const fetchSite = headers['sec-fetch-site'];
  if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  try {
    const origin = new URL(request.protocol + '://' + host).origin;
    return headers.origin === undefined || headers.origin === origin;
  }
  catch { return false; }
}
