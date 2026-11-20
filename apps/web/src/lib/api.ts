/**
 * The Paysora API client.
 *
 * Deliberately small: one fetch wrapper that always sends the session cookie
 * and always turns a non-2xx response into an Error carrying the API's own
 * message. The API writes messages for people to read ("A business must have
 * at least one owner"), so the UI shows them rather than inventing its own.
 */

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3101';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface FieldIssue {
  field: string;
  message: string;
}

/** Exactly what the API's exception filters produce. */
interface ApiErrorBody {
  message?: string | string[];
  error?: string;
  /** Field-level problems, as ZodValidationPipe reports them. */
  errors?: FieldIssue[];
}

function fieldsFrom(body: ApiErrorBody | null): Record<string, string> | undefined {
  if (!body?.errors?.length) return undefined;
  const fields: Record<string, string> = {};
  for (const issue of body.errors) {
    // The first problem per field is the one worth showing.
    fields[issue.field] ??= issue.message;
  }
  return fields;
}

function messageFrom(body: ApiErrorBody | null, status: number): string {
  // "Validation failed" tells someone nothing. If the API named the fields,
  // lead with the first real problem instead.
  const first = body?.errors?.[0];
  if (first) {
    return first.field.length > 0 ? `${first.field}: ${first.message}` : first.message;
  }
  if (body?.message) {
    return Array.isArray(body.message) ? body.message.join(' ') : body.message;
  }
  if (body?.error) return body.error;
  if (status === 401) return 'Please sign in again.';
  if (status === 403) return 'You do not have permission to do that.';
  return 'Something went wrong. Please try again.';
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}/api${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...init.headers,
    },
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const parsed: unknown = text.length > 0 ? JSON.parse(text) : null;

  if (!response.ok) {
    const body = parsed as ApiErrorBody | null;
    throw new ApiError(messageFrom(body, response.status), response.status, fieldsFrom(body));
  }

  return parsed as T;
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, {
      method: 'POST',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  patch: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
};
