'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UserSessionProfile, LoginCredentials } from './auth.types';
import { authService } from './auth.service';
import { clearSessionToken } from '../../lib/auth/session';
import { clearPersistedCache } from '../../lib/query/persistence';
import { clearOfflineSnapshots } from '../../lib/offline/offline-db';
import { UserRole } from '../../types/api';
import { queryKeys } from '../../lib/query/query-keys';
import type { AppBootstrap } from '../../types/api';

interface AuthContextType {
  user: UserSessionProfile | null;
  role?: UserRole;
  isAuthenticated: boolean;
  isLoading: boolean;
  sessionReplaced: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  logout: () => void;
  dismissSessionReplaced: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function getInitialUser(): UserSessionProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('user_session');
    if (raw) return JSON.parse(raw) as UserSessionProfile;
  } catch {
    return null;
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<UserSessionProfile | null>(getInitialUser);
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    // If cached user profile exists, render immediately while revalidating the HttpOnly cookie
    return !getInitialUser();
  });
  const [sessionReplaced, setSessionReplaced] = useState(false);

  useEffect(() => {
    let isMounted = true;

    // Always validate the HttpOnly session cookie against the server on mount
    authService
      .getBootstrap()
      .then((bootstrap) => {
        if (!isMounted) return;
        const profile = bootstrap?.user;
        if (profile && profile.id) {
          setUser(profile);
          queryClient.setQueryData<AppBootstrap>(queryKeys.session.bootstrap(profile.id), bootstrap);
          try {
            localStorage.setItem('user_session', JSON.stringify(profile));
          } catch {
            // Ignore storage quotas
          }
        } else {
          clearSessionToken();
          clearPersistedCache();
          setUser(null);
        }
      })
      .catch(() => {
        if (!isMounted) return;
        clearSessionToken();
        clearPersistedCache();
        setUser(null);
        if (typeof window !== 'undefined' && window.location.pathname.startsWith('/login')) {
          // Clear any stale HttpOnly session_token cookie so /login does not stay in a 401 state
          void fetch('/api/v1/auth/logout', {
            method: 'POST',
            credentials: 'include',
          }).catch(() => {});
        }
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    const handleUnauthorized = (e: Event) => {
      const customEvent = e as CustomEvent<{ isReplaced: boolean; message?: string }>;
      const isOnLoginPage =
        typeof window !== 'undefined' && window.location.pathname.startsWith('/login');
      if (customEvent.detail?.isReplaced && !isOnLoginPage) {
        setSessionReplaced(true);
      }
      clearSessionToken();
      clearPersistedCache();
      setUser(null);
    };

    window.addEventListener('session_unauthorized', handleUnauthorized);
    return () => {
      isMounted = false;
      window.removeEventListener('session_unauthorized', handleUnauthorized);
    };
  }, [queryClient]);

  const login = useCallback(async (credentials: LoginCredentials) => {
    const res = await authService.login(credentials);
    if (res.user) {
      // A new login can belong to another account in the same browser.
      queryClient.clear();
      clearPersistedCache();
      void clearOfflineSnapshots();
      // Backend returned authoritative user summary
      const profile: UserSessionProfile = {
        id: res.user.id,
        username: res.user.username,
        role: res.user.role,
        status: res.user.status,
        projectId: res.user.projectId,
        assignedWarehouseIds: res.user.assignedWarehouseIds,
      };
      setUser(profile);
      if (res.bootstrap) {
        queryClient.setQueryData<AppBootstrap>(queryKeys.session.bootstrap(profile.id), res.bootstrap);
      } else {
        // Don't make sign-in wait for catalog and location lookups. Load them after
        // the session is established; pages that need them can also fetch on demand.
        void authService.getBootstrap().then((bootstrap) => {
          queryClient.setQueryData<AppBootstrap>(queryKeys.session.bootstrap(profile.id), bootstrap);
        }).catch(() => {
          // Keep sign-in successful if optional startup references are temporarily unavailable.
        });
      }
      try {
        localStorage.setItem('user_session', JSON.stringify(profile));
      } catch {
        // Ignore
      }
    }
  }, [queryClient]);

  const logout = useCallback(() => {
    setUser(null);
    clearSessionToken();
    clearPersistedCache();
    void clearOfflineSnapshots();
    authService.logout();
    if (typeof window !== 'undefined') {
      // Explicit logout should always return to a clean /login without carrying
      // the previous user's page into ?redirect=... for the next account.
      window.dispatchEvent(
        new CustomEvent('session_unauthorized', { detail: { isReplaced: false } }),
      );
      window.location.replace('/login');
    }
  }, []);

  const dismissSessionReplaced = useCallback(() => {
    setSessionReplaced(false);
    logout();
  }, [logout]);

  const contextValue = useMemo(
    () => ({
      user,
      role: user?.role,
      isAuthenticated: !!user,
      isLoading,
      sessionReplaced,
      login,
      logout,
      dismissSessionReplaced,
    }),
    [user, isLoading, sessionReplaced, login, logout, dismissSessionReplaced],
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
