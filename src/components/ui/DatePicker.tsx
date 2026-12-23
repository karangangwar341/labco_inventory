'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface DatePickerProps {
  value?: string;
  onChange: (value: string) => void;
  label?: string;
  error?: string;
  helperText?: string;
  placeholder?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  size?: 'sm' | 'md';
  id?: string;
  name?: string;
  className?: string;
  wrapperClassName?: string;
  'aria-label'?: string;
}

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function parseIsoDate(iso?: string): Date | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [y, m, d] = parts;
  const date = new Date(y, m - 1, d);
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== m - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(iso?: string): string {
  const date = parseIsoDate(iso);
  if (!date) return '';
  return `${String(date.getDate()).padStart(2, '0')} ${SHORT_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

type ViewMode = 'days' | 'months' | 'years';

export function DatePicker({
  value = '',
  onChange,
  label,
  error,
  helperText,
  placeholder = 'Select date',
  min,
  max,
  disabled = false,
  required = false,
  clearable = true,
  size = 'md',
  id,
  name,
  className = '',
  wrapperClassName = '',
  'aria-label': ariaLabel,
}: DatePickerProps) {
  const generatedId = useId();
  const inputId = id || generatedId;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const selectedDate = useMemo(() => parseIsoDate(value), [value]);
  const today = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }, []);
  const todayIso = useMemo(() => toIsoDate(today), [today]);

  const [isOpen, setIsOpen] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('days');
  const [viewYear, setViewYear] = useState(
    selectedDate ? selectedDate.getFullYear() : today.getFullYear(),
  );
  const [viewMonth, setViewMonth] = useState(
    selectedDate ? selectedDate.getMonth() : today.getMonth(),
  );
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    openUpward: boolean;
  }>({
    top: 0,
    left: 0,
    openUpward: false,
  });

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popoverWidth = 280;
    const popoverHeight = 328;
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const openUpward = spaceBelow < popoverHeight && rect.top > popoverHeight;
    const maxLeft = Math.max(margin, window.innerWidth - popoverWidth - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);

    setPos({
      top: openUpward
        ? Math.max(margin, rect.top - popoverHeight - 6)
        : rect.bottom + 6,
      left,
      openUpward,
    });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const base = selectedDate ?? today;
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setViewMode('days');
    updatePosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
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
  }, [isOpen, selectedDate, today, updatePosition]);

  const calendarDays = useMemo(() => {
    const firstOfMonth = new Date(viewYear, viewMonth, 1);
    const startWeekday = firstOfMonth.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

    const cells: Array<{ date: Date; iso: string; inCurrentMonth: boolean }> = [];

    for (let i = startWeekday - 1; i >= 0; i--) {
      const d = new Date(viewYear, viewMonth - 1, daysInPrevMonth - i);
      cells.push({ date: d, iso: toIsoDate(d), inCurrentMonth: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(viewYear, viewMonth, day);
      cells.push({ date: d, iso: toIsoDate(d), inCurrentMonth: true });
    }
    const remaining = 42 - cells.length;
    for (let day = 1; day <= remaining; day++) {
      const d = new Date(viewYear, viewMonth + 1, day);
      cells.push({ date: d, iso: toIsoDate(d), inCurrentMonth: false });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const yearGridStart = Math.floor(viewYear / 12) * 12;
  const yearGrid = useMemo(
    () => Array.from({ length: 12 }, (_, i) => yearGridStart + i),
    [yearGridStart],
  );

  const isDateDisabled = (iso: string) => {
    if (min && iso < min) return true;
    if (max && iso > max) return true;
    return false;
  };

  const handlePrev = () => {
    if (viewMode === 'years') {
      setViewYear((y) => y - 12);
    } else if (viewMode === 'months') {
      setViewYear((y) => y - 1);
    } else if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNext = () => {
    if (viewMode === 'years') {
      setViewYear((y) => y + 12);
    } else if (viewMode === 'months') {
      setViewYear((y) => y + 1);
    } else if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleSelectDate = (iso: string) => {
    if (isDateDisabled(iso)) return;
    onChange(iso);
    setIsOpen(false);
    triggerRef.current?.focus();
  };

  const displayText = formatDisplayDate(value);
  const sizeClasses =
    size === 'sm'
      ? 'px-2.5 py-1.5 text-xs rounded-lg'
      : 'px-3.5 py-2 text-xs rounded-lg';

  const hasMeta = Boolean(label || error || helperText);

  const popover =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            data-portal-popover="true"
            role="dialog"
            aria-label="Choose date"
            style={{
              position: 'fixed',
              top: pos.openUpward ? undefined : pos.top,
              bottom: pos.openUpward
                ? window.innerHeight -
                  (triggerRef.current?.getBoundingClientRect().top ?? 0) +
                  6
                : undefined,
              left: pos.left,
              width: 280,
              zIndex: 9999,
            }}
            className="bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-900/10 ring-1 ring-slate-900/5 p-3 animate-popover select-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-2.5">
              <button
                type="button"
                onClick={handlePrev}
                aria-label={
                  viewMode === 'years'
                    ? 'Previous years'
                    : viewMode === 'months'
                      ? 'Previous year'
                      : 'Previous month'
                }
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
              </button>

              <button
                type="button"
                onClick={() =>
                  setViewMode((prev) =>
                    prev === 'days' ? 'months' : prev === 'months' ? 'years' : 'days',
                  )
                }
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                {viewMode === 'days'
                  ? `${MONTHS[viewMonth]} ${viewYear}`
                  : viewMode === 'months'
                    ? `${viewYear}`
                    : `${yearGridStart} – ${yearGridStart + 11}`}
              </button>

              <button
                type="button"
                onClick={handleNext}
                aria-label={
                  viewMode === 'years'
                    ? 'Next years'
                    : viewMode === 'months'
                      ? 'Next year'
                      : 'Next month'
                }
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>

            {/* Days View */}
            {viewMode === 'days' && (
              <>
                <div className="grid grid-cols-7 gap-0.5 mb-1">
                  {WEEKDAYS.map((day) => (
                    <div
                      key={day}
                      className="text-center text-[10px] font-semibold text-slate-400 py-1 uppercase"
                    >
                      {day}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-0.5">
                  {calendarDays.map((cell) => {
                    const isSelected = cell.iso === value;
                    const isToday = cell.iso === todayIso;
                    const isDisabled = isDateDisabled(cell.iso);

                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => handleSelectDate(cell.iso)}
                        aria-label={cell.date.toDateString()}
                        aria-pressed={isSelected}
                        className={`h-8 w-full rounded-lg text-xs tabular-nums transition-all duration-100 flex items-center justify-center ${
                          isDisabled
                            ? 'text-slate-300 cursor-not-allowed'
                            : isSelected
                              ? 'bg-blue-600 text-white font-semibold shadow-2xs cursor-pointer'
                              : isToday
                                ? 'bg-blue-50 text-blue-700 font-semibold ring-1 ring-inset ring-blue-300 hover:bg-blue-100 cursor-pointer'
                                : cell.inCurrentMonth
                                  ? 'text-slate-700 hover:bg-slate-100 hover:text-slate-900 font-medium cursor-pointer'
                                  : 'text-slate-300 hover:bg-slate-50 hover:text-slate-500 cursor-pointer'
                        }`}
                      >
                        {cell.date.getDate()}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Months View */}
            {viewMode === 'months' && (
              <div className="grid grid-cols-3 gap-1.5 py-2">
                {SHORT_MONTHS.map((m, idx) => {
                  const isCurrent =
                    selectedDate &&
                    selectedDate.getFullYear() === viewYear &&
                    selectedDate.getMonth() === idx;
                  const isThisMonth =
                    today.getFullYear() === viewYear && today.getMonth() === idx;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setViewMonth(idx);
                        setViewMode('days');
                      }}
                      className={`py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-blue-600 text-white font-semibold'
                          : isThisMonth
                            ? 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200'
                            : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Years View */}
            {viewMode === 'years' && (
              <div className="grid grid-cols-3 gap-1.5 py-2">
                {yearGrid.map((yr) => {
                  const isCurrent =
                    selectedDate && selectedDate.getFullYear() === yr;
                  const isThisYear = today.getFullYear() === yr;
                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setViewYear(yr);
                        setViewMode('months');
                      }}
                      className={`py-2.5 rounded-lg text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-blue-600 text-white font-semibold'
                          : isThisYear
                            ? 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200'
                            : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Footer */}
            <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isDateDisabled(todayIso)}
                onClick={() => handleSelectDate(todayIso)}
                className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 hover:bg-blue-50 px-2 py-1 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Today
              </button>
              {clearable && value ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setIsOpen(false);
                  }}
                  className="text-[11px] font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 px-2 py-1 rounded-md transition-colors cursor-pointer"
                >
                  Clear
                </button>
              ) : (
                <span className="text-[10px] text-slate-400">
                  {displayText || 'No date'}
                </span>
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  const trigger = (
    <div className={`relative ${hasMeta ? 'w-full' : 'inline-block w-full'}`}>
      {name && <input type="hidden" name={name} value={value} />}
      {required && !disabled && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          onChange={() => {}}
          required
          className="sr-only pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
        />
      )}
      <button
        ref={triggerRef}
        id={inputId}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || label || placeholder}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-required={required || undefined}
        onClick={() => {
          if (!disabled) setIsOpen((prev) => !prev);
        }}
        className={`w-full flex items-center justify-between gap-2 bg-white border shadow-2xs transition-all duration-150 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed cursor-pointer ${sizeClasses} ${
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15'
            : isOpen
              ? 'border-blue-600 ring-2 ring-blue-600/15'
              : 'border-slate-200 hover:border-slate-300'
        } ${displayText ? 'text-slate-900' : 'text-slate-400'} ${className}`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <svg
            className={`w-3.5 h-3.5 shrink-0 ${
              isOpen ? 'text-blue-600' : 'text-slate-400'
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
          <span className="truncate tabular-nums">
            {displayText || placeholder}
          </span>
        </span>
        {clearable && value && !disabled ? (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear date"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
                e.preventDefault();
                onChange('');
              }
            }}
            className="text-slate-400 hover:text-slate-600 p-0.5 -mr-1 rounded hover:bg-slate-100 transition-colors shrink-0"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </span>
        ) : null}
      </button>
      {popover}
    </div>
  );

  if (!hasMeta) {
    return wrapperClassName ? (
      <div className={wrapperClassName}>{trigger}</div>
    ) : (
      trigger
    );
  }

  return (
    <div className={`space-y-1.5 w-full text-left ${wrapperClassName}`}>
      {label && (
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-slate-700 block tracking-tight"
        >
          {label}
          {required && <span className="text-rose-500 ml-1">*</span>}
        </label>
      )}
      {trigger}
      {error && <p className="text-[11px] text-rose-600 font-medium">{error}</p>}
      {helperText && !error && (
        <p className="text-[11px] text-slate-500 leading-normal">{helperText}</p>
      )}
    </div>
  );
}

export default DatePicker;
