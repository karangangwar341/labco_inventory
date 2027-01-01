import { describe, it, expect, vi, beforeEach } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';

const mockAuthenticateUser = vi.fn();
const mockLogout = vi.fn();

vi.mock('@/server/auth/auth-guard', () => ({
  authenticateUser: (...args: unknown[]) => mockAuthenticateUser(...args),
}));

vi.mock('@/server/container', () => ({
  container: {
    authService: {
      logout: (...args: unknown[]) => mockLogout(...args),
    },
  },
}));

import { POST } from './route';

describe('POST /api/v1/auth/logout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('revokes active session and clears HttpOnly session_token cookie', async () => {
    mockAuthenticateUser.mockResolvedValue({ id: 'user-1', sessionId: 'sess-1' });
    mockLogout.mockResolvedValue({ success: true, message: 'Session revoked successfully' });

    const req = new Request('http://localhost:3000/api/v1/auth/logout', { method: 'POST' });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(mockLogout).toHaveBeenCalledWith('user-1', 'sess-1');
    const body = await res.json();
    expect(body).toEqual({ success: true, message: 'Session revoked successfully' });

    const setCookie = res.headers.get('set-cookie') || '';
    expect(setCookie).toContain('session_token=');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie.toLowerCase()).toContain('httponly');
  });

  it('still returns 200 and clears HttpOnly cookie when session is already replaced or expired', async () => {
    mockAuthenticateUser.mockRejectedValue(
      new UnauthorizedException(
        'Session expired, revoked, replaced by another login, or used on an unauthorized device',
      ),
    );

    const req = new Request('http://localhost:3000/api/v1/auth/logout', { method: 'POST' });
    const res = await POST(req);

    expect(res.status).toBe(200);
    expect(mockLogout).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.success).toBe(true);

    const setCookie = res.headers.get('set-cookie') || '';
    expect(setCookie).toContain('session_token=');
    expect(setCookie).toContain('Max-Age=0');
    expect(setCookie.toLowerCase()).toContain('httponly');
  });
});
