import { NextResponse } from 'next/server';
import { container } from '@/server/container';
import { authenticateUser, handleApiError } from '@/server/auth/auth-guard';
import { assertScanRequestAllowed } from '@/server/common/scan-guard';
import type { ScanBillRequestDto } from '@/server/requests/bill-scan.service';

export async function POST(req: Request) {
  try {
    const user = await authenticateUser(req);
    const body = (await req.json().catch(() => ({}))) as ScanBillRequestDto & Record<string, unknown>;
    assertScanRequestAllowed(user, body);
    const data = await container.billScanService.scanBill(body, user);
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        Pragma: 'no-cache',
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
