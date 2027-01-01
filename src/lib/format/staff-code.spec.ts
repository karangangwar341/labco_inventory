import { describe, it, expect } from 'vitest';
import { suggestNextStaffNumber } from './staff-code';

describe('suggestNextStaffNumber', () => {
  it('defaults to EMP-101 when there are no existing staff codes', () => {
    expect(suggestNextStaffNumber([])).toBe('EMP-101');
  });

  it('continues EMP-XXX sequential pattern', () => {
    expect(suggestNextStaffNumber(['EMP-101', 'EMP-102'])).toBe('EMP-103');
  });

  it('preserves zero-padding width and custom prefix', () => {
    expect(suggestNextStaffNumber(['RML-001', 'RML-009'])).toBe('RML-010');
    expect(suggestNextStaffNumber(['LAB-0004'])).toBe('LAB-0005');
  });

  it('picks the most common pattern when mixed codes exist', () => {
    expect(suggestNextStaffNumber(['TEMP-1', 'STF-01', 'STF-02'])).toBe('STF-03');
  });

  it('handles pure numeric codes and expands width naturally', () => {
    expect(suggestNextStaffNumber(['099'])).toBe('100');
  });

  it('falls back to EMP-101 when existing codes have no trailing digits', () => {
    expect(suggestNextStaffNumber(['ALPHA', 'BETA'])).toBe('EMP-101');
  });

  it('avoids case-insensitive collisions', () => {
    expect(suggestNextStaffNumber(['EMP-101', 'emp-102'])).toBe('EMP-103');
  });
});
