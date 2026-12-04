import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PortfolioPage from '../src/pages/portfolio';
import { plantRequirements } from './plant-requirements';

// Keep the generated useGetPlantDashboard, its query function and transport real.
// Unrelated portfolio/catalog hooks are fixtures so only readings hit the network.
vi.mock('@workspace/api-client-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@workspace/api-client-react')>();
  const idle = { isLoading: false, isFetching: false, isError: false, refetch: vi.fn() };
  return {
    ...actual,
    useGetPlants: () => ({
      ...idle,
      data: plantRequirements.map((plant, index) => ({ ...plant, fuelUnit: index === 0 ? 'L' : '—' })),
    }),
    useGetPortfolioDashboard: () => ({
      ...idle,
      data: {
        period: { dataStatus: 'available' }, summary: {}, countries: [], plants: [],
        dailyTrend: [], monthlyTrend: [], cumulativeTrend: [], recentEvents: [],
      },
    }),
  };
});

type Selection = { plantId: string; startDate: string; endDate: string };

function readings(generation: number, withFuelHistory = false) {
  return {
    plant: { lastUpdated: '2026-02-04T12:00:00.000Z', dataAgeMinutes: 0 },
    metricGroups: [{
      name: 'Selected-period energy',
      metrics: [{
        key: 'generation-period', label: 'Period generation',
        value: generation, unit: 'MWh', category: 'energy',
      }],
    }],
    units: [],
    dailyTrend: withFuelHistory
      ? [{ date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 }]
      : [],
  };
}

function deferredResponse(selection: Selection) {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return {
    selection,
    promise,
    complete: (generation: number, withFuelHistory = false) => {
      const response = new Response(JSON.stringify(readings(generation, withFuelHistory)), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
      resolve(response);
      return response;
    },
  };
}

let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
});

describe('portfolio readings query isolation', () => {
  it.each(['All plants', 'another country'] as const)(
    'keeps the plant cleared when abandoned readings succeed after selecting %s',
    async (clearWith) => {
      const user = userEvent.setup();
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
        // Ignore cancellation so the abandoned successful response really
        // reaches the generated query transport after selection is cleared.
        return request.promise;
      });
      vi.stubGlobal('fetch', fetch);

      render(<QueryClientProvider client={client}><PortfolioPage /></QueryClientProvider>);
      fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-03' } });
      expect(fetch).not.toHaveBeenCalled();
      await user.selectOptions(screen.getByTestId('select-plant'), plantRequirements[0].id);
      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0].selection).toEqual({
        plantId: plantRequirements[0].id, startDate: '2026-01-21', endDate: '2026-02-03',
      });
      expect(screen.getByTestId('selected-plant-telemetry')).toBeTruthy();
      expect(screen.getByRole('heading', { name: 'Fuel consumption & usable stock' })).toBeTruthy();

      if (clearWith === 'All plants') {
        await user.selectOptions(screen.getByTestId('select-plant'), '');
      } else {
        await user.selectOptions(screen.getByTestId('select-country'), 'Nepal');
      }

      const expectCleared = () => {
        expect((screen.getByTestId('select-plant') as HTMLSelectElement).value).toBe('');
        expect((screen.getByTestId('select-country') as HTMLSelectElement).value)
          .toBe(clearWith === 'All plants' ? '' : 'Nepal');
        expect((screen.getByRole('option', { name: 'All plants' }) as HTMLOptionElement).selected).toBe(true);
        expect(screen.queryByTestId('selected-plant-type')).toBeNull();
        expect(screen.queryByTestId('selected-plant-capacity')).toBeNull();
        expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
        expect(screen.queryByTestId('plant-metric-generation-period')).toBeNull();
        expect(screen.queryByText('98765')).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Fuel consumption & usable stock' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' })).toBeNull();
      };
      expectCleared();

      await act(async () => {
        const response = requests[0].complete(98765, true);
        await requests[0].promise;
        await waitFor(() => expect(response.bodyUsed).toBe(true));
        // Let body parsing and React Query notifications finish before
        // asserting that nothing has reappeared.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expectCleared();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the newest dates visible after a late response and isolates cached plant/date selections', async () => {
    const user = userEvent.setup();
    // Fresh cache per test; keep successful ranges fresh when revisiting them.
    // Retries/focus refetches would add unrelated requests to this ordering test.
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
      // Deliberately ignore AbortSignal: even a transport that finishes after
      // cancellation must never deliver the old period to the active observer.
      return request.promise;
    });
    vi.stubGlobal('fetch', fetch);

    render(<QueryClientProvider client={client}><PortfolioPage /></QueryClientProvider>);
    const changeDate = (field: 'from' | 'to', value: string) =>
      fireEvent.change(screen.getByTestId(`input-date-${field}`), { target: { value } });
    const firstPlant = plantRequirements[0].id;
    const otherPlant = plantRequirements[1].id;
    const initial = { plantId: firstPlant, startDate: '2026-01-21', endDate: '2026-02-03' };
    const older = { ...initial, startDate: '2026-01-22' };
    const newer = { ...older, endDate: '2026-02-04' };
    const queryKey = (selection: Selection) => ['portfolio-plant-readings', selection];
    const expectRequest = async (index: number, selection: Selection) => {
      await waitFor(() => expect(requests).toHaveLength(index + 1));
      expect(requests[index].selection).toEqual(selection);
      return requests[index];
    };
    const expectGeneration = async (generation: number, ...absent: number[]) => {
      await waitFor(() => {
        const telemetry = screen.getByTestId('selected-plant-telemetry');
        const metric = within(telemetry).getByTestId('plant-metric-generation-period');
        expect(within(metric).getByText(String(generation))).toBeTruthy();
        for (const value of absent) expect(within(telemetry).queryByText(String(value))).toBeNull();
      });
    };
    const complete = async (request: ReturnType<typeof deferredResponse>, generation: number) => {
      await act(async () => {
        request.complete(generation);
        await request.promise;
        // Flush Response body parsing and React Query's notification scheduler.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    // No plant means the real readings query is disabled.
    changeDate('to', initial.endDate);
    expect(fetch).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByTestId('select-plant'), firstPlant);
    const initialRequest = await expectRequest(0, initial);
    await complete(initialRequest, 111);
    await expectGeneration(111);

    // Change each date independently, leaving the first changed range pending.
    changeDate('from', older.startDate);
    const olderRequest = await expectRequest(1, older);
    changeDate('to', newer.endDate);
    const newerRequest = await expectRequest(2, newer);
    await complete(newerRequest, 333);
    await expectGeneration(333, 111, 222);
    await complete(olderRequest, 222);
    await expectGeneration(333, 111, 222);
    expect(client.getQueryData(queryKey(newer))).toEqual(readings(333));
    expect(client.getQueryData(queryKey(initial))).toEqual(readings(111));
    expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe(newer.startDate);
    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe(newer.endDate);

    // Load a range differing from the original only in endDate, then revisit
    // the original. This separates both date fields in the cache assertions.
    changeDate('from', initial.startDate);
    const endOnly = { ...initial, endDate: newer.endDate };
    const endOnlyRequest = await expectRequest(3, endOnly);
    await complete(endOnlyRequest, 444);
    await expectGeneration(444, 111, 222, 333);
    changeDate('to', initial.endDate);
    await expectGeneration(111, 222, 333, 444);
    expect(fetch).toHaveBeenCalledTimes(4);

    // The same dates for another plant need a separate cache entry.
    await user.selectOptions(screen.getByTestId('select-plant'), otherPlant);
    const otherSelection = { ...initial, plantId: otherPlant };
    const otherRequest = await expectRequest(4, otherSelection);
    await complete(otherRequest, 555);
    await expectGeneration(555, 111, 222, 333, 444);
    await user.selectOptions(screen.getByTestId('select-plant'), firstPlant);
    await expectGeneration(111, 222, 333, 444, 555);
    expect(client.getQueryData(queryKey(otherSelection))).toEqual(readings(555));

    changeDate('to', newer.endDate);
    await expectGeneration(444, 111, 222, 333, 555);
    changeDate('from', newer.startDate);
    await expectGeneration(333, 111, 222, 444, 555);
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});
