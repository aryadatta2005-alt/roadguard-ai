const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8001/api';

export const API_BASE_URL =
  import.meta.env?.VITE_API_BASE_URL?.replace(/\/+$/, '') || DEFAULT_API_BASE_URL;

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  try {
    const base = new URL(API_BASE_URL, window.location.origin);
    return new URL(path, base.origin).toString();
  } catch {
    return path;
  }
}

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type TokenProvider = (forceRefresh?: boolean) => Promise<string | null>;
type UnauthorizedHandler = () => void | Promise<void>;

let authTokenProvider: TokenProvider | null = null;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function configureApiAuth(handlers: {
  getToken: TokenProvider | null;
  onUnauthorized: UnauthorizedHandler | null;
}): void {
  authTokenProvider = handlers.getToken;
  unauthorizedHandler = handlers.onUnauthorized;
}

async function resolveBearerToken(forceRefresh = false): Promise<string | null> {
  if (!authTokenProvider) return null;
  try {
    return await authTokenProvider(forceRefresh);
  } catch {
    return null;
  }
}

function handleSessionExpired(): void {
  if (unauthorizedHandler) {
    void unauthorizedHandler();
  }
}

async function buildAuthHeaders(
  baseHeaders: Record<string, string>,
  forceRefresh = false
): Promise<Record<string, string>> {
  const token = await resolveBearerToken(forceRefresh);
  if (!token) return baseHeaders;
  return {
    ...baseHeaders,
    Authorization: `Bearer ${token}`,
  };
}

async function parseErrorDetail(response: Response): Promise<string> {
  let detail = `Request failed with status ${response.status}`;
  try {
    const payload = (await response.json()) as {
      detail?: string | Array<{ msg?: string }>;
      message?: string;
    };
    if (typeof payload.detail === 'string') {
      detail = payload.detail;
    } else if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      detail = payload.detail.map((item) => item.msg || 'Validation error').join('; ');
    } else if (typeof payload.message === 'string') {
      detail = payload.message;
    }
  } catch {
    // Keep generic HTTP error message if body is not JSON
  }
  return detail;
}

async function fetchWithAuthRetry(
  url: string,
  initBuilder: (headers: Record<string, string>) => RequestInit,
  baseHeaders: Record<string, string>,
  requiresAuth: boolean
): Promise<Response> {
  const headers = requiresAuth
    ? await buildAuthHeaders(baseHeaders, false)
    : baseHeaders;
  let response = await fetch(url, initBuilder(headers));

  if (response.status === 401 && requiresAuth && authTokenProvider) {
    const refreshedToken = await resolveBearerToken(true);
    if (refreshedToken) {
      response = await fetch(
        url,
        initBuilder({
          ...baseHeaders,
          Authorization: `Bearer ${refreshedToken}`,
        })
      );
    }
    if (response.status === 401) {
      handleSessionExpired();
    }
  }

  return response;
}

export async function apiGet<T>(
  path: string,
  signal?: AbortSignal,
  options: { requiresAuth?: boolean } = {}
): Promise<T> {
  const requiresAuth = options.requiresAuth ?? true;
  const response = await fetchWithAuthRetry(
    `${API_BASE_URL}${path}`,
    (headers) => ({
      method: 'GET',
      headers,
      signal,
    }),
    { Accept: 'application/json' },
    requiresAuth
  );

  if (!response.ok) {
    throw new ApiError(await parseErrorDetail(response), response.status);
  }

  return (await response.json()) as T;
}

export async function apiDelete<T>(
  path: string,
  options: { signal?: AbortSignal; requiresAuth?: boolean } = {}
): Promise<T> {
  const requiresAuth = options.requiresAuth ?? true;
  const response = await fetchWithAuthRetry(
    `${API_BASE_URL}${path}`,
    (headers) => ({
      method: 'DELETE',
      headers,
      signal: options.signal,
    }),
    { Accept: 'application/json' },
    requiresAuth
  );

  if (!response.ok) {
    throw new ApiError(await parseErrorDetail(response), response.status);
  }

  return (await response.json()) as T;
}

export async function apiPostFormData<TResponse>(
  path: string,
  formData: FormData,
  options: { signal?: AbortSignal; timeoutMs?: number; requiresAuth?: boolean } = {}
): Promise<TResponse> {
  const { signal, timeoutMs = 8000, requiresAuth = true } = options;
  const timeoutController = new AbortController();
  const timeoutId = window.setTimeout(() => timeoutController.abort(), timeoutMs);

  const onExternalAbort = () => timeoutController.abort();
  if (signal) {
    if (signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new DOMException('Request cancelled.', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetchWithAuthRetry(
      `${API_BASE_URL}${path}`,
      (headers) => ({
        method: 'POST',
        headers,
        body: formData,
        signal: timeoutController.signal,
      }),
      { Accept: 'application/json' },
      requiresAuth
    );

    if (!response.ok) {
      throw new ApiError(await parseErrorDetail(response), response.status);
    }

    return (await response.json()) as TResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (signal?.aborted) {
        throw err;
      }
      throw new ApiError('Live frame detection request timed out.', 408);
    }
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(
      'Unable to reach the RoadGuard AI backend. Ensure the FastAPI server is running.',
      0
    );
  } finally {
    window.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function apiFetchProtectedBlobUrl(
  pathOrUrl: string,
  signal?: AbortSignal
): Promise<string> {
  const url = resolveApiUrl(pathOrUrl);
  const response = await fetchWithAuthRetry(
    url,
    (headers) => ({
      method: 'GET',
      headers,
      signal,
    }),
    { Accept: 'image/*' },
    true
  );

  if (!response.ok) {
    throw new ApiError(await parseErrorDetail(response), response.status);
  }

  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

export async function apiPost<TResponse, TBody = unknown>(
  path: string,
  body: TBody,
  options: { signal?: AbortSignal; timeoutMs?: number; requiresAuth?: boolean } = {}
): Promise<TResponse> {
  const { signal, timeoutMs = 60000, requiresAuth = true } = options;
  const timeoutController = new AbortController();
  const timeoutId = window.setTimeout(() => timeoutController.abort(), timeoutMs);

  const onExternalAbort = () => timeoutController.abort();
  if (signal) {
    if (signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new DOMException('Request cancelled.', 'AbortError');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetchWithAuthRetry(
      `${API_BASE_URL}${path}`,
      (headers) => ({
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: timeoutController.signal,
      }),
      {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      requiresAuth
    );

    if (!response.ok) {
      throw new ApiError(await parseErrorDetail(response), response.status);
    }

    return (await response.json()) as TResponse;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (signal?.aborted) {
        throw err;
      }
      throw new ApiError(
        'Analysis request timed out while waiting for YOLO inference.',
        408
      );
    }
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(
      'Unable to reach the RoadGuard AI backend. Ensure the FastAPI server is running.',
      0
    );
  } finally {
    window.clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export interface UploadRequestOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function apiUploadWithProgress<T>(
  path: string,
  formData: FormData,
  options: UploadRequestOptions = {}
): Promise<T> {
  const sendAttempt = async (forceRefresh: boolean): Promise<T> => {
    const token = await resolveBearerToken(forceRefresh);
    const { onProgress, signal, timeoutMs = 30000 } = options;

    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_URL}${path}`);
      xhr.timeout = timeoutMs;
      xhr.responseType = 'json';
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      const handleAbort = () => {
        xhr.abort();
      };

      if (signal) {
        if (signal.aborted) {
          reject(new DOMException('Upload cancelled.', 'AbortError'));
          return;
        }
        signal.addEventListener('abort', handleAbort, { once: true });
      }

      const cleanup = () => {
        if (signal) {
          signal.removeEventListener('abort', handleAbort);
        }
      };

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
          onProgress(percent);
        }
      };

      xhr.onload = () => {
        cleanup();
        const responseData =
          xhr.response && typeof xhr.response === 'object'
            ? (xhr.response as Record<string, unknown>)
            : null;

        if (xhr.status >= 200 && xhr.status < 300) {
          if (responseData) {
            resolve(responseData as T);
            return;
          }
          try {
            resolve(JSON.parse(xhr.responseText) as T);
          } catch {
            reject(new ApiError('Unexpected non-JSON response from server.', xhr.status));
          }
          return;
        }

        const detail =
          (typeof responseData?.detail === 'string' && responseData.detail) ||
          (typeof responseData?.message === 'string' && responseData.message) ||
          `Upload failed with status ${xhr.status}`;
        reject(new ApiError(detail, xhr.status));
      };

      xhr.onerror = () => {
        cleanup();
        reject(
          new ApiError(
            'Unable to reach the RoadGuard AI backend. Ensure the FastAPI server is running.',
            0
          )
        );
      };

      xhr.ontimeout = () => {
        cleanup();
        reject(new ApiError('Upload timed out while communicating with the server.', 408));
      };

      xhr.onabort = () => {
        cleanup();
        reject(new DOMException('Upload cancelled.', 'AbortError'));
      };

      xhr.send(formData);
    });
  };

  try {
    return await sendAttempt(false);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401 && authTokenProvider) {
      const refreshed = await resolveBearerToken(true);
      if (refreshed) {
        try {
          return await sendAttempt(true);
        } catch (retryErr) {
          if (retryErr instanceof ApiError && retryErr.status === 401) {
            handleSessionExpired();
          }
          throw retryErr;
        }
      }
      handleSessionExpired();
    }
    throw err;
  }
}
