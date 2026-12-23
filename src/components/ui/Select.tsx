'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
  description?: string;
}

export interface SelectProps
  extends Omit<
    React.SelectHTMLAttributes<HTMLSelectElement>,
    'size' | 'onChange' | 'value' | 'defaultValue'
  > {
  label?: string;
  error?: string;
  helperText?: string;
  options?: SelectOption[];
  placeholder?: string;
  value?: string | number | readonly string[];
  defaultValue?: string | number | readonly string[];
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  size?: 'sm' | 'md' | 'xs';
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  wrapperClassName?: string;
  menuMinWidth?: number;
}

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function parseOptionsFromChildren(
  children: React.ReactNode,
  group?: string,
): SelectOption[] {
  const result: SelectOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;

    if (child.type === React.Fragment) {
      const fragProps = child.props as { children?: React.ReactNode };
      result.push(...parseOptionsFromChildren(fragProps.children, group));
      return;
    }

    if (child.type === 'optgroup') {
      const optGroupProps = child.props as {
        label?: string;
        children?: React.ReactNode;
      };
      result.push(
        ...parseOptionsFromChildren(optGroupProps.children, optGroupProps.label),
      );
      return;
    }

    if (child.type === 'option') {
      const optProps = child.props as {
        value?: string | number;
        disabled?: boolean;
        children?: React.ReactNode;
      };
      const text = extractText(optProps.children);
      const val =
        optProps.value !== undefined ? String(optProps.value) : text;
      result.push({
        value: val,
        label: text || val,
        disabled: Boolean(optProps.disabled),
        group,
      });
    }
  });
  return result;
}

function buildSyntheticChangeEvent(
  value: string,
  name?: string,
  id?: string,
): React.ChangeEvent<HTMLSelectElement> {
  const target = {
    value,
    name: name ?? '',
    id: id ?? '',
  } as unknown as EventTarget & HTMLSelectElement;

  return {
    target,
    currentTarget: target,
    type: 'change',
    bubbles: true,
    cancelable: false,
    defaultPrevented: false,
    eventPhase: 0,
    isTrusted: false,
    timeStamp: Date.now(),
    nativeEvent: new Event('change'),
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    persist: () => {},
    preventDefault: () => {},
    stopPropagation: () => {},
  } as React.ChangeEvent<HTMLSelectElement>;
}

export function Select({
  label,
  error,
  helperText,
  options,
  children,
  placeholder = 'Select an option',
  className = '',
  wrapperClassName = '',
  disabled = false,
  required = false,
  id,
  name,
  value,
  defaultValue,
  onChange,
  size = 'md',
  searchable,
  searchPlaceholder = 'Search...',
  emptyText = 'No matching options',
  menuMinWidth = 180,
  title,
  'aria-label': ariaLabel,
}: SelectProps) {
  const generatedId = useId();
  const selectId = id || generatedId;
  const listboxId = `${selectId}-listbox`;

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    openUpward: boolean;
  }>({
    top: 0,
    left: 0,
    width: menuMinWidth,
    maxHeight: 280,
    openUpward: false,
  });

  const isControlled = value !== undefined;
  const [uncontrolledValue, setUncontrolledValue] = useState<string>(
    defaultValue !== undefined ? String(defaultValue) : '',
  );
  const currentValue = isControlled
    ? value == null
      ? ''
      : String(value)
    : uncontrolledValue;

  const parsedOptions = useMemo<SelectOption[]>(() => {
    if (options) return options;
    return parseOptionsFromChildren(children);
  }, [options, children]);

  const showSearch =
    searchable !== undefined ? searchable : parsedOptions.length >= 8;

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return parsedOptions;
    return parsedOptions.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description?.toLowerCase().includes(q) ?? false) ||
        (opt.group?.toLowerCase().includes(q) ?? false),
    );
  }, [parsedOptions, searchQuery]);

  const groupedOptions = useMemo(() => {
    const groups: Array<{ group: string | null; items: SelectOption[] }> = [];
    const byGroup = new Map<string | null, SelectOption[]>();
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

  const selectedOption = useMemo(
    () => parsedOptions.find((opt) => opt.value === currentValue),
    [parsedOptions, currentValue],
  );

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const margin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const estimatedHeight = Math.min(
      300,
      parsedOptions.length * 36 + (showSearch ? 48 : 0) + 16,
    );
    const openUpward = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    const availableHeight = Math.max(
      140,
      Math.min(300, (openUpward ? spaceAbove : spaceBelow) - 8),
    );
    const width = Math.max(rect.width, menuMinWidth);
    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);

    setMenuPos({
      top: openUpward
        ? Math.max(margin, rect.top - availableHeight - 6)
        : rect.bottom + 6,
      left,
      width,
      maxHeight: availableHeight,
      openUpward,
    });
  }, [parsedOptions.length, showSearch, menuMinWidth]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const selectedIdx = filteredOptions.findIndex(
      (opt) => opt.value === currentValue && !opt.disabled,
    );
    setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : -1);

    const raf = requestAnimationFrame(() => {
      if (showSearch && searchInputRef.current) {
        searchInputRef.current.focus();
      } else {
        menuRef.current?.focus();
      }
    });

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
      setSearchQuery('');
    };

    const handleScrollOrResize = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
    // Intentionally exclude filteredOptions/currentValue from repositioning triggers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, updatePosition, showSearch]);

  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) return;
    const item = listRef.current?.querySelector(
      `[data-option-index="${highlightedIndex}"]`,
    ) as HTMLElement | null;
    item?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex, isOpen]);

  const handleSelectValue = useCallback(
    (nextValue: string) => {
      if (!isControlled) {
        setUncontrolledValue(nextValue);
      }
      if (onChange) {
        onChange(buildSyntheticChangeEvent(nextValue, name, selectId));
      }
      setIsOpen(false);
      setSearchQuery('');
      triggerRef.current?.focus();
    },
    [isControlled, onChange, name, selectId],
  );

  const moveHighlight = (direction: 1 | -1) => {
    if (filteredOptions.length === 0) return;
    let next = highlightedIndex;
    for (let i = 0; i < filteredOptions.length; i++) {
      next =
        (next + direction + filteredOptions.length) % filteredOptions.length;
      if (!filteredOptions[next]?.disabled) {
        setHighlightedIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setIsOpen(false);
      setSearchQuery('');
      triggerRef.current?.focus();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveHighlight(1);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveHighlight(-1);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (
        highlightedIndex >= 0 &&
        filteredOptions[highlightedIndex] &&
        !filteredOptions[highlightedIndex].disabled
      ) {
        handleSelectValue(filteredOptions[highlightedIndex].value);
      }
      return;
    }

    if (e.key === 'Tab') {
      setIsOpen(false);
      setSearchQuery('');
    }
  };

  const sizeClasses =
    size === 'xs'
      ? 'px-2 py-1 pr-6 text-[11px] rounded-md'
      : size === 'sm'
        ? 'px-2.5 py-1.5 pr-8 text-xs rounded-lg'
        : 'px-3.5 py-2 pr-9 text-xs rounded-lg';

  const hasCustomLabelOrMeta = Boolean(label || error || helperText);
  const displayLabel = selectedOption ? selectedOption.label : placeholder;
  const isPlaceholder = !selectedOption;

  let flatIndex = -1;

  const menuPortal =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={menuRef}
            data-portal-popover="true"
            id={listboxId}
            role="listbox"
            tabIndex={-1}
            aria-labelledby={label ? `${selectId}-label` : undefined}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              top: menuPos.openUpward ? undefined : menuPos.top,
              bottom: menuPos.openUpward
                ? window.innerHeight -
                  (triggerRef.current?.getBoundingClientRect().top ?? 0) +
                  6
                : undefined,
              left: menuPos.left,
              width: menuPos.width,
              maxHeight: menuPos.maxHeight,
              zIndex: 9999,
            }}
            className="flex flex-col bg-white border border-slate-200 rounded-xl shadow-xl shadow-slate-900/10 ring-1 ring-slate-900/5 overflow-hidden animate-popover focus:outline-none"
          >
            {showSearch && (
              <div className="p-1.5 border-b border-slate-100 bg-slate-50/70 shrink-0">
                <div className="relative">
                  <svg
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                    />
                  </svg>
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setHighlightedIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full pl-8 pr-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15"
                  />
                </div>
              </div>
            )}

            <div
              ref={listRef}
              className="overflow-y-auto p-1 flex-1 space-y-0.5"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  {emptyText}
                </div>
              ) : (
                groupedOptions.map((grp) => (
                  <div key={grp.group ?? '__default'}>
                    {grp.group && (
                      <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 select-none">
                        {grp.group}
                      </div>
                    )}
                    {grp.items.map((opt) => {
                      flatIndex += 1;
                      const idx = flatIndex;
                      const isSelected = opt.value === currentValue;
                      const isHighlighted = idx === highlightedIndex;

                      return (
                        <button
                          key={`${grp.group ?? ''}-${opt.value}-${idx}`}
                          type="button"
                          role="option"
                          data-option-index={idx}
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => {
                            if (!opt.disabled) setHighlightedIndex(idx);
                          }}
                          onClick={() => {
                            if (!opt.disabled) handleSelectValue(opt.value);
                          }}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors duration-100 ${
                            opt.disabled
                              ? 'text-slate-300 cursor-not-allowed'
                              : isSelected
                                ? 'bg-blue-50 text-blue-700 font-medium cursor-pointer'
                                : isHighlighted
                                  ? 'bg-slate-100 text-slate-900 cursor-pointer'
                                  : 'text-slate-700 hover:bg-slate-100/80 hover:text-slate-900 cursor-pointer'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <span className="block truncate">{opt.label}</span>
                            {opt.description && (
                              <span className="block text-[10px] text-slate-400 truncate mt-0.5">
                                {opt.description}
                              </span>
                            )}
                          </div>
                          {isSelected && (
                            <svg
                              className="w-3.5 h-3.5 text-blue-600 shrink-0"
                              fill="none"
                              viewBox="0 0 24 24"
                              stroke="currentColor"
                              strokeWidth={2.5}
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                d="M5 13l4 4L19 7"
                              />
                            </svg>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body,
        )
      : null;

  const trigger = (
    <div className={`relative ${hasCustomLabelOrMeta ? 'w-full' : 'inline-block w-full'}`}>
      {name && <input type="hidden" name={name} value={currentValue} />}
      {required && !disabled && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          value={currentValue}
          onChange={() => {}}
          required
          className="sr-only pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
        />
      )}
      <button
        ref={triggerRef}
        id={selectId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-required={required || undefined}
        aria-label={ariaLabel}
        title={title || (selectedOption ? selectedOption.label : undefined)}
        disabled={disabled}
        onClick={() => {
          if (!disabled) setIsOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={`w-full text-left flex items-center justify-between bg-white border shadow-2xs transition-all duration-150 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed cursor-pointer ${sizeClasses} ${
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/15'
            : isOpen
              ? 'border-blue-600 ring-2 ring-blue-600/15'
              : 'border-slate-200 hover:border-slate-300'
        } ${isPlaceholder ? 'text-slate-400' : 'text-slate-900'} ${className}`}
      >
        <span className="truncate block flex-1 min-w-0">{displayLabel}</span>
      </button>
      <span
        className={`pointer-events-none absolute inset-y-0 right-0 flex items-center ${
          size === 'xs' ? 'px-1.5' : 'px-2.5'
        } text-slate-400 transition-transform duration-150 ${
          isOpen ? 'rotate-180 text-blue-600' : ''
        }`}
      >
        <svg
          className={size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5'}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M19 9l-7 7-7-7"
          />
        </svg>
      </span>
      {menuPortal}
    </div>
  );

  if (!hasCustomLabelOrMeta) {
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
          id={`${selectId}-label`}
          htmlFor={selectId}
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

export default Select;
