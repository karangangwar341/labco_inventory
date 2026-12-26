'use client';

import React, { useEffect } from 'react';
import { HttpErrorScreen, detectHttpStatusCode } from '@/components/feedback/HttpErrorScreen';

export default function DashboardErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Dashboard error:', error);
  }, [error]);

  const statusCode = detectHttpStatusCode(error);

  return (
    <HttpErrorScreen
      statusCode={statusCode}
      errorRef={error?.digest}
      onRetry={() => reset()}
      devDetails={error?.message}
    />
  );
}
