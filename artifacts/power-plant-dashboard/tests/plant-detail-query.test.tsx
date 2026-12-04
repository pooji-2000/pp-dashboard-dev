import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router } from 'wouter';
import { memoryLocation } from 'wouter/memory-location';
import PlantDetailPage from '../src/pages/plant-detail';
import { formatNumber } from '../src/lib/dashboard';
import { withoutHiddenMetricFields } from '../src/lib/condition-metrics';

const csvDownloadMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/dashboard', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/dashboard')>(),
  csvDownload: csvDownloadMock,
}));

const catalog = {
  id: 'test-thermal', name: 'Date isolation plant', country: 'Sri Lanka',
  technology: 'Thermal', capacityMW: 100, unitCount: 2, status: 'running',
};

// Only the independent catalog is a fixture. Keep the generated
// useGetPlantDashboard, query options and fetch transport real.
vi.mock('@workspace/api-client-react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@workspace/api-client-react')>(),
  useGetPlants: () => ({ data: [catalog], refetch: vi.fn() }),
}));

type Selection = { plantId: string; startDate: string; endDate: string };

function readings(generation: number, unitOutputAvailable = true) {
  return {
    period: { dataStatus: 'available' },
    plant: {
      ...catalog, totalUnits: 2, runningUnits: unitOutputAvailable ? 1 : null, unitOutputAvailable, activePowerMW: 51.2,
      reactivePowerMvar: 12.3, generationMWh: generation, exportMWh: generation - 10,
      plantFactorPct: 60, targetAchievementPct: 95, availabilityPct: 98,
      lastUpdated: '2026-02-03T12:34:00.000Z', dataAgeMinutes: 2,
    },
    current: { outageHours: 3, lostEnergyMWh: 42, trips: 1 },
    units: unitOutputAvailable ? [{
      id: 'unit-one', name: `Unit reading ${generation}`, type: 'Turbine', status: 'running',
      activePowerMW: 51.2, reactivePowerMvar: 12.3, availabilityPct: 98,
      temperatureC: 65, vibration: 0.5, operatingHours: generation,
    }] : [],
    metricGroups: [{
      name: 'Selected-period readings',
      metrics: [{
        key: 'unit-one-generation', label: 'Unit generation',
        value: generation, unit: 'MWh', category: 'energy',
      }],
    }],
    hourlyTrend: [],
    dailyTrend: [{
      date: ({
        111: '2026-01-23',
        222: '2026-01-24',
        333: '2026-02-04',
        444: '2026-02-01',
        555: '2026-02-03',
        666: '2026-02-01',
        777: '2026-01-01',
        888: '2026-01-28',
        999: '2026-01-05',
        1000: '2025-11-06',
      } as Record<number, string>)[generation],
      generationMWh: generation,
      exportMWh: generation - 10,
      activePowerMW: generation + 1,
      reactivePowerMvar: generation + 2,
    }],
    events: [],
  };
}

function deferredResponse(selection: Selection) {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return {
    selection,
    promise,
    complete: (generation: number, unitOutputAvailable = true) =>
      resolve(Response.json(readings(generation, unitOutputAvailable))),
  };
}

let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  csvDownloadMock.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('plant detail readings query isolation', () => {
  it('requests and displays each date shortcut window', async () => {
    // Freeze only the date, leaving fetch/React Query notification timers real.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false },
      },
    });
    const requests: ReturnType<typeof deferredResponse>[] = [];
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      expect(url.pathname).toBe('/api/plant-dashboard');
      const request = deferredResponse({
        plantId: url.searchParams.get('plantId')!,
        startDate: url.searchParams.get('startDate')!,
        endDate: url.searchParams.get('endDate')!,
      });
      requests.push(request);
      return request.promise;
    });
    vi.stubGlobal('fetch', fetch);
    const location = memoryLocation({ path: `/plant/${catalog.id}` });
    render(
      <QueryClientProvider client={client}>
        <Router hook={location.hook}>
          <Route path="/plant/:plantId"><PlantDetailPage /></Route>
        </Router>
      </QueryClientProvider>,
    );

    const initial = { plantId: catalog.id, startDate: '2026-01-21', endDate: '2026-02-03' };
    const expectRequest = async (index: number, selection: Selection) => {
      await waitFor(() => expect(requests).toHaveLength(index + 1));
      expect(requests[index].selection).toEqual(selection);
      return requests[index];
    };
    const expectDates = (selection: Selection) => {
      expect((screen.getByTestId('input-plant-date-from') as HTMLInputElement).value).toBe(selection.startDate);
      expect((screen.getByTestId('input-plant-date-to') as HTMLInputElement).value).toBe(selection.endDate);
    };
    const expectReadings = async (generation: number, ...absent: number[]) => {
      await waitFor(() => {
        const card = screen.getByText('Generation', { exact: true, selector: 'p' }).closest('div')!;
        expect(within(card).getByText(formatNumber(generation, 0))).toBeTruthy();
        expect(screen.getAllByText(`Unit reading ${generation}`)).toHaveLength(2);
        for (const value of absent) {
          expect(within(card).queryByText(formatNumber(value, 0))).toBeNull();
          expect(screen.queryByText(`Unit reading ${value}`)).toBeNull();
        }
      });
    };
    const complete = async (
      request: ReturnType<typeof deferredResponse>,
      generation: number,
      unitOutputAvailable = true,
    ) => {
      await act(async () => {
        request.complete(generation, unitOutputAvailable);
        await request.promise;
        // Flush body parsing and the observer notification scheduler.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    const initialRequest = await expectRequest(0, initial);
    await complete(initialRequest, 111, false);
    await waitFor(() => {
      const status = screen.getByRole('status');
      expect(status.textContent).toContain('Unit output unavailable until an illustrative rating profile is configured');
      expect(status.textContent).toContain('plant-level readings remain available');
      expect(screen.getByText('Unavailable')).toBeTruthy();
      expect(screen.getByText('Simulated unit output is unavailable until an illustrative rating profile is configured.')).toBeTruthy();
    });
    expect(screen.getByText(formatNumber(51.2))).toBeTruthy();
    expectDates(initial);

    const shortcuts = [
      { label: 'Today', selection: { ...initial, startDate: '2026-02-03' }, generation: 555 },
      { label: 'MTD', selection: { ...initial, startDate: '2026-02-01' }, generation: 666 },
      { label: 'YTD', selection: { ...initial, startDate: '2026-01-01' }, generation: 777 },
      { label: '7D', selection: { ...initial, startDate: '2026-01-28' }, generation: 888 },
      { label: '30D', selection: { ...initial, startDate: '2026-01-05' }, generation: 999 },
      { label: '90D', selection: { ...initial, startDate: '2025-11-06' }, generation: 1000 },
    ];
    const displayedGenerations: number[] = [];
    for (const [index, shortcut] of shortcuts.entries()) {
      fireEvent.click(screen.getByRole('button', { name: shortcut.label }));
      const request = await expectRequest(index + 1, shortcut.selection);
      expectDates(shortcut.selection);
      await complete(request, shortcut.generation);
      await expectReadings(shortcut.generation, ...displayedGenerations);
      expectDates(shortcut.selection);
      displayedGenerations.push(shortcut.generation);
    }
    expect(fetch).toHaveBeenCalledTimes(shortcuts.length + 1);
  });

  it('keeps the latest period after a late response and restores successful cached ranges', async () => {
    // Freeze only the date, leaving fetch/React Query notification timers real.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false },
      },
    });
    const requests: ReturnType<typeof deferredResponse>[] = [];
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      expect(url.pathname).toBe('/api/plant-dashboard');
      const request = deferredResponse({
        plantId: url.searchParams.get('plantId')!,
        startDate: url.searchParams.get('startDate')!,
        endDate: url.searchParams.get('endDate')!,
      });
      requests.push(request);
      // Ignore cancellation so a superseded transport really finishes late.
      return request.promise;
    });
    vi.stubGlobal('fetch', fetch);
    const location = memoryLocation({ path: `/plant/${catalog.id}` });
    render(
      <QueryClientProvider client={client}>
        <Router hook={location.hook}>
          <Route path="/plant/:plantId"><PlantDetailPage /></Route>
        </Router>
      </QueryClientProvider>,
    );

    const initial = { plantId: catalog.id, startDate: '2026-01-21', endDate: '2026-02-03' };
    const older = { ...initial, startDate: '2026-01-22' };
    const newer = { ...older, endDate: '2026-02-04' };
    const queryKey = (selection: Selection) => ['plant-dashboard-live', selection];
    const changeDate = (field: 'from' | 'to', value: string) =>
      fireEvent.change(screen.getByTestId(`input-plant-date-${field}`), { target: { value } });
    const expectDates = (selection: Selection) => {
      expect((screen.getByTestId('input-plant-date-from') as HTMLInputElement).value).toBe(selection.startDate);
      expect((screen.getByTestId('input-plant-date-to') as HTMLInputElement).value).toBe(selection.endDate);
    };
    const expectRequest = async (index: number, selection: Selection) => {
      await waitFor(() => expect(requests).toHaveLength(index + 1));
      expect(requests[index].selection).toEqual(selection);
      return requests[index];
    };
    const expectReadings = async (generation: number, ...absent: number[]) => {
      await waitFor(() => {
        const card = screen.getByText('Generation', { exact: true, selector: 'p' }).closest('div')!;
        expect(within(card).getByText(formatNumber(generation, 0))).toBeTruthy();
        expect(screen.getAllByText(`Unit reading ${generation}`)).toHaveLength(2);
        for (const value of absent) {
          expect(within(card).queryByText(formatNumber(value, 0))).toBeNull();
          expect(screen.queryByText(`Unit reading ${value}`)).toBeNull();
        }
      });
    };
    const expectExports = (generation: number) => {
      const selected = readings(generation);
      fireEvent.click(screen.getByRole('button', { name: 'Export Daily generation & export as CSV' }));
      expect(csvDownloadMock).toHaveBeenLastCalledWith(`${catalog.id}-daily-energy.csv`, selected.dailyTrend);
      fireEvent.click(screen.getByRole('button', { name: 'Export Daily active & reactive power as CSV' }));
      expect(csvDownloadMock).toHaveBeenLastCalledWith(`${catalog.id}-daily-power-history.csv`, selected.dailyTrend);
      fireEvent.click(screen.getByRole('button', { name: 'Export unit data as CSV' }));
      expect(csvDownloadMock).toHaveBeenLastCalledWith(`${catalog.id}-unit-details.csv`, withoutHiddenMetricFields(selected.units));
    };
    const complete = async (request: ReturnType<typeof deferredResponse>, generation: number) => {
      await act(async () => {
        request.complete(generation);
        await request.promise;
        // Flush body parsing and the observer notification scheduler.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    await complete(await expectRequest(0, initial), 111);
    await expectReadings(111);
    expectDates(initial);

    // Change both date fields independently while the older request is pending.
    changeDate('from', older.startDate);
    const olderRequest = await expectRequest(1, older);
    changeDate('to', newer.endDate);
    const newerRequest = await expectRequest(2, newer);
    await complete(newerRequest, 333);
    await expectReadings(333, 111, 222);
    expectExports(333);
    await complete(olderRequest, 222);
    await expectReadings(333, 111, 222);
    expectExports(333);
    expectDates(newer);
    expect(client.getQueryData(queryKey(newer))).toEqual(readings(333));
    expect(client.getQueryData(queryKey(initial))).toEqual(readings(111));

    // A fourth successful range separates startDate and endDate cache identity.
    changeDate('from', initial.startDate);
    const endOnly = { ...initial, endDate: newer.endDate };
    await complete(await expectRequest(3, endOnly), 444);
    await expectReadings(444, 111, 222, 333);
    expectDates(endOnly);
    changeDate('to', initial.endDate);
    await expectReadings(111, 222, 333, 444);
    expectExports(111);
    expectDates(initial);

    // Revisit each successful range without issuing any additional fetch.
    changeDate('to', newer.endDate);
    await expectReadings(444, 111, 222, 333);
    expectExports(444);
    changeDate('from', newer.startDate);
    await expectReadings(333, 111, 222, 444);
    expectExports(333);
    expectDates(newer);
    expect(client.getQueryData(queryKey(endOnly))).toEqual(readings(444));
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
