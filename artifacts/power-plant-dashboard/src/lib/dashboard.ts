import { useEffect, useRef, useState } from 'react';

export const DATA_START = '2026-01-21';
export const COUNTRIES = ['Sri Lanka', 'Nepal', 'Bangladesh'] as const;

export function toDateInput(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function usePeriod({ refreshDefaultOnDayChange = false }: { refreshDefaultOnDayChange?: boolean } = {}) {
  const today = toDateInput(new Date());
  const [startDate, setStartDate] = useState(DATA_START);
  const [endDate, setEndDate] = useState(today < DATA_START ? DATA_START : today);
  const manuallySelectedPeriod = useRef(false);
  const lastObservedDay = useRef(today);
  const setStartDateManually = (value: string) => {
    manuallySelectedPeriod.current = true;
    setStartDate(value);
  };
  const setEndDateManually = (value: string) => {
    manuallySelectedPeriod.current = true;
    setEndDate(value);
  };
  const applyDays = (days: number) => {
    manuallySelectedPeriod.current = true;
    const end = new Date();
    const start = new Date(end);
    start.setDate(start.getDate() - days + 1);
    setStartDate(toDateInput(start));
    setEndDate(toDateInput(end));
  };
  const applyPreset = (preset: 'today' | 'month' | 'year') => {
    manuallySelectedPeriod.current = true;
    const end = new Date();
    const start = new Date(end);
    if (preset === 'month') start.setDate(1);
    if (preset === 'year') start.setMonth(0, 1);
    const startValue = toDateInput(start);
    const endValue = toDateInput(end);
    setStartDate(startValue);
    setEndDate(endValue);
  };
  useEffect(() => {
    if (!refreshDefaultOnDayChange) return;

    const refreshIfDayChanged = () => {
      const currentDay = toDateInput(new Date());
      if (currentDay === lastObservedDay.current) return;
      lastObservedDay.current = currentDay;
      if (!manuallySelectedPeriod.current) {
        setEndDate(currentDay < DATA_START ? DATA_START : currentDay);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshIfDayChanged();
    };
    let timeout: ReturnType<typeof setTimeout>;
    const scheduleNextMidnight = () => {
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timeout = setTimeout(() => {
        refreshIfDayChanged();
        scheduleNextMidnight();
      }, nextMidnight.getTime() - now.getTime() + 50);
    };

    scheduleNextMidnight();
    window.addEventListener('focus', refreshIfDayChanged);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('focus', refreshIfDayChanged);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshDefaultOnDayChange]);
  const noSeededHistory = endDate < DATA_START;
  return { startDate, endDate, setStartDate: setStartDateManually, setEndDate: setEndDateManually, applyDays, applyPreset, noSeededHistory };
}

export function formatNumber(value?: number | null, digits = 1) {
  if (value == null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value);
}

export function formatDate(value: string, options?: Intl.DateTimeFormatOptions) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-US', options ?? { month: 'short', day: 'numeric' });
}

export function csvDownload<T extends object>(filename: string, rows: T[]) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const quote = (value: unknown) => {
    const text = String(value ?? '');
    const isNumericValue = typeof value === 'number' || typeof value === 'bigint';
    const startsWithFormulaMarker = /^[=+\-@＝＋－＠]/u.test(text.trimStart());
    const startsWithControlCharacter = /^[\t\r\n]/u.test(text);
    // Quoting protects CSV structure; the apostrophe prevents spreadsheets from evaluating text as a formula.
    const safeText = !isNumericValue && (startsWithFormulaMarker || startsWithControlCharacter) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  };
  const content = [headers.map(quote).join(','), ...rows.map((row) => {
    const values = row as Record<string, unknown>;
    return headers.map((header) => quote(values[header])).join(',');
  })].join('\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function dateIsBeforeSeed(startDate: string, endDate: string) {
  return endDate < DATA_START || startDate > endDate;
}

export function getDateRangeValidationMessage(startDate: string, endDate: string) {
  if (!startDate || !endDate) return 'Choose both a From and To date to view readings.';
  if (startDate > endDate) return 'From date must be on or before To date.';
  return undefined;
}
