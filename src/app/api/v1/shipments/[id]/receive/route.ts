import { NextResponse } from 'next/server';
import { UserRole } from '@prisma/client';
import { container } from '@/server/container';
import { authenticateUser, validateDto, handleApiError } from '@/server/auth/auth-guard';
import { ReceiveShipmentDto } from '@/server/shipments/dto/receive-shipment.dto';
import { sanitizeShipmentPayload } from '@/server/auth/interceptors/shipment-privacy.interceptor';

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await authenticateUser(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const dto = await validateDto(ReceiveShipmentDto, body);

    let data = await container.shipmentsService.recordReceipt(user, id, dto);
    if (user.role === UserRole.PROJECT_ADMIN) {
      data = sanitizeShipmentPayload(data);
    }
    return NextResponse.json(data);
  } catch (error) {
    return handleApiError(error);
  }
}
