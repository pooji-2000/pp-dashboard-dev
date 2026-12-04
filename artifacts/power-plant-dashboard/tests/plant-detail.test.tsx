import { withoutHiddenMetricFields } from '@/lib/condition-metrics';
import { cloneElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import PlantDetailPage from '../src/pages/plant-detail';
import { csvDownload, formatNumber } from '../src/lib/dashboard';

const catalog = {
  id: 'test-thermal', name: 'Independent plant profile', country: 'Sri Lanka',
  technology: 'Thermal', capacityMW: 100, unitCount: 2, status: 'running',
};
const getPlantsMock = vi.hoisted(() => vi.fn());

// Exercise the real readings hook, transport and retained React Query cache.
// Only the independently available plant catalog is supplied separately.
vi.mock('@workspace/api-client-react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@workspace/api-client-react')>(),
  useGetPlants: getPlantsMock,
}));
vi.mock('../src/lib/dashboard', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/dashboard')>(),
  csvDownload: vi.fn(),
}));
vi.mock('recharts', async (importOriginal) => ({
  ...await importOriginal<typeof import('recharts')>(),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 800, height: 250 }),
}));

function readings(generation: number) {
  return {
    period: { dataStatus: 'partial', message: `Partial history ${generation}` },
    plant: {
      ...catalog, totalUnits: 2, runningUnits: 1, activePowerMW: 51.2,
      reactivePowerMvar: 12.3, generationMWh: generation, exportMWh: 900,
      plantFactorPct: 60, targetAchievementPct: 95, availabilityPct: 98,
      lastUpdated: '2026-02-03T12:34:00.000Z', dataAgeMinutes: 2,
    },
    current: { outageHours: 3, lostEnergyMWh: 42, trips: 1 },
    units: [{
      id: 'unit-one', name: `Unit reading ${generation}`, type: 'Turbine', status: 'running',
      activePowerMW: 51.2, reactivePowerMvar: 12.3, availabilityPct: 98,
      temperatureC: 65, vibration: 0.5, operatingHours: 700,
    }],
    metricGroups: [{
      name: 'Thermal readings',
      metrics: [
        { key: 'auxiliary-power', label: 'Auxiliary power · live', value: 2.1, unit: 'MW' },
        { key: 'auxiliary-energy', label: 'Auxiliary consumption', value: 13.1, unit: 'MWh' },
        { key: 'fuel-cover', label: 'Fuel cover · latest', value: 40, unit: 'h' },
        { key: 'heat-rate', label: `Heat rate ${generation}`, value: 8000, unit: 'kJ/kWh' },
      ],
    }],
    hourlyTrend: [{
      timestamp: '2026-02-03T12:34:00.000Z',
      activePowerMW: 51.2, reactivePowerMvar: 12.3, targetPowerMW: 100,
    }, {
      timestamp: '2026-02-03T12:35:00.000Z',
      activePowerMW: 52, reactivePowerMvar: 13, targetPowerMW: 100,
    }],
    dailyTrend: [{
      date: '2026-02-03', generationMWh: generation, exportMWh: 900,
      activePowerMW: 51.2, reactivePowerMvar: 12.3, fuelConsumption: 678,
    }, {
      date: '2026-02-04', generationMWh: generation + 1, exportMWh: 901,
      activePowerMW: 52, reactivePowerMvar: 13, fuelConsumption: 679,
    }],
    events: [{
      id: 'event-one', category: 'Trip', severity: 'warning',
      message: `Event reading ${generation}`, occurredAt: '2026-02-03T12:34:00.000Z',
      durationHours: 3, lostEnergyMWh: 42,
    }],
  };
}

const exports = [
  ['Output · rolling 60 minutes', 'rolling-live-output', 'hourlyTrend'],
  ['Daily generation & export', 'daily-energy', 'dailyTrend'],
  ['Daily active & reactive power', 'daily-power-history', 'dailyTrend'],
  ['Fuel consumption history', 'resource-history', 'dailyTrend'],
  ['unit data', 'unit-details', 'units'],
] as const;

let client: QueryClient;
beforeEach(() => {
  getPlantsMock.mockReturnValue({ data: [catalog], refetch: vi.fn() });
});
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount(plantId = catalog.id) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnWindowFocus: false } },
  });
  const location = memoryLocation({ path: `/plant/${plantId}` });
  return render(
    <QueryClientProvider client={client}>
      <Router hook={location.hook}>
        <Route path="/plant/:plantId"><PlantDetailPage /></Route>
      </Router>
    </QueryClientProvider>,
  );
}

function expectProfile() {
  expect(screen.getByRole('heading', { name: catalog.name })).toBeTruthy();
  expect(screen.getByText('Asset profile / Sri Lanka')).toBeTruthy();
  expect(screen.getByText('Thermal · 2 units')).toBeTruthy();
  expect(screen.getByTestId('plant-profile-capacity').textContent).toBe('100 MW');
}

async function expectReadings(data: ReturnType<typeof readings>) {
  await screen.findByText(`Event reading ${data.plant.generationMWh}`);
  expect(screen.getByText('Auxiliary consumption')).toBeTruthy();
  expect(screen.queryByText(`Heat rate ${data.plant.generationMWh}`)).toBeNull();
  expect(screen.queryByText(/Fuel cover/)).toBeNull();
  expect(screen.getByTestId('plant-detail-reading-auxiliary-power')).toBeTruthy();
  const liveMetrics = screen.getByTestId('plant-detail-metric-group-0-live');
  const periodMetrics = screen.getByTestId('plant-detail-metric-group-0-period');
  expect(liveMetrics.compareDocumentPosition(periodMetrics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId('plant-unit-live-table')).toBeTruthy();
  expect(screen.getByTestId('plant-unit-period-table')).toBeTruthy();
  expect(screen.getAllByText(`Unit reading ${data.plant.generationMWh}`)).toHaveLength(2);
  const generation = screen.getByText('Generation', { exact: true, selector: 'p' }).closest('div')!;
  expect(within(generation).getByText(formatNumber(data.plant.generationMWh, 0))).toBeTruthy();
  for (const [label] of exports) expect(screen.getByRole('button', { name: `Export ${label} as CSV` })).toBeTruthy();
  // Update times and data age are intentionally not displayed.
  expect(screen.queryByText(/Last telemetry update|Sample age|Sample updated|^Updated \d/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expectProfile();
}

async function expectExports(data: ReturnType<typeof readings>) {
  vi.mocked(csvDownload).mockClear();
  for (const [label, filename, key] of exports) {
    await userEvent.click(screen.getByRole('button', { name: `Export ${label} as CSV` }));
    expect(csvDownload).toHaveBeenLastCalledWith(`${catalog.id}-${filename}.csv`, withoutHiddenMetricFields(data[key] as object[]));
  }
  expect(csvDownload).toHaveBeenCalledTimes(exports.length);
}

describe('standalone plant detail readings availability', () => {
  it('places separate GT01, GT02 and ST charts in Yugadhanavi daily power history', async () => {
    const plantId = 'yugadhanavi';
    const data = readings(12345);
    const unitNames = ['GT01', 'GT02', 'ST'];
    data.plant = { ...data.plant, id: plantId, name: plantId, unitCount: unitNames.length, totalUnits: unitNames.length };
    data.units = unitNames.map((name) => ({
      ...data.units[0],
      id: `${plantId}-${name}`,
      name,
      type: name === 'ST' ? 'Steam turbine' : 'Gas turbine',
      activePowerMW: name === 'GT01' ? 110 : name === 'GT02' ? 120 : 80,
      reactivePowerMvar: name === 'GT01' ? 15 : name === 'GT02' ? 17 : 10,
    }));
    Object.assign(data, {
      unitPowerTrend: Array.from({ length: 337 }, (_, index) => ({
        timestamp: new Date(Date.UTC(2026, 1, 3, 12, 0) + index * 30 * 60_000).toISOString(),
        units: data.units.map((unit, unitIndex) => ({
          id: unit.id,
          name: unit.name,
          type: unit.type,
          activePowerMW: unit.activePowerMW + index * (unitIndex + 1) * 0.1,
          reactivePowerMvar: unit.reactivePowerMvar + index * (unitIndex + 1) * 0.01,
        })),
      })),
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));

    mount(plantId);

    const curves = await screen.findByTestId('yugadhanavi-daily-power-curves');
    expect(within(curves).getByText('Daily active & reactive power')).toBeTruthy();
    const chartGroups = [...curves.querySelectorAll<HTMLElement>('[data-testid^="unit-power-group-"]')];
    expect(chartGroups.map((group) => group.dataset.testid)).toEqual(unitNames.map((name) => `unit-power-group-${name.toLowerCase()}`));
    expect(within(curves).getByTestId('unit-power-charts').className).toContain('grid-cols-1');
    for (const unitName of unitNames) {
      const unitKey = unitName.toLowerCase();
      const group = within(curves).getByTestId(`unit-power-group-${unitKey}`);
      const chart = within(group).getByTestId(`unit-power-chart-${unitKey}`);
      expect(chart.textContent).toContain(`Daily active & reactive power · ${unitName}`);
      expect(chart.querySelectorAll('.recharts-line-curve')).toHaveLength(2);
      expect(chart.textContent).toContain('Active power · MW');
      expect(chart.textContent).toContain('Reactive power · Mvar');
      expect(chart.textContent).toContain('daily average · last 7 days');
    }
    expect(screen.queryByTestId('combined-cycle-unit-power-curves')).toBeNull();

    vi.mocked(csvDownload).mockClear();
    await userEvent.click(within(curves).getByRole('button', { name: 'Export Daily active & reactive power · GT01 as CSV' }));
    expect(csvDownload).toHaveBeenLastCalledWith(
      `${plantId}-gt01-daily-active-reactive-power.csv`,
      expect.arrayContaining([expect.objectContaining({ date: '2026-02-03', activePowerMW: 111.15, reactivePowerMvar: 15.12 })]),
    );
  });

  it('does not place unit power charts on Sobadhanavi', async () => {
    const data = readings(12345);
    data.plant = { ...data.plant, id: 'sobadhanavi', name: 'Sobadhanavi' };
    Object.assign(data, {
      unitPowerTrend: [{
        timestamp: '2026-02-03T12:00:00.000Z',
        units: [{ id: 'unit-one', name: 'GT01', type: 'Gas turbine', activePowerMW: 50, reactivePowerMvar: 12 }],
      }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));

    mount('sobadhanavi');

    await screen.findByText('Event reading 12345');
    expect(screen.queryByTestId('unit-power-charts')).toBeNull();
    expect(screen.queryByTestId('yugadhanavi-daily-power-curves')).toBeNull();
  });

  it('shows successful readings, charts, metadata and matching CSV downloads', async () => {
    const data = readings(12345);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));
    const { container } = mount();
    await expectReadings(data);
    expect(container.querySelector('.recharts-area-area')).not.toBeNull();
    expect(container.querySelector('.recharts-line-curve')).not.toBeNull();
    await expectExports(data);
  });

  it('recovers after a scheduled polling failure without manual retry', async () => {
    vi.useFakeTimers();
    const initial = readings(12345);
    const recovered = readings(54321);
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(initial))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(Response.json(recovered));
    vi.stubGlobal('fetch', fetch);

    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const assertReadings = (data: ReturnType<typeof readings>) => {
      expect(screen.getByText(`Event reading ${data.plant.generationMWh}`)).toBeTruthy();
      expect(screen.queryByText(`Heat rate ${data.plant.generationMWh}`)).toBeNull();
      expect(screen.getAllByText(`Unit reading ${data.plant.generationMWh}`)).toHaveLength(2);
      expect(screen.getByText('Live unit readings are listed first; operating totals for the selected period follow below. Per-unit limits are illustrative, not verified nameplate ratings.')).toBeTruthy();
      for (const [label] of exports) expect(screen.getByRole('button', { name: `Export ${label} as CSV` })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expectProfile();
    };
    assertReadings(initial);
    expect(fetch).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(fetch).toHaveBeenCalledTimes(2);

    expect(screen.getByRole('alert').textContent).toContain('Plant telemetry is unavailable.');
    expect(screen.queryAllByRole('button', { name: /Export .* as CSV/ })).toHaveLength(0);
    expect(screen.queryByText(`Event reading ${initial.plant.generationMWh}`)).toBeNull();
    expect(screen.queryByText(`Heat rate ${initial.plant.generationMWh}`)).toBeNull();
    expect(screen.queryByText(`Unit reading ${initial.plant.generationMWh}`)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(fetch).toHaveBeenCalledTimes(3);
    assertReadings(recovered);
    expect(screen.queryByText(`Event reading ${initial.plant.generationMWh}`)).toBeNull();

    vi.mocked(csvDownload).mockClear();
    for (const [label, filename, key] of exports) {
      screen.getByRole('button', { name: `Export ${label} as CSV` }).click();
      expect(csvDownload).toHaveBeenLastCalledWith(`${catalog.id}-${filename}.csv`, withoutHiddenMetricFields(recovered[key] as object[]));
    }
    expect(csvDownload).toHaveBeenCalledTimes(exports.length);
  });

  it('uses successful telemetry for the profile when the plant catalog fails', async () => {
    const data = readings(12345);
    data.plant = {
      ...data.plant,
      name: 'Telemetry-backed profile',
      country: 'Telemetry Island',
      technology: 'Hydro',
      capacityMW: 120,
      unitCount: 4,
      totalUnits: 4,
    };
    getPlantsMock.mockReturnValue({ data: undefined, isError: true, refetch: vi.fn() });
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(data)));

    mount();

    await screen.findByText(`Event reading ${data.plant.generationMWh}`);
    expect(screen.getByRole('heading', { name: 'Telemetry-backed profile' })).toBeTruthy();
    expect(screen.getByText('Asset profile / Telemetry Island')).toBeTruthy();
    expect(screen.getByText('Hydro · 4 units')).toBeTruthy();
    expect(screen.getByTestId('plant-profile-capacity').textContent).toBe('120 MW');
    expect(screen.getAllByText('running', { exact: true }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Last telemetry update|^Updated \d/)).toBeNull();
  });

  it('keeps catalog profile metadata while initial telemetry failure hides operating status and freshness', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })));

    mount();

    await screen.findByRole('alert');
    expectProfile();
    expect(screen.queryByText('running', { exact: true })).toBeNull();
    expect(screen.queryByText(/Last telemetry update/)).toBeNull();
    expect(screen.queryByText(/^Updated \d/)).toBeNull();
    expect(screen.queryByText(/Sample updated/)).toBeNull();
  });

  it.each([false, true])('hides failed readings and exports, preserves metadata and recovers on retry (retained cache: %s)', async (cached) => {
    const original = readings(12345);
    const recovered = readings(54321);
    let resolveRetry!: (response: Response) => void;
    const retry = new Promise<Response>((resolve) => { resolveRetry = resolve; });
    const fetch = vi.fn()
      .mockResolvedValueOnce(cached ? Response.json(original) : new Response('Unavailable', { status: 503 }));
    if (cached) fetch.mockResolvedValueOnce(new Response('Unavailable', { status: 503 }));
    fetch.mockImplementationOnce(() => retry);
    vi.stubGlobal('fetch', fetch);
    const { container } = mount();

    if (cached) {
      await expectReadings(original);
      await userEvent.click(screen.getByTestId('button-refresh'));
    }
    await screen.findByRole('alert');
    const assertUnavailable = () => {
      expectProfile();
      expect(screen.queryAllByRole('button', { name: /Export .* as CSV/ })).toHaveLength(0);
      expect(screen.queryByRole('table')).toBeNull();
      expect(container.querySelector('.recharts-wrapper')).toBeNull();
      for (const text of [
        /Event reading/, /Heat rate/, /Unit reading/, /Partial history/,
        /Last telemetry update/, /^Updated \d/, /Sample updated/,
        /No plant events/, /No plant history/, /No unit telemetry/,
        'Active power', 'Generation', 'Availability', 'running',
      ]) expect(screen.queryByText(text, { exact: true })).toBeNull();
    };
    expect(screen.getByRole('alert').textContent).toContain('Plant telemetry is unavailable.');
    assertUnavailable();
    const dashboardQuery = client.getQueryCache().findAll({ queryKey: ['plant-dashboard-live'] })[0];
    expect(dashboardQuery.state.status).toBe('error');
    expect(dashboardQuery.state.data).toEqual(cached ? original : undefined);

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(cached ? 3 : 2));
    assertUnavailable();
    if (cached) expect((screen.getByRole('button', { name: 'Retrying…' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { resolveRetry(Response.json(recovered)); });
    await expectReadings(recovered);
    expect(screen.queryByText('Event reading 12345')).toBeNull();
    await expectExports(recovered);
  });
});
