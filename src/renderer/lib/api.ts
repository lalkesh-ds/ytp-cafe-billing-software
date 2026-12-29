declare global {
  interface Window {
    ytpDesktop?: {
      getApiBaseUrl: () => Promise<string>;
      openWhatsAppUrl: (url: string) => Promise<boolean>;
    };
  }
}

let cachedBaseUrl: string | null = null;

export async function getApiBaseUrl(): Promise<string> {
  if (cachedBaseUrl) return cachedBaseUrl;

  if (window.ytpDesktop?.getApiBaseUrl) {
    cachedBaseUrl = await window.ytpDesktop.getApiBaseUrl();
    return cachedBaseUrl;
  }

  const envBase = (
    import.meta as unknown as { env?: { VITE_API_BASE_URL?: string } }
  ).env?.VITE_API_BASE_URL?.trim();
  if (envBase) {
    cachedBaseUrl = envBase.replace(/\/+$/, '');
    return cachedBaseUrl;
  }

  if (
    typeof window !== 'undefined' &&
    window.location.protocol.startsWith('http') &&
    window.location.port !== '5173'
  ) {
    cachedBaseUrl = window.location.origin;
    return cachedBaseUrl;
  }

  cachedBaseUrl = 'http://127.0.0.1:47821';
  return cachedBaseUrl;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    token?: string | null;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const baseUrl = await getApiBaseUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...options.headers,
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  };

  if (!response.ok) {
    throw new ApiError(
      response.status,
      payload.error ?? `Request failed (${response.status})`
    );
  }

  return payload as T;
}
