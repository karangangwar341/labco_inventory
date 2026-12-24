'use client';

import React from 'react';
import Link from 'next/link';
import { useAuth } from '@/features/auth/auth.store';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { formatRoleLabel } from '@/lib/format/labels';

export default function AccessDeniedPage() {
  const { user, role, logout } = useAuth();

  return (
    <div className="space-y-6 max-w-2xl mx-auto">
      <PageHeader title="Access Restricted" />

      <Card className="border-amber-200/90 bg-white shadow-2xs">
        <CardContent className="p-6 sm:p-10 text-center space-y-6">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 mx-auto flex items-center justify-center">
            <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>

          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              You don&apos;t have access to this page
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              Your account role doesn&apos;t include permission to open this area. Contact your Super Admin if you need access.
            </p>
          </div>

          <div className="max-w-sm mx-auto p-4 rounded-xl bg-slate-50 border border-slate-200 text-left text-xs space-y-2.5">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200/70">
              <span className="text-slate-500 font-medium">Account</span>
              <span className="font-semibold text-slate-900">{user?.username || 'Signed-in user'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 font-medium">Role</span>
              <Badge variant="primary" size="sm">
                {formatRoleLabel(role || user?.role)}
              </Badge>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 pt-2">
            <Link href="/" className="w-full sm:w-auto">
              <Button variant="primary" className="w-full sm:w-auto justify-center">
                Go to Home
              </Button>
            </Link>
            <Link href="/help" className="w-full sm:w-auto">
              <Button variant="secondary" className="w-full sm:w-auto justify-center">
                Help Guide
              </Button>
            </Link>
            <Button
              variant="quiet"
              onClick={() => logout()}
              className="w-full sm:w-auto text-rose-600 hover:text-rose-800 hover:bg-rose-50"
            >
              Sign Out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
