/** Only intentionally public error messages may cross this boundary. */
export class AskError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export const accessDenied = () => new AskError(403, 'ASK_DENIED', 'Ask OttLib is unavailable for this viewer.');
export const notFound = () => new AskError(404, 'ASK_NOT_FOUND', 'This request is unavailable.');
export const stale = () => new AskError(409, 'REVISION_CONFLICT', 'This has changed. Refresh and try again.');
