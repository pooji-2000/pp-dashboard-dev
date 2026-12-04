import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_START, usePeriod } from '../src/lib/dashboard';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('date shortcuts preserve the requested period, not just demo coverage', () => {
  it.each([
    ['today', '2026-01-23'],
    ['month', '2026-01-01'],
    ['year', '2026-01-01'],
  ] as const)('%s selects calendar dates at the history boundary', (preset, startDate) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 23, 12));
    const { result } = renderHook(() => usePeriod());
    act(() => result.current.applyPreset(preset));
    expect(result.current.startDate).toBe(startDate);
    expect(result.current.endDate).toBe('2026-01-23');
  });

  it('month/year use the selected calendar period after January', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 5, 12));
    const { result } = renderHook(() => usePeriod());
    act(() => result.current.applyPreset('month'));
    expect(result.current.startDate).toBe('2026-03-01');
    act(() => result.current.applyPreset('year'));
    expect(result.current.startDate).toBe('2026-01-01');
    expect(result.current.endDate).toBe('2026-03-05');
  });

  it('rolling and custom windows can cross or precede the coverage boundary', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 23, 12));
    const { result } = renderHook(() => usePeriod());
    expect(DATA_START).toBe('2026-01-21');
    act(() => result.current.applyDays(7));
    expect(result.current.startDate).toBe('2026-01-17');
    expect(result.current.endDate).toBe('2026-01-23');
    act(() => {
      result.current.setStartDate('2026-01-01');
      result.current.setEndDate('2026-01-20');
    });
    expect(result.current.noSeededHistory).toBe(true);
    expect(result.current.startDate).toBe('2026-01-01');
    expect(result.current.endDate).toBe('2026-01-20');
  });

  it('does not move a pre-history Today selection into the demo period', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 20, 12));
    const { result } = renderHook(() => usePeriod());
    act(() => result.current.applyPreset('today'));
    expect(result.current.startDate).toBe('2026-01-20');
    expect(result.current.endDate).toBe('2026-01-20');
    expect(result.current.noSeededHistory).toBe(true);
  });
});
