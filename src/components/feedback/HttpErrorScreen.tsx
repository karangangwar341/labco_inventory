'use client';

import React from 'react';
import Link from 'next/link';
import { Button } from '../ui/Button';

export interface HttpErrorSpec {
  code: number;
  label: string;
  title: string;
  description: string;
  tone: 'amber' | 'rose' | 'blue' | 'slate';
  primaryAction: 'retry' | 'login' | 'home';
}

export const HTTP_ERROR_SPECS: Record<number, HttpErrorSpec> = {
  400: {
    code: 400,
    label: 'Bad Request',
    title: 'Something in this request wasn’t valid',
    description: 'Please double-check the information you entered and try again.',
    tone: 'amber',
    primaryAction: 'home',
  },
  401: {
    code: 401,
    label: 'Sign In Required',
    title: 'Your session has ended',
    description: 'Please sign in again to continue working safely.',
    tone: 'blue',
    primaryAction: 'login',
  },
  403: {
    code: 403,
    label: 'Access Restricted',
    title: 'You don’t have access to this page',
    description: 'Your account role doesn’t include permission for this area. Contact your Super Admin if you need access.',
    tone: 'amber',
    primaryAction: 'home',
  },
  404: {
    code: 404,
    label: 'Not Found',
    title: 'We couldn’t find this page',
    description: 'The link may be outdated or the item may have been moved. Your data is safe.',
    tone: 'slate',
    primaryAction: 'home',
  },
  408: {
    code: 408,
    label: 'Timed Out',
    title: 'This took too long to load',
    description: 'Your internet connection may be slow. Please try again.',
    tone: 'amber',
    primaryAction: 'retry',
  },
  409: {
    code: 409,
    label: 'Conflict',
    title: 'This item was just updated',
    description: 'Someone else may have changed this record or it already exists. Refresh to see the latest version.',
    tone: 'amber',
    primaryAction: 'retry',
  },
  413: {
    code: 413,
    label: 'File Too Large',
    title: 'That file is too large to upload',
    description: 'Please try a smaller file or split the document into fewer pages.',
    tone: 'amber',
    primaryAction: 'home',
  },
  423: {
    code: 423,
    label: 'Account Locked',
    title: 'Your account is temporarily locked',
    description: 'Too many failed sign-in attempts occurred. Please wait 15 minutes or contact your Super Admin.',
    tone: 'amber',
    primaryAction: 'login',
  },
  429: {
    code: 429,
    label: 'Too Many Requests',
    title: 'Please slow down for a moment',
    description: 'You’ve sent too many requests in a short time. Wait a minute and try again.',
    tone: 'amber',
    primaryAction: 'retry',
  },
  500: {
    code: 500,
    label: 'Server Error',
    title: 'Something went wrong on our side',
    description: 'Your saved stock records and data are safe. Please try again in a moment.',
    tone: 'rose',
    primaryAction: 'retry',
  },
  502: {
    code: 502,
    label: 'Connection Error',
    title: 'Could not reach the server',
    description: 'The server returned an invalid response. Please try again shortly.',
    tone: 'rose',
    primaryAction: 'retry',
  },
  503: {
    code: 503,
    label: 'Unavailable',
    title: 'Service is temporarily unavailable',
    description: 'The database or server is briefly busy or restarting. Please try again in a moment.',
    tone: 'rose',
    primaryAction: 'retry',
  },
  504: {
    code: 504,
    label: 'Gateway Timeout',
    title: 'The server took too long to respond',
    description: 'Please wait a moment and try again.',
    tone: 'rose',
    primaryAction: 'retry',
  },
};

export function getHttpErrorSpec(code?: number | null): HttpErrorSpec {
  if (code && HTTP_ERROR_SPECS[code]) {
    return HTTP_ERROR_SPECS[code];
  }
  if (code && code >= 400 && code < 500) {
    return {
      code,
      label: 'Request Error',
      title: 'This action couldn’t be completed',
      description: 'Please check your input and try again.',
      tone: 'amber',
      primaryAction: 'home',
    };
  }
  return HTTP_ERROR_SPECS[500];
}

export function detectHttpStatusCode(error: unknown): number {
  if (!error) return 500;
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const status = Number((error as { status?: unknown }).status);
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  if (msg.includes('401') || msg.includes('unauthorized') || msg.includes('session expired')) return 401;
  if (msg.includes('403') || msg.includes('forbidden') || msg.includes('access denied')) return 403;
  if (msg.includes('404') || msg.includes('not found')) return 404;
  if (msg.includes('408') || msg.includes('timed out') || msg.includes('timeout')) return 408;
  if (msg.includes('409') || msg.includes('conflict') || msg.includes('already exists')) return 409;
  if (msg.includes('413') || msg.includes('too large')) return 413;
  if (msg.includes('423') || msg.includes('locked')) return 423;
  if (msg.includes('429') || msg.includes('too many requests')) return 429;
  if (msg.includes('502') || msg.includes('bad gateway')) return 502;
  if (msg.includes('503') || msg.includes('unavailable')) return 503;
  if (msg.includes('504')) return 504;
  return 500;
}

const TONE_CLASSES: Record<HttpErrorSpec['tone'], { iconWrap: string; badge: string; border: string }> = {
  amber: {
    iconWrap: 'bg-amber-50 text-amber-700 border-amber-200',
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    border: 'border-amber-200/80',
  },
  rose: {
    iconWrap: 'bg-rose-50 text-rose-700 border-rose-200',
    badge: 'bg-rose-50 text-rose-800 border-rose-200',
    border: 'border-rose-200/80',
  },
  blue: {
    iconWrap: 'bg-blue-50 text-blue-700 border-blue-200',
    badge: 'bg-blue-50 text-blue-800 border-blue-200',
    border: 'border-blue-200/80',
  },
  slate: {
    iconWrap: 'bg-slate-100 text-slate-700 border-slate-200',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
    border: 'border-slate-200/90',
  },
};

export interface HttpErrorScreenProps {
  statusCode?: number;
  title?: string;
  description?: string;
  errorRef?: string;
  onRetry?: () => void;
  fullPage?: boolean;
  devDetails?: string;
}

export function HttpErrorScreen({
  statusCode = 500,
  title,
  description,
  errorRef,
  onRetry,
  fullPage = false,
  devDetails,
}: HttpErrorScreenProps) {
  const [showDetails, setShowDetails] = React.useState(false);
  const spec = getHttpErrorSpec(statusCode);
  const tone = TONE_CLASSES[spec.tone];

  const handleRetry = () => {
    if (onRetry) onRetry();
    else if (typeof window !== 'undefined') window.location.reload();
  };

  return (
    <div
      role="alert"
      className={`${
        fullPage
          ? 'min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12'
          : 'py-10 sm:py-16 flex items-center justify-center'
      }`}
    >
      <div
        className={`w-full max-w-lg bg-white border ${tone.border} rounded-2xl p-6 sm:p-8 shadow-xs text-center space-y-5 animate-page-enter`}
      >
        <div
          aria-hidden="true"
          className={`w-14 h-14 rounded-2xl border mx-auto flex items-center justify-center ${tone.iconWrap}`}
        >
          {spec.code === 401 || spec.code === 403 || spec.code === 423 ? (
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          ) : spec.code === 404 ? (
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          ) : spec.code === 408 || spec.code === 429 || spec.code === 504 ? (
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ) : (
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          )}
        </div>

        <div className="space-y-2">
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${tone.badge}`}
          >
            <span className="font-mono">{spec.code}</span>
            <span aria-hidden="true">·</span>
            <span>{spec.label}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {title || spec.title}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
            {description || spec.description}
          </p>
        </div>

        {errorRef && (
          <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500 flex items-center justify-between gap-2 max-w-xs mx-auto">
            <span>Reference</span>
            <span className="font-mono font-semibold text-slate-800 select-all truncate">{errorRef}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
          {spec.primaryAction === 'retry' && (
            <Button variant="primary" onClick={handleRetry} className="w-full sm:w-auto">
              Try Again
            </Button>
          )}
          {spec.primaryAction === 'login' && (
            <Link href="/login" className="w-full sm:w-auto">
              <Button variant="primary" className="w-full sm:w-auto">
                Sign In
              </Button>
            </Link>
          )}
          <Link href="/" className="w-full sm:w-auto">
            <Button
              variant={spec.primaryAction === 'home' ? 'primary' : 'secondary'}
              className="w-full sm:w-auto"
            >
              Go to Home
            </Button>
          </Link>
          <Link href="/help" className="w-full sm:w-auto">
            <Button variant="quiet" className="w-full sm:w-auto">
              Help Guide
            </Button>
          </Link>
        </div>

        {process.env.NODE_ENV !== 'production' && devDetails && (
          <div className="pt-3 border-t border-slate-100 text-left">
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              className="text-[11px] text-slate-400 hover:text-slate-600 font-medium cursor-pointer"
            >
              {showDetails ? 'Hide' : 'Show'} technical details (dev only)
            </button>
            {showDetails && (
              <pre className="mt-2 p-2.5 rounded-lg bg-slate-900 text-rose-300 font-mono text-[10px] overflow-x-auto whitespace-pre-wrap max-h-40">
                {devDetails}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default HttpErrorScreen;
