/**
 * Cookie-based session utilities.
 * Auth JWTs are strictly stored in server-set HttpOnly cookies and are never
 * persisted in localStorage or readable from browser JavaScript.
 */

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return '';
  let deviceId = localStorage.getItem('device_id');
  if (!deviceId) {
    deviceId =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `dev_${Date.now()}_${Math.random().toString(36).substring(2, 15)}`;
    localStorage.setItem('device_id', deviceId);
  }
  return deviceId;
}

export function getSessionToken(): string | null {
  // HttpOnly session cookie is sent automatically via credentials: 'include'.
  // Never read auth tokens from localStorage or document.cookie.
  return null;
}

export function setSessionToken(_token: string): void {
  // Intentionally a no-op: the server sets the HttpOnly session_token cookie.
  // Clear any legacy localStorage token left from older builds.
  if (typeof window !== 'undefined') {
    try {
      localStorage.removeItem('session_token');
    } catch {
      // Ignore storage errors
    }
  }
}

export function clearSessionToken(): void {
  if (typeof document !== 'undefined') {
    const isSecure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `session_token=; path=/; max-age=0; SameSite=Lax${isSecure}`;
    try {
      localStorage.removeItem('session_token');
      localStorage.removeItem('user_session');
    } catch {
      // Ignore storage errors
    }
  }
}
