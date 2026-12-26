'use client';

import React, { useEffect, useId, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../auth.store';
import { Button } from '../../../components/ui/Button';
import { ApiError } from '../../../lib/api/errors';

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();

  const usernameId = useId();
  const passwordId = useId();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [lockoutTimer, setLockoutTimer] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  // Active countdown timer when locked out (single interval while locked)
  useEffect(() => {
    if (!isLocked) return;

    const timer = setInterval(() => {
      setLockoutTimer((prev) => {
        if (prev <= 1) {
          setIsLocked(false);
          setErrorMsg('');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [isLocked]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLocked || loading) return;

    setLoading(true);
    setErrorMsg('');

    try {
      await login({ username, password });
      const rawRedirect = searchParams.get('redirect');
      const targetUrl =
        rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
          ? rawRedirect
          : '/';
      router.push(targetUrl);
    } catch (err: unknown) {
      const isApiErr =
        err instanceof ApiError ||
        (typeof err === 'object' && err !== null && 'status' in err);
      const apiErr = err as ApiError;

      if (isApiErr) {
        if (apiErr.isLocked || apiErr.status === 423) {
          setIsLocked(true);
          setLockoutTimer(apiErr.details?.retryAfterSeconds || 900);
          setErrorMsg(
            apiErr.message ||
            'Account temporarily locked. Please wait or contact your administrator.',
          );
        } else if (apiErr.status === 429) {
          setErrorMsg('Too many attempts. Please wait a minute and try again.');
        } else if (apiErr.isServiceUnavailable || apiErr.status === 503) {
          setErrorMsg(
            apiErr.message ||
              'Database service is temporarily unreachable. Please try again in a moment.',
          );
        } else if (apiErr.status >= 500) {
          setErrorMsg('A server error occurred. Please try again in a moment.');
        } else {
          setErrorMsg(apiErr.message || 'Invalid username or password.');
        }
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Invalid username or password.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full bg-white/95 backdrop-blur-sm border border-slate-200/80 ring-1 ring-slate-900/[0.03] rounded-4xl shadow-xl shadow-slate-900/[0.06] overflow-hidden">
      {/* Subtle Brand Accent Bar */}
      <div className="h-1 w-full bg-gradient-to-r from-blue-600 via-blue-500 to-sky-400" />

      <div className="p-7 sm:p-9 space-y-6">
        {/* Heading */}
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shadow-2xs">
            <svg
              className="w-5 h-5"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={1.8}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"
              />
            </svg>
          </div>
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Welcome back
            </h1>
            <p className="text-xs text-slate-500">
              Sign in to access your inventory workspace
            </p>
          </div>
        </div>

        {/* Error / Lockout Alert */}
        {errorMsg && (
          <div
            role="alert"
            className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 animate-fade-in ${isLocked
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
          >
            <svg
              className={`w-4 h-4 shrink-0 mt-0.5 ${isLocked ? 'text-amber-600' : 'text-rose-600'}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              {isLocked ? (
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                />
              ) : (
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              )}
            </svg>
            <div className="flex-1 space-y-1">
              <p className="font-medium leading-snug">{errorMsg}</p>
              {isLocked && lockoutTimer > 0 && (
                <p className="font-mono text-[11px] text-amber-800 font-semibold tabular-nums">
                  Try again in {Math.floor(lockoutTimer / 60)}m {lockoutTimer % 60}s
                </p>
              )}
            </div>
          </div>
        )}

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={usernameId} className="text-xs font-medium text-slate-700 block">
              Username
            </label>
            <div className="relative">
              <svg
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.75}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
                />
              </svg>
              <input
                id={usernameId}
                name="username"
                type="text"
                autoComplete="username"
                required
                disabled={isLocked || loading}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username"
                className="w-full pl-10 pr-3.5 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-150 hover:border-slate-300 focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 disabled:bg-slate-100 disabled:text-slate-400"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={passwordId} className="text-xs font-medium text-slate-700 block">
              Password
            </label>
            <div className="relative">
              <svg
                className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={1.75}
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                />
              </svg>
              <input
                id={passwordId}
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                disabled={isLocked || loading}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-10 pr-10 py-2.5 bg-slate-50/70 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-150 hover:border-slate-300 focus:bg-white focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 disabled:bg-slate-100 disabled:text-slate-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/40 transition-colors cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? (
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18"
                    />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                    />
                  </svg>
                )}
              </button>
            </div>
          </div>

          <div className="pt-1">
            <Button
              type="submit"
              variant="primary"
              isLoading={loading}
              disabled={isLocked}
              className="w-full py-2.5 rounded-xl text-sm font-semibold shadow-sm shadow-blue-600/20 hover:shadow-md hover:shadow-blue-600/25 transition-all"
            >
              Sign in
            </Button>
          </div>
        </form>

        <p className="text-center text-[11px] text-slate-400 pt-2 border-t border-slate-100">
          Need access or a password reset? Contact your administrator.
        </p>
      </div>
    </div>
  );
}

export default LoginForm;
