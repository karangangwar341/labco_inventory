import { NextResponse } from 'next/server';
import { ProcessLogStatus, UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, requireRoles, handleApiError } from '@/server/auth/auth-guard';

const VALID_STATUSES = new Set<string>(Object.values(ProcessLogStatus));

export async function GET(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN]);
    const url = new URL(req.url);
    const rawStatus = url.searchParams.get('status') || undefined;
    const status = rawStatus && VALID_STATUSES.has(rawStatus) ? (rawStatus as ProcessLogStatus) : undefined;

    const data = await container.processesService.listLogs(
      {
        projectId: url.searchParams.get('projectId') || undefined,
        processDefinitionId: url.searchParams.get('processDefinitionId') || undefined,
        status,
        departmentId: url.searchParams.get('departmentId') || undefined,
        startDate: url.searchParams.get('startDate') || undefined,
        endDate: url.searchParams.get('endDate') || undefined,
        search: url.searchParams.get('search') || undefined,
        limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
        page: url.searchParams.get('page') ? Number(url.searchParams.get('page')) : undefined,
      },
      user,
    );
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    requireRoles(user, [UserRole.SUPER_ADMIN, UserRole.PROJECT_ADMIN]);
    const body = await req.json();

    const data = await container.processesService.createLogDraft(body, user);
    return NextResponse.json(data, { status: 201 });
  } catch (error) {
    return handleApiError(error);
  }
}
