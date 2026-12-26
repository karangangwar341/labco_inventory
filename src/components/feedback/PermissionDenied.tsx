import React from 'react';
import Link from 'next/link';
import { Button } from '../ui/Button';

export function PermissionDenied({
  message,
}: {
  message?: string;
  requiredRoles?: string[];
  userRole?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center p-8 text-center rounded-xl border border-amber-200 bg-amber-50/60 max-w-md mx-auto my-8 shadow-2xs space-y-3">
      <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-bold text-slate-900">Access Restricted</h3>
        <p className="text-xs text-slate-600 max-w-sm leading-relaxed">
          {message || 'You don’t have access to this page. Please return to your dashboard.'}
        </p>
      </div>
      <Link href="/">
        <Button variant="primary" size="sm">
          Go to Dashboard
        </Button>
      </Link>
    </div>
  );
}

export default PermissionDenied;
