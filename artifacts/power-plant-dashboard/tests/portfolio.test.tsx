import { isHiddenPlantMetric } from '@/lib/condition-metrics';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { cloneElement, type ReactElement } from 'react';
import PortfolioPage from '../src/pages/portfolio';
import { commonMetrics, plantRequirements, type PlantRequirement } from './plant-requirements';
import { csvDownload, formatNumber } from '../src/lib/dashboard';

const api = vi.hoisted(() => ({
  plants: vi.fn(),
  portfolio: vi.fn(),
  readings: vi.fn(),
}));
vi.mock('@workspace/api-client-react', () => ({
  useGetPlants: api.plants,
  useGetPortfolioDashboard: api.portfolio,
  useGetPlantDashboard: api.readings,
}));

vi.mock('../src/lib/dashboard', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/dashboard')>(),
  csvDownload: vi.fn(),
}));

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    // jsdom has no layout. Give real charts a fixed viewport so their SVG
    // series render without mocking the chart or its data.
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 800, height: 230 }),
  };
});

const updatedAt = '2026-02-03T12:34:00.000Z';
const queryState = { isLoading: false, isFetching: false, isError: false, dataUpdatedAt: 1, refetch: vi.fn() };
const noTelemetryMessage = 'Plant-specific telemetry is not available for this selection.';
const readingsErrorMessage = 'Plant-specific readings are unavailable.';

function readingsFor(required: PlantRequirement) {
  const units = required.units.map((name) => ({
    id: `${required.id}-${name}`, name, type: required.technology, status: 'running',
    activePowerMW: 1.234, reactivePowerMvar: 0.125, availabilityPct: 98.5,
    temperatureC: 45.6, vibration: 0.72, lubePressureBar: 3.21,
  }));
  const metric = (key: string, unit: string, value: number) => ({ key, label: key, unit, value, category: 'test' });
  return {
    plant: { lastUpdated: updatedAt, dataAgeMinutes: 2 },
    metricGroups: [
      { name: 'Site readings', metrics: Object.entries({ ...commonMetrics, ...required.site }).map(([key, unit]) => metric(key, unit, 123.45)) },
      { name: 'Unit readings', metrics: units.flatMap((unit) => Object.entries(required.unit).map(([suffix, metricUnit]) =>
        metric(`${unit.id}-${suffix}`, metricUnit, suffix === 'generation' ? 678.9 : 12.3))) },
    ],
    units,
    dailyTrend: [],
  };
}

beforeEach(() => {
  api.plants.mockReturnValue({
    ...queryState,
    data: plantRequirements.map((plant) => ({ ...plant, fuelUnit: '—' })),
  });
  // Chart datasets default to empty; fuel regression tests supply readings.
  // These tests exercise the actual DOM, not network transport.
  api.portfolio.mockReturnValue({
    ...queryState,
    data: {
      period: { dataStatus: 'available' }, summary: {}, countries: [], plants: [],
      dailyTrend: [], monthlyTrend: [], cumulativeTrend: [], recentEvents: [],
    },
  });
  api.readings.mockImplementation(({ plantId }: { plantId: string }) => {
    const plant = plantRequirements.find((item) => item.id === plantId);
    return { ...queryState, data: plant ? readingsFor(plant) : undefined };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function portfolioFor(generationMWh: number) {
  const dailyTrend = [
    { date: '2026-02-02', generationMWh, exportMWh: generationMWh * .9, activePowerMW: 25, reactivePowerMvar: 8 },
    { date: '2026-02-03', generationMWh: 300, exportMWh: 270, activePowerMW: 15, reactivePowerMvar: 5 },
  ];
  return {
    period: { dataStatus: 'available' },
    summary: {
      generationMWh, exportMWh: generationMWh * .9, activePowerMW: 25, reactivePowerMvar: 8,
      plantFactorPct: 65, targetAchievementPct: 90, availabilityPct: 98, runningUnits: 2, totalUnits: 3, eventCount: 7,
    },
    countries: [{ runningPlants: 2, plantCount: 2 }],
    plants: plantRequirements.slice(0, 2).map((plant) => ({
      ...plant, generationMWh, exportMWh: generationMWh * .9, activePowerMW: 25,
      runningUnits: 1, totalUnits: 2, status: 'running', lastUpdated: updatedAt, dataAgeMinutes: 2,
      plantFactorPct: 65, availabilityPct: 98, targetAchievementPct: 90,
    })),
    dailyTrend,
    monthlyTrend: [{ month: '2026-02', generationMWh, targetMWh: 2000 }],
    cumulativeTrend: dailyTrend,
    recentEvents: [{ id: 'portfolio-event', plantName: 'Fleet site', category: 'Operations', severity: 'warning', message: `Fleet reading ${generationMWh}`, occurredAt: updatedAt }],
    finance: { demoData: true, estimatedRevenueUsd: generationMWh, estimatedOperatingCostUsd: 200, outstandingPaymentsUsd: 100, assumptions: 'Test assumptions' },
  };
}

const portfolioExports = [
  ['Daily generation & export', 'daily-generation-export.csv', 'dailyTrend'],
  ['Daily active & reactive power', 'daily-active-reactive-power.csv', 'dailyTrend'],
  ['Monthly output vs target', 'monthly-target-comparison.csv', 'monthlyTrend'],
  ['Cumulative energy delivered', 'cumulative-generation-export.csv', 'cumulativeTrend'],
  ['Generation by plant', 'plant-generation-comparison.csv', 'plants'],
  ['plant comparison', 'plant-operating-summary.csv', 'plants'],
] as const;

function expectPortfolioVisible(data: ReturnType<typeof portfolioFor>) {
  const generationCard = screen.getByText('Net generation').closest('.group')!;
  expect(within(generationCard as HTMLElement).getByText(formatNumber(data.summary.generationMWh, 0), { exact: false })).toBeTruthy();
  const liveSummary = screen.getByTestId('fleet-live-summary');
  const periodSummary = screen.getByTestId('fleet-period-summary');
  expect(liveSummary.textContent).toContain('Active power');
  expect(liveSummary.textContent).toContain('Units running');
  expect(liveSummary.textContent).not.toContain('Net generation');
  expect(periodSummary.textContent).toContain('Net generation');
  expect(periodSummary.textContent).toContain('Availability');
  expect(periodSummary.textContent).not.toContain('Active power');
  expect(screen.getByText(`Fleet reading ${data.summary.generationMWh}`)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Indicative estimates' })).toBeNull();
  expect(screen.getByRole('table')).toBeTruthy();
  for (const [title] of portfolioExports) {
    expect(screen.getByRole('button', { name: `Export ${title} as CSV` })).toBeTruthy();
  }
}

async function expectPortfolioExports(user: ReturnType<typeof userEvent.setup>, data: ReturnType<typeof portfolioFor>) {
  vi.mocked(csvDownload).mockClear();
  for (const [title, filename, key] of portfolioExports) {
    await user.click(screen.getByRole('button', { name: `Export ${title} as CSV` }));
    expect(csvDownload).toHaveBeenLastCalledWith(filename, data[key]);
  }
  expect(csvDownload).toHaveBeenCalledTimes(portfolioExports.length);
}

describe('portfolio refresh availability', () => {
  it('keeps turbine-specific charts off the all-countries overview', () => {
    const data = portfolioFor(12345);
    api.portfolio.mockReturnValue({ ...queryState, data });
    render(<PortfolioPage />);

    expect(screen.queryByTestId('combined-cycle-unit-power-overview')).toBeNull();
    expect(document.querySelectorAll('[data-testid^="unit-power-chart-"]')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Export Daily active & reactive power as CSV' })).toBeTruthy();
  });

  it('shows successful portfolio totals, populated charts and matching CSV exports', async () => {
    const user = userEvent.setup();
    const data = portfolioFor(12345);
    api.portfolio.mockReturnValue({ ...queryState, data });
    const { container } = render(<PortfolioPage />);
    expectPortfolioVisible(data);
    expect(container.querySelector('.recharts-area-area')).not.toBeNull();
    expect(container.querySelector('.recharts-bar-rectangle')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    await expectPortfolioExports(user, data);
  });

  it('omits target percentages from the all-plants comparison table', () => {
    const data = portfolioFor(12345);
    api.portfolio.mockReturnValue({ ...queryState, data });
    render(<PortfolioPage />);

    const comparison = screen.getByRole('heading', { name: 'Plant comparison' }).closest('section')!;
    expect(within(comparison).getAllByRole('columnheader')).toHaveLength(8);
    expect(within(comparison).queryByRole('columnheader', { name: /target/i })).toBeNull();
    for (const plant of data.plants) {
      const row = within(comparison).getByTestId(`row-plant-${plant.id}`);
      expect(within(row).getAllByRole('cell')).toHaveLength(8);
      expect(row.textContent).not.toContain(`${plant.targetAchievementPct}%`);
    }
  });

  it.each([false, true])('hides unavailable portfolio content and exports, then retries with new values (retained cache: %s)', async (cached) => {
    const user = userEvent.setup();
    const original = portfolioFor(12345);
    const recovered = portfolioFor(54321);
    let failed = false;
    let retrying = false;
    let data = original;
    const refetch = vi.fn(() => {
      if (!failed) failed = true;
      else retrying = true;
      return Promise.resolve();
    });
    api.portfolio.mockImplementation(() => ({
      ...queryState, isError: failed, isFetching: retrying,
      data: failed && !cached ? undefined : data, refetch,
    }));
    const { container, rerender } = render(<PortfolioPage />);
    expectPortfolioVisible(original);
    const originalPath = container.querySelector('.recharts-area-area')!.getAttribute('d');

    await user.click(screen.getByTestId('button-refresh'));
    expect(refetch).toHaveBeenCalledTimes(1);
    rerender(<PortfolioPage />);
    const expectUnavailable = () => {
      expect(screen.getByRole('alert').textContent).toContain('Portfolio metrics are unavailable.');
      expect(screen.queryByText('Net generation')).toBeNull();
      expect(screen.queryByText('Availability')).toBeNull();
      expect(screen.queryByText('Units running')).toBeNull();
      expect(screen.queryByText('Operating plants')).toBeNull();
      expect(screen.queryByText('System alerts')).toBeNull();
      expect(screen.queryByText('Fleet reading 12345')).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Latest events' })).toBeNull();
      expect(screen.queryByRole('heading', { name: 'Indicative estimates' })).toBeNull();
      expect(screen.queryByRole('table')).toBeNull();
      expect(container.querySelector('.recharts-wrapper')).toBeNull();
      expect(screen.queryByRole('button', { name: /as CSV$/ })).toBeNull();
      expect(screen.queryByText('No chart data for this date range')).toBeNull();
      expect(csvDownload).not.toHaveBeenCalled();
    };
    expectUnavailable();

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalledTimes(2);
    rerender(<PortfolioPage />);
    expectUnavailable();

    failed = false;
    retrying = false;
    data = recovered;
    rerender(<PortfolioPage />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expectPortfolioVisible(recovered);
    expect(screen.queryByText('Fleet reading 12345')).toBeNull();
    expect(container.querySelector('.recharts-area-area')!.getAttribute('d')).not.toBe(originalPath);
    await expectPortfolioExports(user, recovered);
  });

  it('exports the portfolio response for the newly selected shortcut period', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 10, 12));
    const user = userEvent.setup();
    const original = portfolioFor(12345);
    const shortcutPeriod = portfolioFor(54321);
    api.portfolio.mockImplementation(({ startDate }: { startDate: string }) => ({
      ...queryState,
      data: startDate === '2026-02-04' ? shortcutPeriod : original,
    }));

    render(<PortfolioPage />);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-10' } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-01' } });
    expect(api.portfolio).toHaveBeenLastCalledWith({ startDate: '2026-02-01', endDate: '2026-02-10' });

    await user.click(screen.getByRole('button', { name: '7D' }));

    expect(api.portfolio).toHaveBeenLastCalledWith({ startDate: '2026-02-04', endDate: '2026-02-10' });
    expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe('2026-02-04');
    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe('2026-02-10');
    await expectPortfolioExports(user, shortcutPeriod);
    expect(csvDownload).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.arrayContaining(original.dailyTrend),
    );
  });

  it('keeps independently successful selected-plant readings visible when the portfolio fails', async () => {
    const user = userEvent.setup();
    api.portfolio.mockReturnValue({ ...queryState, isError: true, data: portfolioFor(12345) });
    render(<PortfolioPage />);
    await user.selectOptions(screen.getByTestId('select-plant'), plantRequirements[0].id);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('selected-plant-telemetry')).toBeTruthy();
    expect(screen.getByTestId('plant-metric-active-power')).toBeTruthy();
    expect(screen.queryByText(readingsErrorMessage)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Daily generation & export' })).toBeNull();
  });
});

describe('portfolio date shortcuts', () => {
  const shortcuts = ['Today', 'MTD', 'YTD', '7D', '30D', '90D'] as const;
  const boundaries = [
    {
      boundary: 'New Year’s Day',
      now: new Date(2027, 0, 1, 0, 15),
      endDate: '2027-01-01',
      starts: {
        Today: '2027-01-01', MTD: '2027-01-01', YTD: '2027-01-01',
        '7D': '2026-12-26', '30D': '2026-12-03', '90D': '2026-10-04',
      },
    },
    {
      boundary: 'year-end',
      now: new Date(2026, 11, 31, 23, 45),
      endDate: '2026-12-31',
      starts: {
        Today: '2026-12-31', MTD: '2026-12-01', YTD: '2026-01-01',
        '7D': '2026-12-25', '30D': '2026-12-02', '90D': '2026-10-03',
      },
    },
    {
      boundary: 'March 1 after leap day',
      now: new Date(2028, 2, 1, 0, 15),
      endDate: '2028-03-01',
      starts: {
        Today: '2028-03-01', MTD: '2028-03-01', YTD: '2028-01-01',
        '7D': '2028-02-24', '30D': '2028-02-01', '90D': '2027-12-03',
      },
    },
  ];

  it.each(boundaries.flatMap(({ boundary, now, endDate, starts }) =>
    shortcuts.map((shortcut) => ({ boundary, now, shortcut, startDate: starts[shortcut], endDate })),
  ))('$shortcut at $boundary preserves the plant and queries the exact reporting period', async ({ now, shortcut, startDate, endDate }) => {
    // Freeze only Date: user-event and React keep their real scheduling timers.
    // Local constructors match the controls' local-calendar semantics, including
    // near-midnight dates that differ from UTC in some time zones.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const user = userEvent.setup();
    const plantId = plantRequirements[0].id;
    render(<PortfolioPage />);

    // Start from an unrelated manual period so neither endpoint can pass by
    // retaining an old value, and shortcuts must use the clock, not the To date.
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-10' } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-01' } });
    await user.selectOptions(screen.getByTestId('select-plant'), plantId);
    const originalParams = { plantId, startDate: '2026-02-01', endDate: '2026-02-10' };
    expect(api.readings).toHaveBeenLastCalledWith(
      originalParams,
      expect.objectContaining({
        query: expect.objectContaining({ enabled: true, queryKey: ['portfolio-plant-readings', originalParams] }),
      }),
    );
    const originalKey = api.readings.mock.lastCall![1].query.queryKey;
    api.readings.mockClear();
    api.portfolio.mockClear();

    await user.click(screen.getByRole('button', { name: shortcut }));

    expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe(startDate);
    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe(endDate);
    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(plantId);
    expect(screen.getByTestId('selected-plant-telemetry')).toBeTruthy();
    const params = { plantId, startDate, endDate };
    expect(api.portfolio).toHaveBeenLastCalledWith(params);
    expect(api.readings).toHaveBeenLastCalledWith(
      params,
      expect.objectContaining({
        query: expect.objectContaining({ enabled: true, queryKey: ['portfolio-plant-readings', params] }),
      }),
    );
    expect(api.readings.mock.lastCall![1].query.queryKey).not.toEqual(originalKey);
  });

  it('uses the new local day for every shortcut when the mounted dashboard crosses year-end', async () => {
    // Freeze only Date so user-event and React retain their real scheduling timers.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
    const user = userEvent.setup();
    const plantId = plantRequirements[0].id;
    render(<PortfolioPage />);

    // Select the plant and establish a period before midnight. Keep the same
    // mounted page while only the clock moves into the next calendar year.
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-12-20' } });
    await user.selectOptions(screen.getByTestId('select-plant'), plantId);
    const selectedPlant = screen.getByTestId('select-plant');
    vi.setSystemTime(new Date(2027, 0, 1, 0, 5));

    const nextYearPeriods = {
      Today: { startDate: '2027-01-01', endDate: '2027-01-01' },
      MTD: { startDate: '2027-01-01', endDate: '2027-01-01' },
      YTD: { startDate: '2027-01-01', endDate: '2027-01-01' },
      '7D': { startDate: '2026-12-26', endDate: '2027-01-01' },
      '30D': { startDate: '2026-12-03', endDate: '2027-01-01' },
      '90D': { startDate: '2026-10-04', endDate: '2027-01-01' },
    } as const;

    for (const shortcut of shortcuts) {
      const { startDate, endDate } = nextYearPeriods[shortcut];
      // Some shortcuts intentionally resolve to the same period on January 1.
      // Reset to an unrelated manual range so every click causes a real update.
      fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-01' } });
      fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-10' } });
      api.portfolio.mockClear();
      api.readings.mockClear();

      await user.click(screen.getByRole('button', { name: shortcut }));

      expect(screen.getByTestId('input-date-from')).toHaveProperty('value', startDate);
      expect(screen.getByTestId('input-date-to')).toHaveProperty('value', endDate);
      expect(screen.getByTestId('select-plant')).toBe(selectedPlant);
      expect((selectedPlant as HTMLSelectElement).value).toBe(plantId);
      expect(screen.getByTestId('selected-plant-telemetry')).toBeTruthy();

      const params = { plantId, startDate, endDate };
      expect(api.portfolio).toHaveBeenLastCalledWith(params);
      expect(api.readings).toHaveBeenLastCalledWith(
        params,
        expect.objectContaining({
          query: expect.objectContaining({
            enabled: true,
            queryKey: ['portfolio-plant-readings', params],
          }),
        }),
      );
    }
  });

  it('updates the mounted default portfolio period at local midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30));
    render(<PortfolioPage />);
    api.portfolio.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_050);
    });

    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe('2027-01-01');
    expect(api.portfolio).toHaveBeenLastCalledWith({
      startDate: '2026-01-21',
      endDate: '2027-01-01',
    });
  });

  it('keeps a manually selected portfolio range when the mounted page crosses midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30));
    render(<PortfolioPage />);
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-12-31' } });
    const selectedParams = {
      startDate: '2026-12-20',
      endDate: '2026-12-31',
    };
    expect(api.portfolio).toHaveBeenLastCalledWith(selectedParams);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_050);
    });

    expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe('2026-12-20');
    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe('2026-12-31');
    expect(api.portfolio).toHaveBeenLastCalledWith(selectedParams);
  });
});

describe('portfolio invalid manual dates', () => {
  const validPeriod = { startDate: '2026-02-02', endDate: '2026-02-03' };
  const invalidPeriods = [
    { name: 'cleared From', startDate: '', endDate: validPeriod.endDate },
    { name: 'cleared To', startDate: validPeriod.startDate, endDate: '' },
    { name: 'both dates cleared', startDate: '', endDate: '' },
    { name: 'From after To', startDate: '2026-02-04', endDate: validPeriod.endDate },
  ];
  function setDates({ startDate, endDate }: typeof validPeriod) {
    fireEvent.change(screen.getByLabelText('From'), { target: { value: startDate } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: endDate } });
  }
  function expectReadingsHidden(container: HTMLElement) {
    for (const label of ['Net generation', 'Grid export', 'Active power', 'Reactive power', 'Plant factor', 'Availability', 'Units running', 'Operating plants', 'System alerts']) {
      expect(screen.queryByText(label)).toBeNull();
    }
    expect(screen.queryByText('Fleet reading 12345')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Latest events' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Indicative estimates' })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(container.querySelector('.recharts-wrapper')).toBeNull();
    expect(screen.queryByRole('button', { name: /as CSV$/ })).toBeNull();
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(screen.queryByTestId('plant-metric-active-power')).toBeNull();
    expect(csvDownload).not.toHaveBeenCalled();
  }

  it.each(invalidPeriods)('$name shows date validation and hides cached portfolio readings', (invalid) => {
    const data = portfolioFor(12345);
    api.portfolio.mockReturnValue({ ...queryState, data });
    const { container } = render(<PortfolioPage />);
    setDates(validPeriod);
    expectPortfolioVisible(data);

    setDates(invalid);
    expect(api.portfolio).toHaveBeenLastCalledWith({ startDate: invalid.startDate, endDate: invalid.endDate });
    expect(screen.getByRole('alert').textContent).toContain('Check your date range');
    expect(screen.getByRole('alert').textContent).toContain(
      !invalid.startDate || !invalid.endDate
        ? 'Choose both a From and To date to view readings.'
        : 'From date must be on or before To date.',
    );
    expect(screen.queryByRole('heading', { name: 'No history in this window' })).toBeNull();
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe(invalid.startDate);
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe(invalid.endDate);
    expectReadingsHidden(container);

    setDates(validPeriod);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'No history in this window' })).toBeNull();
    expectPortfolioVisible(data);
  });

  it('keeps a valid period before seeded history distinct from invalid dates', () => {
    render(<PortfolioPage />);
    setDates({ startDate: '2026-01-01', endDate: '2026-01-20' });

    expect(screen.getByRole('heading', { name: 'No history in this window' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(invalidPeriods.flatMap((invalid) => [false, true].map((selectedPlant) => ({ ...invalid, selectedPlant }))))(
    '$name hides rejected readings and exports until dates are corrected (selected plant: $selectedPlant)',
    async ({ selectedPlant, ...invalid }) => {
      const user = userEvent.setup();
      const original = portfolioFor(12345);
      const recovered = portfolioFor(54321);
      const required = plantRequirements[0];
      let rejecting = false;
      const invalidSelection = ({ startDate, endDate }: typeof validPeriod) =>
        !startDate || !endDate || startDate > endDate;
      // Match the API's invalid-date rejection, but deliberately retain old
      // successful data to prove the UI cannot expose it as current readings.
      api.portfolio.mockImplementation((params: typeof validPeriod) => {
        const isError = rejecting && invalidSelection(params);
        return { ...queryState, isError, data: isError || !rejecting ? original : recovered };
      });
      api.plants.mockReturnValue({
        ...queryState,
        data: [{ ...required, fuelUnit: 'L' }],
      });
      const plantData = {
        ...readingsFor(required),
        dailyTrend: [{ date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 }],
      };
      api.readings.mockImplementation((params: typeof validPeriod) => ({
        ...queryState, isError: rejecting && invalidSelection(params), data: plantData,
      }));
      const { container } = render(<PortfolioPage />);
      setDates(validPeriod);
      expectPortfolioVisible(original);
      if (selectedPlant) {
        await user.selectOptions(screen.getByTestId('select-plant'), required.id);
        expect(screen.getByTestId('plant-metric-active-power')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' })).toBeTruthy();
      }

      rejecting = true;
      setDates(invalid);
      expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe(invalid.startDate);
      expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe(invalid.endDate);
      const params = {
        startDate: invalid.startDate, endDate: invalid.endDate,
        ...(selectedPlant ? { plantId: required.id } : {}),
      };
      expect(api.portfolio).toHaveBeenLastCalledWith(params);
      expect(api.readings).toHaveBeenLastCalledWith(
        { ...params, plantId: selectedPlant ? required.id : '' },
        expect.objectContaining({
          query: expect.objectContaining({ enabled: selectedPlant }),
        }),
      );
      expect(screen.getByRole('alert').textContent).toContain('Check your date range');
      expect(screen.queryByText('Portfolio metrics are unavailable.')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expectReadingsHidden(container);
      if (selectedPlant) {
        expect(screen.queryByText(readingsErrorMessage)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Retry plant readings' })).toBeNull();
        // Static equipment information is not a current reading.
        expect(screen.getByTestId('selected-plant-capacity')).toBeTruthy();
        expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(required.id);
      }

      setDates(validPeriod);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByText(readingsErrorMessage)).toBeNull();
      expect(screen.queryByRole('heading', { name: 'No history in this window' })).toBeNull();
      expect(screen.queryByText('Fleet reading 12345')).toBeNull();
      if (selectedPlant) {
        expect(screen.getByTestId('plant-metric-active-power')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' })).toBeTruthy();
      } else {
        expectPortfolioVisible(recovered);
      }
      await expectPortfolioExports(user, recovered);
    },
  );
});

describe('portfolio plant selection', () => {
  it.each(plantRequirements)('$name: selecting a plant reveals its readings and every unit; All plants hides them', async (required) => {
    const user = userEvent.setup();
    const { container } = render(<PortfolioPage />);
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    expect(api.readings).toHaveBeenCalledWith(
      expect.objectContaining({ plantId: '' }),
      expect.objectContaining({ query: expect.objectContaining({ enabled: false }) }),
    );

    await user.selectOptions(screen.getByTestId('select-plant'), required.id);
    expect(api.readings).toHaveBeenLastCalledWith(
      expect.objectContaining({ plantId: required.id, startDate: expect.any(String), endDate: expect.any(String) }),
      expect.objectContaining({ query: expect.objectContaining({ enabled: true }) }),
    );
    const telemetry = within(screen.getByTestId('selected-plant-telemetry'));
    expect(screen.getByTestId('selected-plant-capacity').textContent).toBe(`${formatNumber(required.capacityMW)} MW`);
    expect(screen.getByText('Rated capacity · not current output')).toBeTruthy();
    expect(telemetry.getByText('Per-unit limits are illustrative simulator assumptions, not verified equipment nameplates. Installed plant capacity is shown separately.')).toBeTruthy();
    const liveSiteReadings = telemetry.getByTestId('plant-metric-group-0-live');
    const periodSiteReadings = telemetry.getByTestId('plant-metric-group-0-period');
    expect(liveSiteReadings.compareDocumentPosition(periodSiteReadings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(telemetry.getByTestId('plant-metric-generation-today').textContent).toContain('generation-today . Live');
    if ('hfo-stock' in required.site) {
      expect(telemetry.getByTestId('plant-metric-hfo-stock').textContent).toContain('Live .');
      expect(telemetry.getByTestId('plant-metric-hfo-stock').textContent).not.toContain('latest');
    }
    const liveUnitTable = telemetry.getByTestId('unit-readings-live-table');
    const periodUnitTable = telemetry.getByTestId('unit-readings-period-table');
    expect(liveUnitTable.compareDocumentPosition(periodUnitTable) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Selected-plant readings stay in the upper telemetry section, not a
    // second set of portfolio summary cards.
    expect(screen.queryByText('Net generation')).toBeNull();
    expect(telemetry.getByTestId('plant-metric-active-power').querySelector('.text-red-600')?.textContent).toBe('Live');
    expect(telemetry.getByTestId('plant-metric-active-power').textContent).toContain('active-power . Live');
    expect(within(telemetry.getByTestId('plant-metric-generation-period')).queryByText('Live')).toBeNull();
    expect(telemetry.getByTestId('plant-metric-generation-period').textContent).toContain('generation-period . selected period');
    for (const [key, unit] of Object.entries({ ...commonMetrics, ...required.site })) {
      if (key === 'turbines-running' || key === 'turbines-available' || isHiddenPlantMetric(key)) {
        expect(telemetry.queryByTestId(`plant-metric-${key}`)).toBeNull();
        continue;
      }
      const card = telemetry.getByTestId(`plant-metric-${key}`);
      expect(card.textContent).toContain(formatNumber(123.45, 2));
      expect(card.textContent).toContain(unit);
    }
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(required.units.length * 2);
    for (const name of required.units) {
      const id = `${required.id}-${name}`;
      const liveRow = telemetry.getByTestId(`plant-telemetry-unit-live-${id}`);
      const liveCells = within(liveRow).getAllByRole('cell');
      const periodRow = telemetry.getByTestId(`plant-telemetry-unit-period-${id}`);
      const periodCells = within(periodRow).getAllByRole('cell');
      const scale = /wind|hydro/i.test(required.technology) ? 1000 : 1;
      expect(liveCells[0].textContent).toContain(name);
      expect(liveCells[1].textContent).toBe('running');
      expect(liveCells[2].textContent).toBe(formatNumber(1.234 * scale, 2));
      expect(liveCells[3].textContent).toBe(formatNumber(0.125 * scale, 2));
      expect(periodCells[0].textContent).toContain(name);
      expect(periodCells[1].textContent).toBe(formatNumber(678.9, 2));
      // Unit metrics must populate the table, not duplicate the site cards.
      expect(telemetry.queryByTestId(`plant-metric-${id}-generation`)).toBeNull();
    }

    await user.selectOptions(screen.getByTestId('select-plant'), '');
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    expect(api.readings).toHaveBeenCalledWith(
      expect.objectContaining({ plantId: '' }),
      expect.objectContaining({ query: expect.objectContaining({ enabled: false }) }),
    );
  });

  it('changing country clears the selected plant and removes its previous readings', async () => {
    const user = userEvent.setup();
    render(<PortfolioPage />);
    await user.selectOptions(screen.getByTestId('select-plant'), 'feni-lanka');
    expect(screen.queryByTestId('plant-metric-contractual-outage-energy')).not.toBeNull();
    await user.selectOptions(screen.getByTestId('select-country'), 'Nepal');
    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    await user.selectOptions(screen.getByTestId('select-plant'), 'makari-gad');
    expect(screen.queryByTestId('plant-metric-net-head')).not.toBeNull();
    expect(screen.queryByTestId('plant-metric-contractual-outage-energy')).toBeNull();
  });

  it.each([
    { control: 'from', startDate: '2026-02-02', endDate: '2026-02-10' },
    { control: 'to', startDate: '2026-02-01', endDate: '2026-02-09' },
  ])('changing the $control date keeps the plant but replaces its period readings', async ({ control, startDate, endDate }) => {
    const user = userEvent.setup();
    const required = plantRequirements[0];
    const originalParams = { plantId: required.id, startDate: '2026-02-01', endDate: '2026-02-10' };
    const nextParams = { plantId: required.id, startDate, endDate };
    const originalReadings = readingsFor(required);
    const nextReadings = {
      ...originalReadings,
      metricGroups: originalReadings.metricGroups.map((group) => ({
        ...group,
        metrics: group.metrics.map((metric) => ({
          ...metric,
          value: metric.key === 'generation-period' ? 456.78
            : metric.key === 'export-period' ? 234.56
            : metric.key.endsWith('-generation') ? 987.65
            : metric.key.endsWith('-status') ? 34.5
            : metric.value,
        })),
      })),
    };
    let response: 'pending' | 'empty' | 'success' = 'pending';
    const defaultReadings = api.readings.getMockImplementation()!;
    api.readings.mockImplementation((params) => {
      if (params.plantId !== required.id || params.startDate !== startDate || params.endDate !== endDate) {
        return defaultReadings(params);
      }
      if (response === 'pending') return { ...queryState, isLoading: true, isFetching: true, data: undefined };
      return {
        ...queryState,
        data: response === 'empty' ? { ...nextReadings, metricGroups: [], units: [] } : nextReadings,
      };
    });
    const { container, rerender } = render(<PortfolioPage />);
    // Use fixed, valid dates rather than depending on the day the suite runs.
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: originalParams.endDate } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: originalParams.startDate } });
    await user.selectOptions(screen.getByTestId('select-plant'), required.id);

    const expectRequest = (params: typeof originalParams, enabled = true) => {
      expect(api.readings).toHaveBeenCalledWith(
        params,
        expect.objectContaining({
          query: expect.objectContaining({ enabled, queryKey: ['portfolio-plant-readings', params] }),
        }),
      );
      expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(params.plantId);
      expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe(params.startDate);
      expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe(params.endDate);
    };
    const expectPeriodReadings = (generation: number, exported: number, unitGeneration: number, hours: number) => {
      const telemetry = within(screen.getByTestId('selected-plant-telemetry'));
      expect(telemetry.getByTestId('plant-metric-generation-period').textContent).toContain(formatNumber(generation, 2));
      expect(telemetry.getByTestId('plant-metric-export-period').textContent).toContain(formatNumber(exported, 2));
      expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-period-"]')).toHaveLength(required.units.length);
      for (const name of required.units) {
        const cells = within(telemetry.getByTestId(`plant-telemetry-unit-period-${required.id}-${name}`)).getAllByRole('cell');
        expect(cells[1].textContent).toBe(formatNumber(unitGeneration, 2));
        expect(cells[2].textContent).toBe(formatNumber(hours, 1));
      }
    };
    const expectNoPeriodReadings = () => {
      const telemetry = within(screen.getByTestId('selected-plant-telemetry'));
      expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
      expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
      expect(telemetry.queryByRole('table')).toBeNull();
      expect(telemetry.queryByText(formatNumber(123.45, 2), { exact: false })).toBeNull();
      expect(telemetry.queryByText(formatNumber(678.9, 2), { exact: false })).toBeNull();
      expect(screen.queryByText(readingsErrorMessage)).toBeNull();
    };

    expectRequest(originalParams);
    expectPeriodReadings(123.45, 123.45, 678.9, 12.3);
    const originalKey = api.readings.mock.lastCall![1].query.queryKey;

    fireEvent.change(screen.getByTestId(`input-date-${control}`), { target: { value: control === 'from' ? startDate : endDate } });
    expectRequest(nextParams);
    expect(api.readings.mock.lastCall![1].query.queryKey).not.toEqual(originalKey);
    expectNoPeriodReadings();
    expect(within(screen.getByTestId('selected-plant-telemetry')).queryByText(/^Updated /)).toBeNull();
    expect(screen.getByTestId('selected-plant-telemetry').querySelector('.animate-pulse')).not.toBeNull();
    expect(screen.queryByText(noTelemetryMessage)).toBeNull();

    response = 'empty';
    rerender(<PortfolioPage />);
    expectRequest(nextParams);
    expectNoPeriodReadings();
    expect(within(screen.getByTestId('selected-plant-telemetry')).getByText(noTelemetryMessage)).toBeTruthy();
    expect(screen.getByTestId('selected-plant-telemetry').querySelector('.animate-pulse')).toBeNull();

    response = 'success';
    rerender(<PortfolioPage />);
    expectRequest(nextParams);
    expectPeriodReadings(456.78, 234.56, 987.65, 34.5);
    expect(screen.getByTestId('plant-metric-generation-period').textContent).not.toContain(formatNumber(123.45, 2));
    expect(screen.queryByText(noTelemetryMessage)).toBeNull();
    expect(screen.getByTestId('selected-plant-telemetry').querySelector('.animate-pulse')).toBeNull();

    await user.selectOptions(screen.getByTestId('select-plant'), '');
    expectRequest({ ...nextParams, plantId: '' }, false);
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-11' } });
    expectRequest({ ...nextParams, plantId: '', endDate: '2026-02-11' }, false);
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
  });

  it('switching to a loading plant removes previous readings until the new selection resolves', async () => {
    const user = userEvent.setup();
    const nextPlant = plantRequirements.find((plant) => plant.id === 'makari-gad')!;
    let loading = true;
    const defaultReadings = api.readings.getMockImplementation()!;
    api.readings.mockImplementation((params) => params.plantId === nextPlant.id && loading
      ? { ...queryState, isLoading: true, isFetching: true, data: undefined }
      : defaultReadings(params));
    const { container, rerender } = render(<PortfolioPage />);

    await user.selectOptions(screen.getByTestId('select-plant'), 'feni-lanka');
    expect(screen.getByTestId('plant-metric-contractual-outage-energy')).toBeTruthy();
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]').length).toBeGreaterThan(0);

    await user.selectOptions(screen.getByTestId('select-plant'), nextPlant.id);
    expect(api.readings).toHaveBeenLastCalledWith(
      expect.objectContaining({ plantId: nextPlant.id }),
      expect.objectContaining({ query: expect.objectContaining({ enabled: true }) }),
    );
    const telemetry = screen.getByTestId('selected-plant-telemetry');
    expect(telemetry.querySelector('.animate-pulse')).not.toBeNull();
    expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    expect(within(telemetry).queryByText(/^Updated /)).toBeNull();
    expect(screen.queryByText(noTelemetryMessage)).toBeNull();
    expect(screen.queryByText(readingsErrorMessage)).toBeNull();

    loading = false;
    rerender(<PortfolioPage />);
    expect(screen.getByTestId('plant-metric-net-head')).toBeTruthy();
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-live-"]')).toHaveLength(nextPlant.units.length);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-period-"]')).toHaveLength(nextPlant.units.length);
    expect(screen.queryByTestId('plant-metric-contractual-outage-energy')).toBeNull();
    expect(screen.getByTestId('selected-plant-telemetry').querySelector('.animate-pulse')).toBeNull();
  });

  it.each([false, true])('a readings failure hides telemetry and Retry restores it (cached data: %s)', async (cached) => {
    const user = userEvent.setup();
    const required = plantRequirements[0];
    let failed = false;
    const refetch = vi.fn(() => {
      failed = false;
      return Promise.resolve();
    });
    const defaultReadings = api.readings.getMockImplementation()!;
    api.readings.mockImplementation((params) => params.plantId === required.id
      ? {
        ...queryState,
        isError: failed,
        data: failed && !cached ? undefined : readingsFor(required),
        refetch,
      }
      : defaultReadings(params));
    const { container, rerender } = render(<PortfolioPage />);
    await user.selectOptions(screen.getByTestId('select-plant'), required.id);
    expect(screen.getByTestId('plant-metric-active-power').textContent).toContain(formatNumber(123.45, 2));

    failed = true;
    rerender(<PortfolioPage />);
    expect(screen.getByText(readingsErrorMessage)).toBeTruthy();
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    expect(screen.queryByText(noTelemetryMessage)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Retry plant readings' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(api.portfolio).toHaveBeenLastCalledWith(expect.objectContaining({ plantId: required.id }));
    expect(queryState.refetch).not.toHaveBeenCalled();
    rerender(<PortfolioPage />);

    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(required.id);
    expect(screen.queryByText(readingsErrorMessage)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry plant readings' })).toBeNull();
    const telemetry = within(screen.getByTestId('selected-plant-telemetry'));
    expect(telemetry.getByTestId('plant-metric-active-power').textContent).toContain(formatNumber(123.45, 2));
    for (const name of required.units) {
      expect(telemetry.getByTestId(`plant-telemetry-unit-live-${required.id}-${name}`)).toBeTruthy();
      expect(telemetry.getByTestId(`plant-telemetry-unit-period-${required.id}-${name}`)).toBeTruthy();
    }
  });

  it('fuel CSV downloads switch filename and history to the newly selected plant', async () => {
    const user = userEvent.setup();
    const [firstPlant, secondPlant] = plantRequirements;
    const firstHistory = [
      { date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 },
      { date: '2026-02-03', fuelConsumption: 1500, fuelStockM3: 450 },
    ];
    const secondHistory = [
      { date: '2026-02-02', fuelConsumption: 2400, fuelStockM3: 800 },
      { date: '2026-02-03', fuelConsumption: 2700, fuelStockM3: 750 },
    ];
    api.plants.mockReturnValue({
      ...queryState,
      data: [firstPlant, secondPlant].map((plant) => ({ ...plant, fuelUnit: 'L' })),
    });
    api.readings.mockImplementation(({ plantId }: { plantId: string }) => ({
      ...queryState,
      data: plantId === firstPlant.id
        ? { ...readingsFor(firstPlant), dailyTrend: firstHistory }
        : plantId === secondPlant.id
          ? { ...readingsFor(secondPlant), dailyTrend: secondHistory }
          : undefined,
    }));

    // Exercise ChartCard and the real serializer, capturing only the browser's
    // download handoff so assertions inspect the actual file, not mock inputs.
    const { csvDownload: realCsvDownload } = await vi.importActual<typeof import('../src/lib/dashboard')>('../src/lib/dashboard');
    const blobs: Blob[] = [];
    const downloads: { filename: string; href: string }[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:plant-switch-${blobs.length}`;
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ filename: this.download, href: this.href });
    });
    const downloadFuel = async () => {
      vi.mocked(csvDownload).mockImplementationOnce(realCsvDownload);
      await user.click(screen.getByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' }));
      const blob = blobs[blobs.length - 1];
      expect(blob.type).toBe('text/csv;charset=utf-8');
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
    };

    render(<PortfolioPage />);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-03' } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-02' } });
    await user.selectOptions(screen.getByTestId('select-plant'), firstPlant.id);
    expect(await downloadFuel()).toBe([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","1200","500"',
      '"2026-02-03","1500","450"',
    ].join('\n'));
    expect(downloads).toEqual([
      { filename: `${firstPlant.id}-fuel-use-stock.csv`, href: 'blob:plant-switch-1' },
    ]);

    await user.selectOptions(screen.getByTestId('select-plant'), secondPlant.id);
    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(secondPlant.id);
    const params = { plantId: secondPlant.id, startDate: '2026-02-02', endDate: '2026-02-03' };
    expect(api.readings).toHaveBeenLastCalledWith(params, expect.objectContaining({
      query: expect.objectContaining({ enabled: true, queryKey: ['portfolio-plant-readings', params] }),
    }));
    const secondCsv = await downloadFuel();
    expect(secondCsv).toBe([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","2400","800"',
      '"2026-02-03","2700","750"',
    ].join('\n'));
    for (const row of firstHistory) {
      expect(secondCsv).not.toContain(`"${row.fuelConsumption}"`);
      expect(secondCsv).not.toContain(`"${row.fuelStockM3}"`);
    }
    expect(downloads).toHaveLength(2);
    expect(downloads[1]).toEqual({
      filename: `${secondPlant.id}-fuel-use-stock.csv`, href: 'blob:plant-switch-2',
    });
    expect(downloads[1].filename).not.toContain(firstPlant.id);
    expect(csvDownload).toHaveBeenCalledTimes(2);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL.mock.calls).toEqual([['blob:plant-switch-1'], ['blob:plant-switch-2']]);
  });

  it('hides fuel history for a single day and restores the selected plant CSV for a date range', async () => {
    const user = userEvent.setup();
    const [fuelPlant] = plantRequirements;
    const dateRange = { startDate: '2026-02-02', endDate: '2026-02-03' };
    const fuelHistory = [
      { date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 },
      { date: '2026-02-03', fuelConsumption: 1500, fuelStockM3: 450 },
    ];
    const singleDayHistory = [fuelHistory[1]];
    const title = 'Fuel consumption & usable stock';
    const exportName = `Export ${title} as CSV`;

    api.plants.mockReturnValue({
      ...queryState,
      data: plantRequirements.map((plant) => ({ ...plant, fuelUnit: plant.id === fuelPlant.id ? 'L' : '—' })),
    });
    api.readings.mockImplementation((params: { plantId: string; startDate: string; endDate: string }) => ({
      ...queryState,
      data: params.plantId === fuelPlant.id
        ? {
          ...readingsFor(fuelPlant),
          dailyTrend: params.startDate === params.endDate ? singleDayHistory : fuelHistory,
        }
        : undefined,
    }));

    const { csvDownload: realCsvDownload } = await vi.importActual<typeof import('../src/lib/dashboard')>('../src/lib/dashboard');
    const blobs: Blob[] = [];
    const downloads: { filename: string; href: string }[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:fuel-date-range-${blobs.length}`;
    });
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ filename: this.download, href: this.href });
    });

    render(<PortfolioPage />);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: dateRange.endDate } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: dateRange.startDate } });
    await user.selectOptions(screen.getByTestId('select-plant'), fuelPlant.id);

    const initialChart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(initialChart).getByText('Fuel use · L')).toBeTruthy();
    expect(initialChart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();
    expect(api.readings).toHaveBeenLastCalledWith(
      { plantId: fuelPlant.id, ...dateRange },
      expect.anything(),
    );

    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: dateRange.endDate } });
    expect(api.readings).toHaveBeenLastCalledWith(
      { plantId: fuelPlant.id, startDate: dateRange.endDate, endDate: dateRange.endDate },
      expect.anything(),
    );
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    expect(screen.queryByRole('button', { name: exportName })).toBeNull();
    expect(downloads).toHaveLength(0);

    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: dateRange.startDate } });
    expect(api.readings).toHaveBeenLastCalledWith(
      { plantId: fuelPlant.id, ...dateRange },
      expect.anything(),
    );
    const restoredChart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(restoredChart).getByText('Fuel use · L')).toBeTruthy();
    expect(restoredChart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();

    vi.mocked(csvDownload).mockImplementationOnce(realCsvDownload);
    await user.click(screen.getByRole('button', { name: exportName }));
    const blob = blobs[0];
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(csv).toBe([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","1200","500"',
      '"2026-02-03","1500","450"',
    ].join('\n'));
    expect(downloads).toEqual([{
      filename: `${fuelPlant.id}-fuel-use-stock.csv`,
      href: 'blob:fuel-date-range-1',
    }]);
    expect(csvDownload).toHaveBeenCalledTimes(1);
  });

  it('hides fuel charts and downloads for non-fuel plants and All plants, then restores the selected fuel export', async () => {
    const user = userEvent.setup();
    const [fuelPlant, nonFuelPlant] = plantRequirements;
    const fuelHistory = [
      { date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 },
      { date: '2026-02-03', fuelConsumption: 1500, fuelStockM3: 450 },
    ];
    const nonFuelHistory = [
      { date: '2026-02-02', fuelConsumption: 2400, fuelStockM3: 800 },
      { date: '2026-02-03', fuelConsumption: 2700, fuelStockM3: 750 },
    ];
    const title = 'Fuel consumption & usable stock';
    const exportName = `Export ${title} as CSV`;
    api.plants.mockReturnValue({
      ...queryState,
      data: plantRequirements.map((plant) => ({
        ...plant,
        fuelUnit: plant.id === fuelPlant.id ? 'L' : '—',
      })),
    });
    api.readings.mockImplementation(({ plantId }: { plantId: string }) => ({
      ...queryState,
      data: plantId === fuelPlant.id
        ? { ...readingsFor(fuelPlant), dailyTrend: fuelHistory }
        : plantId === nonFuelPlant.id
          ? { ...readingsFor(nonFuelPlant), dailyTrend: nonFuelHistory }
          : undefined,
    }));

    const { csvDownload: realCsvDownload } = await vi.importActual<typeof import('../src/lib/dashboard')>('../src/lib/dashboard');
    const blobs: Blob[] = [];
    const downloads: { filename: string; href: string }[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:fuel-applicability-${blobs.length}`;
    });
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ filename: this.download, href: this.href });
    });
    const downloadFuel = async () => {
      vi.mocked(csvDownload).mockImplementationOnce(realCsvDownload);
      await user.click(screen.getByRole('button', { name: exportName }));
      const blob = blobs[blobs.length - 1];
      expect(blob.type).toBe('text/csv;charset=utf-8');
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
    };

    render(<PortfolioPage />);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-03' } });
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-02' } });
    await user.selectOptions(screen.getByTestId('select-plant'), fuelPlant.id);

    const fuelChart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(fuelChart).getByText('Fuel use · L')).toBeTruthy();
    expect(fuelChart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();
    expect(await downloadFuel()).toBe([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","1200","500"',
      '"2026-02-03","1500","450"',
    ].join('\n'));
    expect(downloads).toEqual([
      { filename: `${fuelPlant.id}-fuel-use-stock.csv`, href: 'blob:fuel-applicability-1' },
    ]);

    await user.selectOptions(screen.getByTestId('select-plant'), nonFuelPlant.id);
    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(nonFuelPlant.id);
    expect(api.readings).toHaveBeenLastCalledWith(
      { plantId: nonFuelPlant.id, startDate: '2026-02-02', endDate: '2026-02-03' },
      expect.anything(),
    );
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    expect(screen.queryByRole('button', { name: exportName })).toBeNull();
    expect(downloads).toHaveLength(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(csvDownload).toHaveBeenCalledTimes(1);

    await user.selectOptions(screen.getByTestId('select-plant'), '');
    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    expect(screen.queryByRole('button', { name: exportName })).toBeNull();
    expect(downloads).toHaveLength(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(csvDownload).toHaveBeenCalledTimes(1);

    await user.selectOptions(screen.getByTestId('select-plant'), fuelPlant.id);
    const restoredChart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(restoredChart).getByText('Fuel use · L')).toBeTruthy();
    expect(restoredChart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();
    expect(await downloadFuel()).toBe([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","1200","500"',
      '"2026-02-03","1500","450"',
    ].join('\n'));
    expect(downloads).toEqual([
      { filename: `${fuelPlant.id}-fuel-use-stock.csv`, href: 'blob:fuel-applicability-1' },
      { filename: `${fuelPlant.id}-fuel-use-stock.csv`, href: 'blob:fuel-applicability-2' },
    ]);
    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(csvDownload).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('fuel CSV downloads use current readings before failure and after Retry (cached data: %s)', async (cached) => {
    const user = userEvent.setup();
    const required = plantRequirements[0];
    const fuelUnit = 'L';
    const title = 'Fuel consumption & usable stock';
    const exportName = `Export ${title} as CSV`;
    const { csvDownload: realCsvDownload } = await vi.importActual<typeof import('../src/lib/dashboard')>('../src/lib/dashboard');
    const blobs: Blob[] = [];
    const downloads: { filename: string; href: string }[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:fuel-${blobs.length}`;
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revokeObjectURL;
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ filename: this.download, href: this.href });
    });
    const expectFuelDownload = async (expectedCsv: string, count: number) => {
      // Keep ChartCard and the real serializer in the interaction path; only
      // intercept the browser's file handoff, not the rows sent to csvDownload.
      vi.mocked(csvDownload).mockImplementationOnce(realCsvDownload);
      await user.click(screen.getByRole('button', { name: exportName }));
      expect(downloads).toHaveLength(count);
      expect(downloads[count - 1]).toEqual({
        filename: `${required.id}-fuel-use-stock.csv`,
        href: `blob:fuel-${count}`,
      });
      expect(createObjectURL).toHaveBeenCalledTimes(count);
      expect(blobs[count - 1].type).toBe('text/csv;charset=utf-8');
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blobs[count - 1]);
      });
      expect(content).toBe(expectedCsv);
      expect(revokeObjectURL).toHaveBeenCalledTimes(count);
      expect(revokeObjectURL).toHaveBeenLastCalledWith(`blob:fuel-${count}`);
    };
    api.plants.mockReturnValue({
      ...queryState,
      data: plantRequirements.map((plant) => ({ ...plant, fuelUnit: plant.id === required.id ? fuelUnit : '—' })),
    });
    const originalReadings = {
      ...readingsFor(required),
      dailyTrend: [
        { date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 },
        { date: '2026-02-03', fuelConsumption: 1500, fuelStockM3: 450 },
      ],
    };
    const recoveredReadings = {
      ...originalReadings,
      dailyTrend: [
        { date: '2026-02-02', fuelConsumption: 2400, fuelStockM3: 600 },
        { date: '2026-02-03', fuelConsumption: 900, fuelStockM3: 550 },
      ],
    };
    let failed = false;
    let readings = originalReadings;
    const refetch = vi.fn(() => {
      failed = false;
      readings = recoveredReadings;
      return Promise.resolve();
    });
    const defaultReadings = api.readings.getMockImplementation()!;
    api.readings.mockImplementation((params) => params.plantId === required.id
      ? { ...queryState, isError: failed, data: failed && !cached ? undefined : readings, refetch }
      : defaultReadings(params));
    const { rerender } = render(<PortfolioPage />);
    await user.selectOptions(screen.getByTestId('select-plant'), required.id);

    const chart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(chart).getByText(`Fuel use · ${fuelUnit}`)).toBeTruthy();
    expect(within(chart).getByText('Usable stock · m³')).toBeTruthy();
    expect(within(chart).queryByText('No chart data for this date range')).toBeNull();
    expect(chart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    const originalFuelPath = chart.querySelector('.recharts-bar-rectangle path')!.getAttribute('d');
    const originalStockPath = chart.querySelector('.recharts-line-curve')!.getAttribute('d');
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();
    await expectFuelDownload([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","1200","500"',
      '"2026-02-03","1500","450"',
    ].join('\n'), 1);

    failed = true;
    rerender(<PortfolioPage />);
    expect(screen.getByText(readingsErrorMessage)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: title })).toBeNull();
    expect(screen.queryByRole('button', { name: exportName })).toBeNull();
    expect(screen.queryByText(`Fuel use · ${fuelUnit}`)).toBeNull();
    expect(screen.queryByText('Usable stock · m³')).toBeNull();
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(downloads).toHaveLength(1);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(csvDownload).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Retry plant readings' }));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(queryState.refetch).not.toHaveBeenCalled();
    rerender(<PortfolioPage />);

    expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe(required.id);
    expect(screen.queryByText(readingsErrorMessage)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry plant readings' })).toBeNull();
    expect(screen.getByTestId('selected-plant-telemetry')).toBeTruthy();
    const recoveredChart = screen.getByRole('heading', { name: title }).closest('section')!;
    expect(within(recoveredChart).getByText(`Fuel use · ${fuelUnit}`)).toBeTruthy();
    expect(within(recoveredChart).getByText('Usable stock · m³')).toBeTruthy();
    expect(recoveredChart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    expect(recoveredChart.querySelector('.recharts-bar-rectangle path')!.getAttribute('d')).not.toBe(originalFuelPath);
    expect(recoveredChart.querySelector('.recharts-line-curve')!.getAttribute('d')).not.toBe(originalStockPath);
    expect(screen.getByRole('button', { name: exportName })).toBeTruthy();
    await expectFuelDownload([
      '"date","fuelConsumption","fuelStockM3"',
      '"2026-02-02","2400","600"',
      '"2026-02-03","900","550"',
    ].join('\n'), 2);
    expect(csvDownload).toHaveBeenCalledTimes(2);
  });

  it.each([
    { label: 'no metric groups', metricGroups: [] },
    { label: 'an empty metric group', metricGroups: [{ name: 'Site readings', metrics: [] }] },
  ])('empty telemetry shows an explicit message, not previous readings ($label)', async ({ metricGroups }) => {
    const user = userEvent.setup();
    const required = plantRequirements[0];
    let empty = false;
    const defaultReadings = api.readings.getMockImplementation()!;
    api.readings.mockImplementation((params) => params.plantId === required.id && empty
      ? { ...queryState, data: { ...readingsFor(required), metricGroups, units: [] } }
      : defaultReadings(params));
    const { container, rerender } = render(<PortfolioPage />);
    await user.selectOptions(screen.getByTestId('select-plant'), required.id);
    expect(screen.getByTestId('plant-metric-active-power')).toBeTruthy();

    empty = true;
    rerender(<PortfolioPage />);
    expect(within(screen.getByTestId('selected-plant-telemetry')).getByText(noTelemetryMessage)).toBeTruthy();
    expect(container.querySelectorAll('[data-testid^="plant-metric-"]')).toHaveLength(0);
    expect(container.querySelectorAll('[data-testid^="plant-telemetry-unit-"]')).toHaveLength(0);
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(readingsErrorMessage)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry plant readings' })).toBeNull();
    expect(screen.getByTestId('selected-plant-telemetry').querySelector('.animate-pulse')).toBeNull();

    await user.selectOptions(screen.getByTestId('select-plant'), '');
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(screen.queryByText(noTelemetryMessage)).toBeNull();
  });
});
