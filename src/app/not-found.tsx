import React from 'react';
import { HttpErrorScreen } from '@/components/feedback/HttpErrorScreen';

export default function NotFound() {
  return <HttpErrorScreen statusCode={404} fullPage />;
}
