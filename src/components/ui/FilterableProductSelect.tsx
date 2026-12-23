'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface FilterableSelectOption {
  value: string;
  label: string;
  group?: string;
}

interface FilterableProductSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: FilterableSelectOption[];
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}

export function FilterableProductSelect({
  value,
  onChange,
  options,
  placeholder = 'Select a product...',
  emptyText = 'No matching products',
  disabled = false,
  required = false,
  className = '',
}: FilterableProductSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 260,
  });

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query]);

  const groupedOptions = useMemo(() => {
    const groups: Array<{ group: string | null; items: FilterableSelectOption[] }> = [];
    const byGroup = new Map<string | null, FilterableSelectOption[]>();
    for (const opt of filteredOptions) {
      const key = opt.group || null;
      const list = byGroup.get(key) || [];
      list.push(opt);
      byGroup.set(key, list);
    }
    for (const [group, items] of byGroup.entries()) {
      groups.push({ group, items });
    }
    return groups;
  }, [filteredOptions]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuHeight = 260;
    const openUpward = spaceBelow < menuHeight && rect.top > menuHeight;
    setMenuPos({
      top: openUpward ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4,
      left: Math.min(rect.left, Math.max(8, window.innerWidth - Math.max(rect.width, 260) - 8)),
      width: Math.max(rect.width, 260),
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = requestAnimationFrame(() => searchInputRef.current?.focus());

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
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
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen]);

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setIsOpen(false);
    setQuery('');
  };

  return (
    <div className={`relative w-full min-w-0 ${className}`}>
      {/* Hidden native input for HTML5 required form validation */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          onChange={() => {}}
          required
          className="sr-only"
        />
      )}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setQuery('');
          setIsOpen((prev) => !prev);
        }}
        className={`w-full min-w-0 overflow-hidden flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border rounded-lg text-xs font-medium text-left shadow-2xs transition-colors ${
          isOpen
            ? 'border-blue-600 ring-1 ring-blue-600'
            : 'border-slate-200 hover:border-slate-300'
        } ${disabled ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'text-slate-900 cursor-pointer'}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedOption ? 'text-slate-900' : 'text-slate-500'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <svg className="w-3.5 h-3.5 text-slate-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            data-portal-popover="true"
            style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}
            className="fixed z-[9999] rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
          >
            <div className="p-1.5 border-b border-slate-100 bg-slate-50">
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Type to filter..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
            <div className="max-h-56 overflow-y-auto py-1 text-xs">
              {value && (
                <button
                  type="button"
                  onClick={() => handleSelect('')}
                  className="w-full text-left px-3 py-1.5 text-slate-400 hover:bg-slate-50"
                >
                  {placeholder}
                </button>
              )}
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-3 text-center text-slate-400">{emptyText}</div>
              ) : (
                groupedOptions.map((grp, gIdx) => (
                  <div key={grp.group || `g-${gIdx}`}>
                    {grp.group && (
                      <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-slate-50/70">
                        {grp.group}
                      </div>
                    )}
                    {grp.items.map((opt) => {
                      const isSelected = opt.value === value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => handleSelect(opt.value)}
                          className={`w-full text-left px-3 py-1.5 truncate transition-colors ${
                            isSelected
                              ? 'bg-blue-50 text-blue-700 font-semibold'
                              : 'text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
