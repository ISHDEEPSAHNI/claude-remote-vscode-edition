/**
 * Thin REST client. Uses tunnel URL + session token from the auth store.
 */
import { useAuthStore } from '../stores/auth';

export class ApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  const { tunnelUrl, sessionToken } = useAuthStore.getState();
  if (!tunnelUrl) throw new ApiError('NO_TUNNEL_URL', 'Tunnel URL not configured', 0);

  const headers: Record<string, string> = {};
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;

  // Only set Content-Type when there's actually a body — Fastify rejects empty JSON bodies
  let encodedBody: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    encodedBody = JSON.stringify(body);
  }

  const res = await fetch(`${tunnelUrl}${path}`, {
    method,
    headers,
    body: encodedBody,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (json as { error?: string }).error ?? 'UNKNOWN_ERROR',
      (json as { message?: string }).message ?? `HTTP ${res.status}`,
      res.status,
    );
  }
  return json as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: object) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: object) => request<T>('PATCH', path, body),
};
