'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export default function MaintenancePage() {
  const [isChecking, setIsChecking] = useState(false);
  const [status, setStatus] = useState<'unknown' | 'ok' | 'error'>('unknown');
  const [lastCheck, setLastCheck] = useState<string | null>(null);

  const runHealthCheck = async () => {
    setIsChecking(true);
    try {
      const res = await fetch('/api/health').catch(() => null);
      setStatus(res?.ok ? 'ok' : 'error');
      setLastCheck(new Date().toLocaleTimeString());
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <RoleGuard allowedRoles={['SUPER_ADMIN']}>
      <div className="space-y-5 max-w-3xl mx-auto">
        <PageHeader
          title="System Status"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                isLoading={isChecking}
                onClick={() => void runHealthCheck()}
              >
                Check Status
              </Button>
              <Link href="/backups">
                <Button variant="primary" size="sm">
                  Backups
                </Button>
              </Link>
            </div>
          }
        />

        <Card>
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Service Health</h2>
                <Badge
                  variant={status === 'ok' ? 'success' : status === 'error' ? 'danger' : 'neutral'}
                  size="sm"
                  withDot
                >
                  {status === 'ok' ? 'Working' : status === 'error' ? 'Unavailable' : 'Not checked'}
                </Badge>
              </div>
              <p className="text-xs text-slate-500">
                {status === 'ok'
                  ? 'The app responded normally to the latest check.'
                  : status === 'error'
                    ? 'The latest check could not confirm the service is reachable. Try again or contact IT support.'
                    : 'Click Check Status to verify the app is responding normally.'}
              </p>
            </div>
            {lastCheck && (
              <span className="text-[11px] text-slate-400 shrink-0">
                Last checked: {lastCheck}
              </span>
            )}
          </CardContent>
        </Card>
      </div>
    </RoleGuard>
  );
}
