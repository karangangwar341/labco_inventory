import { NextResponse } from 'next/server';
import { container } from '@/server/container';
import { authenticateUser } from '@/server/auth/auth-guard';

export async function POST(req: Request) {
  let result: { success: boolean; message: string } = {
    success: true,
    message: 'Session cleared',
  };

  try {
    const user = await authenticateUser(req);
    result = await container.authService.logout(user.id, user.sessionId);
  } catch {
    // Session may already be expired, revoked, or replaced by another login.
    // Always clear the HttpOnly cookie so the browser is not trapped in a 401 loop.
  }

  const response = NextResponse.json(result);
  response.cookies.set('session_token', '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  return response;
}
