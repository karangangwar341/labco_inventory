import type React from 'react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([type="hidden"]):not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled])';

export function focusGridCell(
  container: HTMLElement | null,
  row: number,
  col: number,
): boolean {
  if (!container) return false;
  const cell = container.querySelector<HTMLElement>(
    `[data-grid-row="${row}"][data-grid-col="${col}"]`,
  );
  if (!cell) return false;
  const target = cell.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? (cell.matches(FOCUSABLE_SELECTOR) ? cell : null);
  if (!target) return false;
  target.focus();
  if (target instanceof HTMLInputElement && (target.type === 'number' || target.type === 'text')) {
    try {
      target.select();
    } catch {
      // Ignore selection errors on unsupported input types
    }
  }
  return true;
}

export interface HandleGridKeyDownOptions {
  container: HTMLElement | null;
  row: number;
  col: number;
  rowCount: number;
  colCount: number;
  onEnter?: (row: number, col: number) => void;
}

export function handleGridKeyDown(
  e: React.KeyboardEvent,
  options: HandleGridKeyDownOptions,
): void {
  // Never hijack navigation keys while a custom dropdown/calendar popover is open
  if (typeof document !== 'undefined' && document.querySelector('[data-portal-popover="true"]')) {
    return;
  }

  const { container, row, col, rowCount, colCount, onEnter } = options;
  const target = e.target as HTMLElement | null;
  const isTextInput =
    target instanceof HTMLInputElement &&
    (target.type === 'text' || target.type === 'search');
  const isNumberInput = target instanceof HTMLInputElement && target.type === 'number';
  const isButton = target instanceof HTMLButtonElement;

  const findNextEnabledCol = (targetRow: number, startCol: number, dir: 1 | -1): boolean => {
    let c = startCol + dir;
    while (c >= 0 && c < colCount) {
      if (focusGridCell(container, targetRow, c)) return true;
      c += dir;
    }
    return false;
  };

  if (e.key === 'ArrowRight') {
    if (isTextInput && target.selectionStart !== null && target.selectionStart < target.value.length) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!findNextEnabledCol(row, col, 1) && row < rowCount - 1) {
      findNextEnabledCol(row + 1, -1, 1);
    }
    return;
  }

  if (e.key === 'ArrowLeft') {
    if (isTextInput && target.selectionStart !== null && target.selectionStart > 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (!findNextEnabledCol(row, col, -1) && row > 0) {
      findNextEnabledCol(row - 1, colCount, -1);
    }
    return;
  }

  if (e.key === 'ArrowDown') {
    // Allow Alt+ArrowDown to open a closed Select combobox; plain ArrowDown moves rows like Excel
    if (e.altKey) return;
    if (isNumberInput || isButton || isTextInput) {
      e.preventDefault();
      e.stopPropagation();
      if (row < rowCount - 1) {
        focusGridCell(container, row + 1, col);
      }
    }
    return;
  }

  if (e.key === 'ArrowUp') {
    if (e.altKey) return;
    if (isNumberInput || isButton || isTextInput) {
      e.preventDefault();
      e.stopPropagation();
      if (row > 0) {
        focusGridCell(container, row - 1, col);
      }
    }
    return;
  }

  if (e.key === 'Enter' && !e.shiftKey && onEnter) {
    // Let focused combobox buttons open their dropdown with Space or Alt+Down;
    // pressing Enter on an input triggers Excel-style Enter = new line
    if (isButton && (target.getAttribute('role') === 'combobox' || target.getAttribute('aria-haspopup') === 'listbox')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    onEnter(row, col);
  }
}
