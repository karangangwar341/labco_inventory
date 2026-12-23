'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatePicker } from '../ui/DatePicker';

export type DateQuickFilter =
  | 'TODAY'
  | 'YESTERDAY'
  | 'LAST_WEEK'
  | 'LAST_MONTH'
  | 'CUSTOM'
  | 'ALL';

export interface DateQuickFilterBarProps {
  value?: DateQuickFilter;
  activeFilter?: DateQuickFilter;
  onChange?: (filter: DateQuickFilter) => void;
  onFilterChange?: (filter: DateQuickFilter) => void;
  customStart?: string;
  customEnd?: string;
  onCustomStartChange?: (date: string) => void;
  onCustomEndChange?: (date: string) => void;
  totalOlderCount?: number;
  olderRecordsCount?: number;
  onViewOlder?: () => void;
  onViewAll?: () => void;
  className?: string;
  compact?: boolean;
  variant?: 'popover' | 'pills';
}

const PRESET_OPTIONS: { key: DateQuickFilter; label: string; shortLabel: string }[] = [
  { key: 'TODAY', label: 'Today', shortLabel: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday', shortLabel: 'Yesterday' },
  { key: 'LAST_WEEK', label: 'Last 7 days', shortLabel: 'Last 7 days' },
  { key: 'LAST_MONTH', label: 'Last 30 days', shortLabel: 'Last 30 days' },
  { key: 'ALL', label: 'All time', shortLabel: 'All time' },
];

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  return `${String(parts[2]).padStart(2, '0')} ${SHORT_MONTHS[parts[1] - 1]}`;
}

export function getDateRangeFromFilter(
  filter: DateQuickFilter,
  customStart?: string,
  customEnd?: string,
): { startDate?: string; endDate?: string } {
  if (filter === 'ALL') {
    return { startDate: undefined, endDate: undefined };
  }

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (filter === 'TODAY') {
    return {
      startDate: todayStart.toISOString(),
      endDate: todayEnd.toISOString(),
    };
  }

  if (filter === 'YESTERDAY') {
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    const yesterdayEnd = new Date(todayEnd);
    yesterdayEnd.setDate(yesterdayEnd.getDate() - 1);
    return {
      startDate: yesterdayStart.toISOString(),
      endDate: yesterdayEnd.toISOString(),
    };
  }

  if (filter === 'LAST_WEEK') {
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - 7);
    return {
      startDate: weekStart.toISOString(),
      endDate: todayEnd.toISOString(),
    };
  }

  if (filter === 'LAST_MONTH') {
    const monthStart = new Date(todayStart);
    monthStart.setDate(monthStart.getDate() - 30);
    return {
      startDate: monthStart.toISOString(),
      endDate: todayEnd.toISOString(),
    };
  }

  if (filter === 'CUSTOM') {
    let startIso: string | undefined;
    let endIso: string | undefined;

    if (customStart) {
      const parts = customStart.split('-').map(Number);
      if (parts.length === 3 && !parts.some(isNaN)) {
        const d = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
        startIso = d.toISOString();
      }
    }
    if (customEnd) {
      const parts = customEnd.split('-').map(Number);
      if (parts.length === 3 && !parts.some(isNaN)) {
        const d = new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999);
        endIso = d.toISOString();
      }
    }
    return { startDate: startIso, endDate: endIso };
  }

  return { startDate: undefined, endDate: undefined };
}

export function isDateInRange(
  dateValue: string | Date | null | undefined,
  filter: DateQuickFilter,
  customStart?: string,
  customEnd?: string,
): boolean {
  if (filter === 'ALL') return true;
  if (!dateValue) return false;

  const itemDate = new Date(dateValue);
  if (isNaN(itemDate.getTime())) return true;

  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (filter === 'TODAY') {
    return itemDate >= todayStart && itemDate <= todayEnd;
  }

  if (filter === 'YESTERDAY') {
    const yesterdayStart = new Date(todayStart);
    yesterdayStart.setDate(yesterdayStart.getDate() - 1);
    const yesterdayEnd = new Date(todayEnd);
    yesterdayEnd.setDate(yesterdayEnd.getDate() - 1);
    return itemDate >= yesterdayStart && itemDate <= yesterdayEnd;
  }

  if (filter === 'LAST_WEEK') {
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - 7);
    return itemDate >= weekStart && itemDate <= todayEnd;
  }

  if (filter === 'LAST_MONTH') {
    const monthStart = new Date(todayStart);
    monthStart.setDate(monthStart.getDate() - 30);
    return itemDate >= monthStart && itemDate <= todayEnd;
  }

  if (filter === 'CUSTOM') {
    if (!customStart && !customEnd) return true;
    if (customStart) {
      const cStart = new Date(`${customStart}T00:00:00`);
      if (itemDate < cStart) return false;
    }
    if (customEnd) {
      const cEnd = new Date(`${customEnd}T23:59:59.999`);
      if (itemDate > cEnd) return false;
    }
    return true;
  }

  return true;
}

export function DateQuickFilterBar({
  value,
  activeFilter,
  onChange,
  onFilterChange,
  customStart = '',
  customEnd = '',
  onCustomStartChange,
  onCustomEndChange,
  totalOlderCount = 0,
  olderRecordsCount = 0,
  onViewOlder,
  onViewAll,
  className = '',
  variant = 'popover',
}: DateQuickFilterBarProps) {
  const effectiveValue = value ?? activeFilter ?? 'TODAY';
  const effectiveOnChange = onChange ?? onFilterChange ?? (() => {});
  const effectiveOnViewOlder = onViewOlder ?? onViewAll;
  const effectiveOlderCount = totalOlderCount || olderRecordsCount;

  const [isOpen, setIsOpen] = useState(false);
  const [showCustomInputs, setShowCustomInputs] = useState(effectiveValue === 'CUSTOM');
  const [pos, setPos] = useState<{ top: number; left: number; openUpward: boolean }>({
    top: 0,
    left: 0,
    openUpward: false,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = 304;
    const height = 276;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const openUpward = spaceBelow < height && rect.top > height;
    const preferredLeft = rect.right - width;
    const left = Math.min(
      Math.max(margin, preferredLeft),
      Math.max(margin, window.innerWidth - width - margin),
    );
    setPos({
      top: openUpward ? Math.max(margin, rect.top - height - 6) : rect.bottom + 6,
      left,
      openUpward,
    });
  }, []);

  useEffect(() => {
    if (!isOpen || variant !== 'popover') return;
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      // Keep open when interacting with nested portal popovers (e.g., DatePicker calendar)
      if (target.closest('[data-portal-popover="true"]')) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Yield Escape to any child portal popover (e.g., DatePicker calendar)
        if (popoverRef.current && document.querySelectorAll('[data-portal-popover="true"]').length > 1) {
          const popovers = document.querySelectorAll('[data-portal-popover="true"]');
          if (popovers[popovers.length - 1] !== popoverRef.current) return;
        }
        e.stopImmediatePropagation();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen, variant, updatePosition]);

  const activeLabel = (() => {
    if (effectiveValue === 'CUSTOM') {
      if (customStart && customEnd) {
        return `${formatShortDate(customStart)} – ${formatShortDate(customEnd)}`;
      }
      if (customStart) return `From ${formatShortDate(customStart)}`;
      if (customEnd) return `Until ${formatShortDate(customEnd)}`;
      return 'Custom range';
    }
    return PRESET_OPTIONS.find((opt) => opt.key === effectiveValue)?.shortLabel ?? 'Today';
  })();

  const isFilteredFromDefault = effectiveValue !== 'ALL';

  // Legacy horizontal pill strip (only when explicitly requested)
  if (variant === 'pills') {
    const options: { key: DateQuickFilter; label: string }[] = [
      { key: 'TODAY', label: 'Today' },
      { key: 'YESTERDAY', label: 'Yesterday' },
      { key: 'LAST_WEEK', label: 'Last Week' },
      { key: 'LAST_MONTH', label: 'Last Month' },
      { key: 'CUSTOM', label: 'Custom Date' },
      { key: 'ALL', label: 'All Time' },
    ];

    return (
      <div className={`space-y-2 ${className}`}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap scrollbar-none pb-1 sm:pb-0 sm:flex-wrap flex-1 min-w-0">
            <span className="text-slate-500 font-medium mr-1.5 text-xs shrink-0">
              Date:
            </span>
            {options.map((opt) => {
              const isSelected = effectiveValue === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    effectiveOnChange(opt.key);
                    setShowCustomInputs(opt.key === 'CUSTOM');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium shrink-0 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600 text-white shadow-2xs font-semibold'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {effectiveOlderCount > 0 && effectiveValue === 'TODAY' && (
            <button
              type="button"
              onClick={() => {
                if (effectiveOnViewOlder) effectiveOnViewOlder();
                else effectiveOnChange('LAST_WEEK');
              }}
              className="w-full sm:w-auto sm:ml-auto inline-flex items-center justify-between sm:justify-start gap-1 px-2.5 py-1 sm:py-0.5 rounded-lg sm:rounded-full bg-amber-50 border border-amber-200/90 text-[11px] text-amber-800 hover:bg-amber-100 transition-colors cursor-pointer mt-1 sm:mt-0"
              title="Older records exist in the database. Click to expand."
            >
              <span>⚡ {effectiveOlderCount} older record(s)</span>
              <span className="underline font-semibold">View</span>
            </button>
          )}
        </div>

        {showCustomInputs && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 animate-fade-in">
            <div className="flex items-center justify-between sm:justify-start gap-1.5 flex-1">
              <span className="text-slate-500 text-[11px] font-medium shrink-0">From:</span>
              <DatePicker
                size="sm"
                value={customStart}
                max={customEnd || undefined}
                onChange={(val) => onCustomStartChange?.(val)}
                placeholder="Start date"
                wrapperClassName="flex-1 sm:w-40 sm:flex-none"
              />
            </div>
            <div className="flex items-center justify-between sm:justify-start gap-1.5 flex-1">
              <span className="text-slate-500 text-[11px] font-medium shrink-0">To:</span>
              <DatePicker
                size="sm"
                value={customEnd}
                min={customStart || undefined}
                onChange={(val) => onCustomEndChange?.(val)}
                placeholder="End date"
                wrapperClassName="flex-1 sm:w-40 sm:flex-none"
              />
            </div>
            {(customStart || customEnd) && (
              <button
                type="button"
                onClick={() => {
                  onCustomStartChange?.('');
                  onCustomEndChange?.('');
                }}
                className="text-[11px] text-slate-500 hover:text-rose-600 font-medium px-2 py-1 self-end sm:self-center cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Default minimalist single-button popover mode
  const popoverPortal =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            data-portal-popover="true"
            role="dialog"
            aria-label="Select date range"
            style={{
              position: 'fixed',
              top: pos.openUpward ? undefined : pos.top,
              bottom: pos.openUpward
                ? window.innerHeight - (triggerRef.current?.getBoundingClientRect().top ?? 0) + 6
                : undefined,
              left: pos.left,
              width: 304,
              zIndex: 9990,
            }}
            className="bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-900/10 ring-1 ring-slate-900/5 overflow-hidden animate-popover"
          >
            {/* Quick Presets */}
            <div className="p-2 border-b border-slate-100">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Quick range
              </div>
              <div className="grid grid-cols-2 gap-1">
                {PRESET_OPTIONS.map((opt) => {
                  const isSelected = effectiveValue === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => {
                        effectiveOnChange(opt.key);
                        setIsOpen(false);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs text-left font-medium transition-colors flex items-center justify-between cursor-pointer ${
                        isSelected
                          ? 'bg-blue-50 text-blue-700 font-semibold'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {isSelected && (
                        <svg className="w-3.5 h-3.5 text-blue-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Range */}
            <div className="p-3 space-y-2.5 bg-slate-50/50">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Custom range
                </span>
                {(customStart || customEnd) && (
                  <button
                    type="button"
                    onClick={() => {
                      onCustomStartChange?.('');
                      onCustomEndChange?.('');
                      if (effectiveValue === 'CUSTOM') effectiveOnChange('ALL');
                    }}
                    className="text-[11px] font-medium text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <DatePicker
                  size="sm"
                  label="From"
                  value={customStart}
                  max={customEnd || undefined}
                  placeholder="Start"
                  onChange={(val) => {
                    onCustomStartChange?.(val);
                    if (val) effectiveOnChange('CUSTOM');
                  }}
                />
                <DatePicker
                  size="sm"
                  label="To"
                  value={customEnd}
                  min={customStart || undefined}
                  placeholder="End"
                  onChange={(val) => {
                    onCustomEndChange?.(val);
                    if (val) effectiveOnChange('CUSTOM');
                  }}
                />
              </div>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium shadow-2xs transition-all duration-150 cursor-pointer whitespace-nowrap ${
          isOpen
            ? 'bg-blue-50/70 border-blue-500 text-blue-700 ring-2 ring-blue-600/15'
            : isFilteredFromDefault
              ? 'bg-white border-slate-200 text-slate-900 hover:border-slate-300'
              : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900'
        }`}
      >
        <svg
          className={`w-3.5 h-3.5 shrink-0 ${
            isOpen || isFilteredFromDefault ? 'text-blue-600' : 'text-slate-400'
          }`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.9}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
          />
        </svg>
        <span className="tabular-nums">{activeLabel}</span>
        <svg
          className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-blue-600' : ''
          }`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {effectiveOlderCount > 0 && effectiveValue === 'TODAY' && (
        <button
          type="button"
          onClick={() => {
            if (effectiveOnViewOlder) effectiveOnViewOlder();
            else effectiveOnChange('LAST_WEEK');
          }}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-amber-50 border border-amber-200/90 text-[11px] text-amber-800 hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
          title="Older records exist. Click to expand."
        >
          <span>+{effectiveOlderCount} older</span>
          <span className="underline font-semibold">View</span>
        </button>
      )}

      {popoverPortal}
    </div>
  );
}
