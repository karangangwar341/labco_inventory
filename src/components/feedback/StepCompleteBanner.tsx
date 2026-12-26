import React from 'react';

export function AnimatedCheckmark({
  className = 'w-4 h-4 text-emerald-600',
}: {
  className?: string;
}) {
  return (
    <span className="inline-flex items-center justify-center animate-check-pop shrink-0" aria-hidden="true">
      <svg
        className={className}
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        strokeWidth={2.5}
      >
        <path
          className="animate-check-draw"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M5 13l4 4L19 7"
        />
      </svg>
    </span>
  );
}

export function StepCompleteBanner({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="animate-popover p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center justify-between gap-2 shadow-2xs"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-5 h-5 rounded-full bg-emerald-100 flex items-center justify-center shrink-0">
          <AnimatedCheckmark className="w-3.5 h-3.5 text-emerald-700" />
        </span>
        <span className="font-medium">{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="text-emerald-700 hover:text-emerald-900 p-1 rounded-md hover:bg-emerald-100/70 transition-colors cursor-pointer shrink-0"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
}

export default StepCompleteBanner;
