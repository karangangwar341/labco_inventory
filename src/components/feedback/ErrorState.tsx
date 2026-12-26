import React from 'react';
import { Button } from '../ui/Button';
import { getHttpErrorSpec } from './HttpErrorScreen';

export function ErrorState({
  statusCode,
  title,
  message,
  onRetry,
}: {
  statusCode?: number;
  title?: string;
  message?: string;
  onRetry?: () => void;
}) {
  const spec = statusCode ? getHttpErrorSpec(statusCode) : null;

  return (
    <div
      role="alert"
      className="animate-fade-in flex flex-col items-center justify-center p-10 text-center rounded-xl border border-red-200/70 bg-gradient-to-b from-red-50/50 to-red-50/20 shadow-xs"
    >
      <div
        aria-hidden="true"
        className="w-10 h-10 rounded-full bg-red-100/80 text-red-600 flex items-center justify-center mb-3 ring-4 ring-red-50"
      >
        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
      </div>
      {spec && (
        <span className="mb-1.5 inline-flex items-center px-2 py-0.5 rounded-full bg-red-100 text-red-800 text-[10px] font-mono font-semibold">
          {spec.code} · {spec.label}
        </span>
      )}
      <h3 className="text-sm font-semibold text-red-900 tracking-tight">
        {title || spec?.title || 'Could not load content'}
      </h3>
      <p className="text-xs text-red-700/80 max-w-sm mt-1 mb-4 leading-relaxed">
        {message || spec?.description || 'Something went wrong while loading this page. Please try again.'}
      </p>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Try Again
        </Button>
      )}
    </div>
  );
}

export default ErrorState;
