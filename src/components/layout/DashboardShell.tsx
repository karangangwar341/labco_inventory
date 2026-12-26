'use client';

import React, { Suspense, useState } from 'react';
import { usePathname } from 'next/navigation';
import AppSidebar from './AppSidebar';
import TopBar from './TopBar';
import { NavigationProgress } from '../feedback/NavigationProgress';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const pathname = usePathname();

  return (
    <div className="min-h-screen min-w-0 flex overflow-x-clip bg-slate-50/60 text-slate-900 antialiased font-sans">
      <Suspense fallback={null}>
        <NavigationProgress />
      </Suspense>

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-blue-600 focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* Primary Sidebar (Desktop persistent 248px, Mobile drawer) */}
      <AppSidebar
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      />

      {/* Main Viewport Region */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Top Bar */}
        <Suspense fallback={<div className="h-16 border-b border-slate-200/80 bg-white/95" />}>
          <TopBar onOpenMobileMenu={() => setMobileMenuOpen(true)} />
        </Suspense>

        {/* Content Region */}
        <main
          id="main-content"
          tabIndex={-1}
          className="dashboard-content bg-slate-50/60 sm:bg-grid-pattern min-w-0 flex-1 overflow-x-clip p-3 sm:p-7 lg:p-9 print:p-0 print:bg-white focus:outline-none"
        >
          <div key={pathname} className="mx-auto w-full max-w-[1600px] min-w-0 space-y-5 sm:space-y-6 animate-page-enter">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

export default DashboardShell;
