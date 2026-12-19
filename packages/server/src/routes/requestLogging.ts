import type { FastifyInstance } from 'fastify';

export const requestLoggingOptions = { logger: true, disableRequestLogging: true };

/** Log the resolved route pattern. Raw URLs, credentials, headers and error payloads may contain sensitive values. */
export function registerRequestLogging(app: FastifyInstance): void {
  // Framework diagnostics can contain raw URLs or error messages even with request logging disabled.
  app.setChildLoggerFactory((logger, bindings, options) => logger.child(bindings, { ...options, level: 'silent' }));
  app.addHook('onResponse', (request, reply, done) => {
    const fields = {
      reqId: request.id,
      method: request.method,
      route: request.routeOptions.url ?? '(unmatched)',
      statusCode: reply.statusCode,
      responseTime: reply.elapsedTime,
    };
    if (reply.statusCode >= 500) app.log.error(fields, 'request failed');
    else app.log.info(fields, 'request completed');
    done();
  });
}
