import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';
import { assertRateLimit } from '@/server/common/rate-limiter';
import type { ActiveAiProvider } from '@/server/requests/ai-settings.service';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
};

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN]);
    assertRateLimit({
      namespace: 'ai_settings_test',
      key: user.id,
      maxRequests: 10,
      windowMs: 60_000,
    });
    const body = (await req.json().catch(() => ({}))) as {
      provider?: ActiveAiProvider;
      apiKey?: string;
      model?: string;
    };
    const data = await container.aiSettingsService.testConnection(user, body);
    return NextResponse.json(data, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return handleApiError(error);
  }
}
