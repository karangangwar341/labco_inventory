'use client';

import React, { useEffect } from 'react';
import { HttpErrorScreen, detectHttpStatusCode } from '@/components/feedback/HttpErrorScreen';

export default function GlobalErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled application error:', error);
  }, [error]);

  const statusCode = detectHttpStatusCode(error);
  const devDetails = error?.stack ? `${error.message}\n\n${error.stack}` : error?.message;

  return (
    <HttpErrorScreen
      statusCode={statusCode}
      errorRef={error?.digest}
      onRetry={() => reset()}
      fullPage
      devDetails={devDetails}
    />
  );
}
