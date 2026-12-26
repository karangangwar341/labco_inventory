import React from 'react';
import { HttpErrorScreen } from '@/components/feedback/HttpErrorScreen';

export const metadata = {
  title: 'Error | Labco Inventory',
  robots: { index: false, follow: false },
};

export default async function HttpErrorCodePage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const parsed = Number.parseInt(code, 10);
  const statusCode = Number.isInteger(parsed) && parsed >= 400 && parsed <= 599 ? parsed : 500;
  return <HttpErrorScreen statusCode={statusCode} fullPage />;
}
