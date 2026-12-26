'use client';

import React from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 flex items-center justify-center p-4 font-sans antialiased">
        <div
          role="alert"
          className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-6 sm:p-8 shadow-sm text-center space-y-5"
        >
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
            <span className="font-mono">500</span>
            <span>·</span>
            <span>Server Error</span>
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-slate-900">Something went wrong</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              Your saved stock records and data are safe. Please try again.
            </p>
          </div>
          {error?.digest && (
            <p className="text-[11px] font-mono text-slate-500">Reference: {error.digest}</p>
          )}
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={() => reset()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Try Again
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.href = '/';
              }}
              className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Go to Home
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
