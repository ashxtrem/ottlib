import { PROFILE_SESSION_HEADER } from '@ottlib/shared';
import { getDeviceId } from './useDeviceId';
import { getProfileToken, reportProfileRequired } from './profileSession';

export class ApiError extends Error {
  /** `code` is set when the server sends a machine-readable code as `error` next to a readable `message`. */
  public constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Fired when the server asks for the access PIN, so the app can show its sign-in screen. */
export const maintenanceDeniedEvent = 'ottlib:maintenance-denied';
export const unauthorizedEvent = 'ottlib:unauthorized';

async function toApiError(response: Response): Promise<ApiError> {
  const payload: { error?: unknown; message?: unknown } = await response.json().catch(() => ({}));
  const error = typeof payload.error === 'string' ? payload.error : undefined;
  if (typeof payload.message === 'string') return new ApiError(payload.message, response.status, error);
  return new ApiError(error ?? `Request failed (${response.status})`, response.status, error && /^[A-Z0-9_]+$/.test(error) ? error : undefined);
}

/** Authenticated fetch for JSON and streaming responses. Successful bodies remain unread. */
export async function apiResponse(path: string, options: RequestInit = {}, profileToken = getProfileToken()): Promise<Response> {
  const headers = new Headers(options.headers); headers.set('x-device-id', getDeviceId());
  if (profileToken) headers.set(PROFILE_SESSION_HEADER, profileToken);
  if (options.body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) window.dispatchEvent(new Event(unauthorizedEvent));
  if (!response.ok) {
    const error = await toApiError(response);
    const personalAsk = path.startsWith('/api/ask/') && !/^\/api\/ask\/(settings|providers)(?:\/|$)/.test(path);
    if (response.status === 403 && !personalAsk && path !== '/api/maintenance/status' && typeof window !== 'undefined') window.dispatchEvent(new Event(maintenanceDeniedEvent));
    if (response.status === 409 && error.code === 'PROFILE_REQUIRED') reportProfileRequired(profileToken);
    throw error;
  }
  return response;
}

export async function api<T>(path: string, options: RequestInit = {}, profileToken = getProfileToken()): Promise<T> {
  const response = await apiResponse(path, options, profileToken);
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
