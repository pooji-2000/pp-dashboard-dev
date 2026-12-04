import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cloneElement, type ReactElement } from 'react';
import PortfolioPage from '../src/pages/portfolio';
import { plantRequirements } from './plant-requirements';

// The plant catalog is unrelated to date requests. Keep both generated
// dashboard hooks and their fetch transport real.
vi.mock('@workspace/api-client-react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@workspace/api-client-react')>(),
  useGetPlants: () => ({
    data: plantRequirements.map((plant, index) => ({
      ...plant,
      fuelUnit: index === 0 ? 'L' : '—',
    })),
    isLoading: false,
    isFetching: false,
    isError: false,
    dataUpdatedAt: 1,
    refetch: vi.fn(),
  }),
}));

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    // jsdom has no layout; give the actual chart components a fixed viewport.
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 800, height: 230 }),
  };
});

type Selection = { plantId?: string; startDate: string; endDate: string };
type RequestRecord = {
  pathname: string;
  selection: Selection;
  hasStartDate: boolean;
  hasEndDate: boolean;
  search: string;
  status: number;
};

const plant = plantRequirements[0];
const initialSelection = {
  plantId: plant.id,
  startDate: '2026-01-21',
  endDate: '2026-02-03',
};

function portfolioResponse(generation: number) {
  return {
    demoData: true,
    period: { dataStatus: 'available' },
    summary: {
      generationMWh: generation,
      exportMWh: generation - 10,
      activePowerMW: 51,
      reactivePowerMvar: 12,
      plantFactorPct: 60,
      targetAchievementPct: 95,
      availabilityPct: 98,
      runningUnits: 1,
      totalUnits: 2,
      eventCount: 1,
    },
    countries: [],
    plants: [],
    dailyTrend: [{ date: '2026-02-02', generationMWh: generation, exportMWh: generation - 10 }],
    monthlyTrend: [{ month: '2026-02', generationMWh: generation, targetMWh: 100 }],
    cumulativeTrend: [{ date: '2026-02-02', generationMWh: generation, exportMWh: generation - 10 }],
    recentEvents: [{
      id: `event-${generation}`,
      plantName: plant.name,
      category: 'Operations',
      severity: 'info',
      message: `Fleet reading ${generation}`,
      occurredAt: '2026-02-02T12:00:00.000Z',
    }],
    finance: {
      demoData: true,
      estimatedRevenueUsd: generation,
      estimatedOperatingCostUsd: 20,
      outstandingPaymentsUsd: 10,
      assumptions: 'Integration-test data',
    },
  };
}

function plantResponse(generation: number) {
  return {
    plant: { lastUpdated: '2026-02-03T12:00:00.000Z', dataAgeMinutes: 0 },
    metricGroups: [{
      name: 'Plant readings',
      metrics: [
        { key: 'active-power', label: 'Active power', value: 51, unit: 'MW', category: 'power' },
        { key: 'generation-period', label: 'Period generation', value: generation, unit: 'MWh', category: 'energy' },
      ],
    }],
    units: [],
    dailyTrend: [{ date: '2026-02-02', fuelConsumption: 1200, fuelStockM3: 500 }],
  };
}

function invalidSelection({ startDate, endDate }: Selection) {
  return !startDate || !endDate || startDate > endDate;
}

function responseFor(pathname: string, selection: Selection) {
  if (invalidSelection(selection)) {
    return Response.json({ message: 'Choose a valid date range.' }, { status: 400 });
  }
  const isInitialRange = selection.startDate === initialSelection.startDate
    && selection.endDate === initialSelection.endDate;
  if (pathname === '/api/dashboard') {
    return Response.json(portfolioResponse(isInitialRange ? 54321 : 65432));
  }
  if (pathname === '/api/plant-dashboard') {
    return Response.json(plantResponse(isInitialRange ? 98765 : 87654));
  }
  throw new Error(`Unexpected request: ${pathname}`);
}

let client: QueryClient;

afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('portfolio rejected manual date requests', () => {
  it.each([
    {
      name: 'blank start date',
      invalid: { startDate: '', endDate: initialSelection.endDate },
      corrected: { startDate: '2026-01-22', endDate: initialSelection.endDate },
    },
    {
      name: 'blank end date',
      invalid: { startDate: initialSelection.startDate, endDate: '' },
      corrected: { startDate: initialSelection.startDate, endDate: '2026-02-02' },
    },
    {
      name: 'reversed dates',
      invalid: { startDate: '2026-02-04', endDate: initialSelection.endDate },
      corrected: { startDate: '2026-01-22', endDate: initialSelection.endDate },
    },
  ])('sends $name to both APIs, hides cached readings after 400, and recovers when corrected', async ({ invalid, corrected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    const user = userEvent.setup();
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false },
      },
    });

    const requests: RequestRecord[] = [];
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const selection: Selection = {
        ...(url.searchParams.has('plantId') ? { plantId: url.searchParams.get('plantId')! } : {}),
        startDate: url.searchParams.get('startDate') ?? '',
        endDate: url.searchParams.get('endDate') ?? '',
      };
      const response = responseFor(url.pathname, selection);
      requests.push({
        pathname: url.pathname,
        selection,
        hasStartDate: url.searchParams.has('startDate'),
        hasEndDate: url.searchParams.has('endDate'),
        search: url.search,
        status: response.status,
      });
      return Promise.resolve(response);
    });
    vi.stubGlobal('fetch', fetch);

    render(<QueryClientProvider client={client}><PortfolioPage /></QueryClientProvider>);

    const dashboardRequest = (selection: Selection, pathname: string) =>
      requests.find((request) => request.pathname === pathname
        && request.selection.startDate === selection.startDate
        && request.selection.endDate === selection.endDate
        && request.selection.plantId === selection.plantId);
    const waitForRequest = async (selection: Selection, pathname: string) => {
      await waitFor(() => expect(
        dashboardRequest(selection, pathname),
        `Expected ${pathname} for ${JSON.stringify(selection)}; got ${JSON.stringify(requests)}`,
      ).toBeDefined());
      return dashboardRequest(selection, pathname)!;
    };
    const changeDate = (field: 'from' | 'to', value: string) => {
      fireEvent.change(screen.getByTestId(`input-date-${field}`), { target: { value } });
    };
    const portfolioCacheKey = (selection: Selection) => ['/api/dashboard', {
      startDate: selection.startDate,
      endDate: selection.endDate,
      ...(selection.plantId ? { plantId: selection.plantId } : {}),
    }];
    const readingsCacheKey = (selection: Selection) => ['portfolio-plant-readings', selection];

    const initialDates = { startDate: initialSelection.startDate, endDate: initialSelection.endDate };
    const initialPortfolioRequest = await waitForRequest(initialDates, '/api/dashboard');
    expect(initialPortfolioRequest.selection).toEqual({
      startDate: initialSelection.startDate,
      endDate: initialSelection.endDate,
    });
    await waitFor(() => expect(screen.getByText('Fleet reading 54321')).toBeTruthy());

    await user.selectOptions(screen.getByTestId('select-plant'), plant.id);
    const selectedPortfolioRequest = await waitForRequest(initialSelection, '/api/dashboard');
    const initialPlantRequest = await waitForRequest(initialSelection, '/api/plant-dashboard');
    expect(selectedPortfolioRequest.selection).toEqual(initialSelection);
    expect(initialPlantRequest.selection).toEqual(initialSelection);
    await waitFor(() => expect(screen.getByTestId('plant-metric-generation-period').textContent).toContain('98,765'));
    expect(client.getQueryData(portfolioCacheKey(initialSelection))).toEqual(portfolioResponse(54321));
    expect(client.getQueryData(readingsCacheKey(initialSelection))).toEqual(plantResponse(98765));
    expect(screen.getByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' })).toBeTruthy();

    changeDate('from', invalid.startDate);
    changeDate('to', invalid.endDate);
    const invalidSelectionWithPlant = { plantId: plant.id, ...invalid };
    const invalidPortfolioRequest = await waitForRequest(invalidSelectionWithPlant, '/api/dashboard');
    const invalidPlantRequest = await waitForRequest(invalidSelectionWithPlant, '/api/plant-dashboard');

    for (const request of [invalidPortfolioRequest, invalidPlantRequest]) {
      expect(request.selection).toEqual(invalidSelectionWithPlant);
      expect(request.status).toBe(400);
      expect(request.hasStartDate).toBe(true);
      expect(request.hasEndDate).toBe(true);
      if (!invalid.startDate) expect(request.search).toContain('startDate=');
      if (!invalid.endDate) expect(request.search).toContain('endDate=');
    }

    await waitFor(() => {
      expect(client.getQueryState(portfolioCacheKey(invalidSelectionWithPlant))?.status).toBe('error');
      expect(client.getQueryState(readingsCacheKey(invalidSelectionWithPlant))?.status).toBe('error');
    });
    expect(client.getQueryData(portfolioCacheKey(initialSelection))).toEqual(portfolioResponse(54321));
    expect(client.getQueryData(readingsCacheKey(initialSelection))).toEqual(plantResponse(98765));
    expect(screen.getByRole('alert').textContent).toContain('Check your date range');
    expect(screen.queryByText('Fleet reading 54321')).toBeNull();
    expect(screen.queryByTestId('selected-plant-telemetry')).toBeNull();
    expect(screen.queryByRole('button', { name: /as CSV$/ })).toBeNull();

    changeDate('from', corrected.startDate);
    changeDate('to', corrected.endDate);
    await waitForRequest({ plantId: plant.id, ...corrected }, '/api/dashboard');
    await waitForRequest({ plantId: plant.id, ...corrected }, '/api/plant-dashboard');
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByText('Fleet reading 65432')).toBeTruthy();
      expect(screen.getByTestId('plant-metric-generation-period').textContent).toContain('87,654');
      expect(screen.getByRole('button', { name: 'Export Fuel consumption & usable stock as CSV' })).toBeTruthy();
    });
    const correctedSelection = { plantId: plant.id, ...corrected };
    expect(client.getQueryData(portfolioCacheKey(correctedSelection))).toEqual(portfolioResponse(65432));
    expect(client.getQueryData(readingsCacheKey(correctedSelection))).toEqual(plantResponse(87654));
    expect(fetch).toHaveBeenCalledTimes(7);
  });
});
