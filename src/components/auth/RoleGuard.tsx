'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/features/auth/auth.store';
import { UserRole } from '@/types/api';
import { LoadingState } from '@/components/feedback/LoadingState';

export function RoleGuard({
  allowedRoles,
  children,
  fallback,
  redirectTo = '/',
}: {
  allowedRoles: UserRole[];
  children: React.ReactNode;
  fallback?: React.ReactNode;
  redirectTo?: string;
}) {
  const router = useRouter();
  const { user, isLoading } = useAuth();
  const isAuthorized = Boolean(user && allowedRoles.includes(user.role));

  useEffect(() => {
    if (!isLoading && user && !isAuthorized && !fallback) {
      router.replace(redirectTo);
    }
  }, [isLoading, user, isAuthorized, fallback, redirectTo, router]);

  if (isLoading) {
    return <LoadingState message="Loading..." />;
  }

  if (!user) {
    return null;
  }

  if (!isAuthorized) {
    if (fallback) return <>{fallback}</>;
    return <LoadingState message="Redirecting to your dashboard..." />;
  }

  return <>{children}</>;
}

export default RoleGuard;
