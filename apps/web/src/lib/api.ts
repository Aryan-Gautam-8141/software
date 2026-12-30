import { io, type Socket } from 'socket.io-client';

// No personal LAN IP is shipped in the app: the LAN fallback is derived from the
// current host at runtime (see getDefaultLanApiUrl). The constant below is kept
// for existing imports (diagnostics screen) and resolves to localhost by default.
export const DEFAULT_LAN_API_URL = 'http://localhost:4000';

/** Best-effort LAN/dev API URL for the diagnostics screen, derived from the current host (never a hardcoded personal IP) */
export function getDefaultLanApiUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_LAN_API_URL;
  const { protocol, hostname } = window.location;
  if (!hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return DEFAULT_LAN_API_URL;
  }
  return `${protocol}//${hostname}:4000`;
}
const STORAGE_KEY = 'vt_api_url';
const TOKEN_KEY = 'vt_auth_token';
const USER_KEY = 'vt_auth_user';

export interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  roleId: string;
  authorities: string[];
}

function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  return (
    window.location.protocol === 'capacitor:' ||
    (window.location.hostname === 'localhost' && window.location.port === '')
  );
}

function isLocalDevHost(hostname: string): boolean {
  return !hostname || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function isConfiguredRemoteUrl(url: string | undefined): url is string {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return !isLocalDevHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function getApiUrl(): string {
  const envApiUrl = process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.trim();
    if (saved) return saved.replace(/\/+$/, '');
    if (isNativeApp()) {
      return (envApiUrl || DEFAULT_LAN_API_URL).replace(/\/+$/, '');
    }
    // Production reverse-proxy mode (e.g. https://app.vandetrack.com -> https://api.vandetrack.com)
    if (isConfiguredRemoteUrl(envApiUrl)) {
      return envApiUrl.trim().replace(/\/+$/, '');
    }
    if (!isLocalDevHost(window.location.hostname)) {
      if (window.location.protocol === 'https:') {
        // Avoid broken https://app.<domain>:4000 mixed/closed-port guess behind Caddy
        return `${window.location.protocol}//${window.location.hostname}`.replace(/\/+$/, '');
      }
      return `${window.location.protocol}//${window.location.hostname}:4000`;
    }
  }
  return (envApiUrl || 'http://localhost:4000').replace(/\/+$/, '');
}

export function getWsUrl(): string {
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem(STORAGE_KEY)?.trim();
    if (saved) return saved.replace(/\/+$/, '');
    const envWsUrl = process.env.NEXT_PUBLIC_WS_URL;
    if (isConfiguredRemoteUrl(envWsUrl)) {
      return envWsUrl.trim().replace(/\/+$/, '');
    }
  }
  return getApiUrl();
}

export function setApiUrl(url: string) {
  if (typeof window === 'undefined') return;
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    window.localStorage.removeItem(STORAGE_KEY);
  } else {
    window.localStorage.setItem(STORAGE_KEY, clean);
  }
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function setAuthSession(token: string | null, user: AuthUser | null) {
  if (typeof window === 'undefined') return;
  if (token && user) {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  } else {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  }
}

export function getIsOfflineDemo(): boolean {
  if (typeof window === 'undefined') return false;
  return window.localStorage.getItem('vt_force_offline') === '1';
}

export function setForceOffline(offline: boolean) {
  if (typeof window === 'undefined') return;
  if (offline) window.localStorage.setItem('vt_force_offline', '1');
  else window.localStorage.removeItem('vt_force_offline');
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export async function apiFetch<T>(path: string, init?: RequestInit, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const token = getAuthToken();
  try {
    const res = await fetch(`${getApiUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
      cache: 'no-store',
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      if (res.status === 401 && path !== '/api/auth/login') {
        setAuthSession(null, null);
      }
      const err = new Error(errBody.error || `Request failed (${res.status})`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    return res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function connectSocket(): Socket {
  return io(getWsUrl(), {
    auth: (cb) => {
      const token = getAuthToken();
      cb(token ? { token } : {});
    },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1500,
    reconnectionDelayMax: 15000,
    randomizationFactor: 0.3,
    timeout: 8000,
  });
}
