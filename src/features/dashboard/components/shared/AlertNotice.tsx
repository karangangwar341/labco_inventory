import React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';

interface AlertNoticeProps {
  variant?: 'danger' | 'warning' | 'info';
  title: string;
  message: string;
  actionHref?: string;
  actionLabel?: string;
}

export function AlertNotice({
  variant = 'warning',
  title,
  message,
  actionHref,
  actionLabel,
}: AlertNoticeProps) {
  const isDanger = variant === 'danger';
  const isInfo = variant === 'info';

  const containerClasses = isDanger
    ? 'bg-[#fef3f2] border-[#fee4e2] text-[#b42318]'
    : isInfo
    ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#2563eb]'
    : 'bg-[#fffbeb] border-[#fef3c7] text-[#a15c00]';

  return (
    <div
      className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${containerClasses}`}
    >
      <div className="flex items-center gap-2.5">
        <span className="shrink-0">
          {isDanger ? (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          ) : isInfo ? (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          ) : (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
            </svg>
          )}
        </span>
        <div>
          <p className="font-bold">{title}</p>
          <p className="text-[#5b6678] mt-0.5 leading-relaxed">{message}</p>
        </div>
      </div>

      {actionHref && actionLabel && (
        <Link href={actionHref} className="shrink-0">
          <Button
            variant={isDanger ? 'danger' : 'secondary'}
            size="sm"
          >
            {actionLabel}
          </Button>
        </Link>
      )}
    </div>
  );
}

export default AlertNotice;
