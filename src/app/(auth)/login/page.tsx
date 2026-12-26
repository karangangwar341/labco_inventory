import React, { Suspense } from 'react';
import Image from 'next/image';
import { LoginForm } from '@/features/auth/components/LoginForm';

export const metadata = {
  title: 'Sign In | Labco Instruments',
  description: 'Sign in to Labco Instruments Warehouse Management System.',
};

export default function LoginPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 selection:bg-blue-600 selection:text-white">
      {/* Header */}
      <header className="w-full bg-white/85 backdrop-blur-md border-b border-slate-200/80 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Image
              src="/labco-logo.png"
              alt="Labco Instruments"
              width={160}
              height={42}
              className="h-8 w-auto object-contain"
              priority
            />
            <span className="hidden sm:inline-block h-4 w-px bg-slate-200" aria-hidden="true" />
            <span className="hidden sm:inline-block text-xs font-medium text-slate-500">
              Warehouse Management System
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50/80 border border-emerald-200/70 text-[11px] font-medium text-emerald-700">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            <span>Operational</span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative flex-1 flex items-center justify-center px-4 py-12 overflow-hidden">
        {/* Architectural Grid & Soft Atmospheric Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,rgba(148,163,184,0.12)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.12)_1px,transparent_1px)] bg-[size:36px_36px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[680px] h-[420px] rounded-full bg-blue-400/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 right-1/4 w-[420px] h-[300px] rounded-full bg-sky-300/15 blur-3xl"
        />

        {/* Sign-In Card */}
        <div className="relative w-full max-w-[420px]">
          <Suspense
            fallback={
              <div className="w-full h-[380px] bg-white border border-slate-200/80 rounded-2xl shadow-xl shadow-slate-900/[0.04] animate-pulse" />
            }
          >
            <LoginForm />
          </Suspense>
        </div>
      </main>

      {/* Minimal Footer */}
      <footer className="w-full py-4 text-center text-[11px] text-slate-400 border-t border-slate-200/60 bg-white/50 flex flex-wrap items-center justify-center gap-3">
        <span>© {new Date().getFullYear()} Labco Instruments Pvt. Ltd.</span>
        <span aria-hidden="true">·</span>
        <a href="/privacy" className="hover:text-slate-600 underline">Privacy</a>
        <span aria-hidden="true">·</span>
        <a href="/terms" className="hover:text-slate-600 underline">Terms</a>
      </footer>
    </div>
  );
}
