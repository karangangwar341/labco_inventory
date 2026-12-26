import React from 'react';

type SkeletonVariant = 'dashboard' | 'table' | 'cards' | 'list' | 'form';

function Bone({ className }: { className: string }) {
  return <div className={`rounded-lg skeleton-shimmer ${className}`} aria-hidden="true" />;
}

export function PageSkeleton({
  variant = 'table',
  label = 'Loading page...',
}: {
  variant?: SkeletonVariant;
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      className="space-y-6 animate-fade-in"
    >
      <span className="sr-only">{label}</span>

      {/* Header skeleton */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200/80 pb-4 sm:pb-5">
        <div className="space-y-2">
          <Bone className="h-6 w-48" />
          <Bone className="h-3.5 w-64 max-w-full" />
        </div>
        <div className="flex items-center gap-2">
          <Bone className="h-9 w-28" />
          <Bone className="h-9 w-32" />
        </div>
      </div>

      {variant === 'dashboard' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Bone className="h-24 rounded-xl" />
            <Bone className="h-24 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <Bone className="h-5 w-40" />
              <div className="space-y-3">
                <Bone className="h-14" />
                <Bone className="h-14" />
                <Bone className="h-14" />
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <Bone className="h-5 w-32" />
              <div className="space-y-3">
                <Bone className="h-14" />
                <Bone className="h-14" />
                <Bone className="h-14" />
              </div>
            </div>
          </div>
        </>
      )}

      {variant === 'table' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <Bone className="h-9 w-64 max-w-full" />
            <div className="flex items-center gap-2">
              <Bone className="h-9 w-28" />
              <Bone className="h-9 w-28" />
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="p-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  <Bone className="h-4 w-48 max-w-full" />
                  <Bone className="h-3 w-72 max-w-full" />
                </div>
                <Bone className="h-6 w-20 rounded-full shrink-0" />
                <Bone className="h-8 w-20 shrink-0 hidden sm:block" />
              </div>
            ))}
          </div>
        </div>
      )}

      {variant === 'cards' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <Bone className="h-4 w-36" />
                <Bone className="h-5 w-16 rounded-full" />
              </div>
              <Bone className="h-3 w-48 max-w-full" />
              <Bone className="h-3 w-32" />
              <div className="pt-2 flex justify-end gap-2">
                <Bone className="h-8 w-20" />
                <Bone className="h-8 w-16" />
              </div>
            </div>
          ))}
        </div>
      )}

      {variant === 'list' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <Bone className="h-5 w-36" />
            <Bone className="h-9 w-56 max-w-full" />
          </div>
          <div className="divide-y divide-slate-100">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Bone className="h-4 w-40" />
                    <Bone className="h-5 w-16 rounded-full" />
                  </div>
                  <Bone className="h-3 w-64 max-w-full" />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Bone className="h-8 w-24" />
                  <Bone className="h-8 w-16" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {variant === 'form' && (
        <div className="max-w-3xl bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <Bone className="h-5 w-44" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Bone className="h-10" />
            <Bone className="h-10" />
          </div>
          <Bone className="h-24" />
          <div className="flex justify-end gap-2 pt-2">
            <Bone className="h-9 w-24" />
            <Bone className="h-9 w-32" />
          </div>
        </div>
      )}
    </div>
  );
}

export default PageSkeleton;
