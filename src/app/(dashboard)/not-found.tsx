import React from 'react';
import { HttpErrorScreen } from '@/components/feedback/HttpErrorScreen';

export default function DashboardNotFound() {
  return <HttpErrorScreen statusCode={404} />;
}
