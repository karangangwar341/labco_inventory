import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN]);
    const url = new URL(req.url);
    const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
    const format = url.searchParams.get('format') === 'xlsx' ? 'xlsx' : 'json';

    const result = await container.processesService.getMonthlyConsumables(
      {
        projectId: url.searchParams.get('projectId') || undefined,
        processDefinitionId: url.searchParams.get('processDefinitionId') || undefined,
        month,
        format,
      },
      user,
    );

    if ('format' in result && result.format === 'xlsx') {
      const safeName = result.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
      return new NextResponse(new Uint8Array(result.buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${safeName}"`,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      });
    }

    return NextResponse.json(result);
  } catch (error) {
    return handleApiError(error);
  }
}
