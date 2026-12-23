'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ActiveFilterChip {
  key: string;
  label: string;
  value: string;
  onRemove: () => void;
}

export interface FilterToolbarProps {
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  dateControl?: React.ReactNode;
  filtersContent?: React.ReactNode;
  activeFilterCount?: number;
  onResetAll?: () => void;
  hasActiveFilters?: boolean;
  chips?: ActiveFilterChip[];
  className?: string;
  rightSlot?: React.ReactNode;
}

export function FilterToolbar({
  searchValue = '',
  onSearchChange,
  searchPlaceholder = 'Search...',
  dateControl,
  filtersContent,
  activeFilterCount = 0,
  onResetAll,
  hasActiveFilters = false,
  chips = [],
  className = '',
  rightSlot,
}: FilterToolbarProps) {
  const [isFiltersOpen, setIsFiltersOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; openUpward: boolean }>({
    top: 0,
    left: 0,
    openUpward: false,
  });

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    const height = 280;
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
    if (!isFiltersOpen) return;
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      // Keep open when selecting from nested portal Select/DatePicker popovers
      if (target.closest('[data-portal-popover="true"]')) {
        return;
      }
      setIsFiltersOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Yield Escape to any child portal popover (e.g., Select/DatePicker opened inside Filters)
        if (popoverRef.current) {
          const popovers = document.querySelectorAll('[data-portal-popover="true"]');
          if (popovers.length > 0 && popovers[popovers.length - 1] !== popoverRef.current) return;
        }
        e.stopImmediatePropagation();
        setIsFiltersOpen(false);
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
  }, [isFiltersOpen, updatePosition]);

  const filtersPopover =
    isFiltersOpen && filtersContent && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            data-portal-popover="true"
            role="dialog"
            aria-label="Filters"
            style={{
              position: 'fixed',
              top: pos.openUpward ? undefined : pos.top,
              bottom: pos.openUpward
                ? window.innerHeight - (triggerRef.current?.getBoundingClientRect().top ?? 0) + 6
                : undefined,
              left: pos.left,
              width: Math.min(320, window.innerWidth - 16),
              zIndex: 9985,
            }}
            className="bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-900/10 ring-1 ring-slate-900/5 overflow-hidden animate-popover max-h-[75vh] flex flex-col"
          >
            <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/60 shrink-0">
              <span className="text-xs font-semibold text-slate-900">Filters</span>
              {onResetAll && activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={onResetAll}
                  className="text-[11px] font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
            <div className="p-3.5 space-y-3 overflow-y-auto flex-1">{filtersContent}</div>
            <div className="flex justify-end px-3.5 py-2 border-t border-slate-100 bg-slate-50/50 shrink-0">
              <button
                type="button"
                onClick={() => setIsFiltersOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        {/* Expanding Search Input */}
        {onSearchChange && (
          <div className="relative flex-1 min-w-0">
            <svg
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              value={searchValue}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 shadow-2xs transition-all focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
            />
            {searchValue && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded hover:bg-slate-100 cursor-pointer"
              >
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        )}

        {/* Right Controls */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
          {dateControl}

          {filtersContent && (
            <button
              ref={triggerRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={isFiltersOpen}
              onClick={() => setIsFiltersOpen((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium shadow-2xs transition-all duration-150 cursor-pointer whitespace-nowrap ${
                isFiltersOpen || activeFilterCount > 0
                  ? 'bg-blue-50/70 border-blue-300 text-blue-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.9}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-semibold tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </button>
          )}

          {rightSlot}

          {hasActiveFilters && onResetAll && (
            <button
              type="button"
              onClick={onResetAll}
              className="px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Conditional Active Filter Chips */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 animate-fade-in">
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-slate-100 border border-slate-200/80 text-[11px] text-slate-700"
            >
              <span className="text-slate-500">{chip.label}:</span>
              <span className="font-medium text-slate-900">{chip.value}</span>
              <button
                type="button"
                onClick={chip.onRemove}
                aria-label={`Remove ${chip.label} filter`}
                className="p-0.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/80 transition-colors cursor-pointer"
              >
                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </span>
          ))}
          {onResetAll && chips.length > 1 && (
            <button
              type="button"
              onClick={onResetAll}
              className="text-[11px] font-medium text-slate-500 hover:text-blue-600 px-1.5 py-0.5 cursor-pointer"
            >
              Clear all
            </button>
          )}
        </div>
      )}

      {filtersPopover}
    </div>
  );
}
