import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getGetPlantEventsQueryKey, type Country, type EventSeverity, type PlantEvent } from '@workspace/api-client-react';
import EventsPage from '../src/pages/events';
import { csvDownload } from '../src/lib/dashboard';

// Exercise the real generated events hook, cache and transport. Only the
// unrelated plant catalog and the browser download side effect are fixtures.
vi.mock('@workspace/api-client-react', async (importOriginal) => ({
  ...await importOriginal<typeof import('@workspace/api-client-react')>(),
  useGetPlants: () => ({
    data: [
      { id: 'plant-1', name: 'Test plant', country: 'Sri Lanka' },
      { id: 'plant-2', name: 'Second plant', country: 'Sri Lanka' },
    ],
    refetch: vi.fn(),
  }),
}));
vi.mock('../src/lib/dashboard', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/dashboard')>(),
  csvDownload: vi.fn(),
}));

function event(id: string, message: string, lostEnergyMWh: number, status: PlantEvent['status'] = 'active'): PlantEvent {
  return {
    id, plantId: 'plant-1', plantName: 'Test plant', country: 'Sri Lanka',
    occurredAt: '2026-02-02T12:00:00.000Z', severity: 'critical',
    category: 'Trip', message, durationHours: 1, lostEnergyMWh, status,
  };
}

function response(rows: PlantEvent[], status = 200) {
  return new Response(JSON.stringify(rows), { status, headers: { 'Content-Type': 'application/json' } });
}

type EventSelection = {
  startDate: string;
  endDate: string;
  country?: Country;
  plantId?: string;
  severity?: EventSeverity;
};

function deferredEvents(selection: EventSelection) {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return {
    selection,
    promise,
    complete: (rows: PlantEvent[]) => resolve(response(rows)),
  };
}

function selectedEvent(id: string, plantId: string, plantName: string, lostEnergyMWh: number): PlantEvent {
  return {
    ...event(id, `${plantName} trip`, lostEnergyMWh),
    plantId,
    plantName,
  };
}

let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
});

describe('event history query isolation', () => {
  it('keeps rows, totals and CSV exports on the newest dates and plant when older requests finish late', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false } },
    });

    const requests: ReturnType<typeof deferredEvents>[] = [];
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      expect(url.pathname).toBe('/api/events');
      const selection = {
        startDate: url.searchParams.get('startDate')!,
        endDate: url.searchParams.get('endDate')!,
        ...(url.searchParams.has('plantId') ? { plantId: url.searchParams.get('plantId')! } : {}),
      };
      const request = deferredEvents(selection);
      requests.push(request);
      // Let an obsolete transport finish even when React Query has moved on.
      return request.promise;
    });
    vi.stubGlobal('fetch', fetch);
    render(<QueryClientProvider client={client}><EventsPage /></QueryClientProvider>);

    const base = { startDate: '2026-01-21', endDate: '2026-02-03' };
    const firstDate = { ...base, startDate: '2026-01-22' };
    const latestDate = { ...firstDate, endDate: '2026-02-02' };
    const plantOne = { ...latestDate, plantId: 'plant-1' };
    const plantTwo = { ...latestDate, plantId: 'plant-2' };
    const queryKey = (selection: EventSelection) => getGetPlantEventsQueryKey({ ...selection, limit: 500 });
    const expectRequest = async (index: number, selection: EventSelection) => {
      await waitFor(() => expect(requests).toHaveLength(index + 1));
      expect(requests[index].selection).toEqual(selection);
      return requests[index];
    };
    const complete = async (request: ReturnType<typeof deferredEvents>, rows: PlantEvent[]) => {
      await act(async () => {
        request.complete(rows);
        await request.promise;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };
    const summary = (label: string) => within(screen.getByText(label, { selector: 'p' }).parentElement!);
    const expectVisible = async (rows: PlantEvent[], absentIds: string[] = []) => {
      await waitFor(() => {
        for (const row of rows) expect(screen.getByTestId(`row-event-${row.id}`)).toBeTruthy();
        for (const absentId of absentIds) expect(screen.queryByTestId(`row-event-${absentId}`)).toBeNull();
        expect(summary('Events recorded').getByText(String(rows.length))).toBeTruthy();
        expect(summary('Critical events').getByText(String(rows.filter((row) => row.severity === 'critical').length))).toBeTruthy();
        expect(summary('Currently active').getByText(String(rows.filter((row) => row.status === 'active').length))).toBeTruthy();
        expect(summary('Lost energy').getByText(`${rows.reduce((total, row) => total + row.lostEnergyMWh, 0)} MWh`)).toBeTruthy();
      });
    };
    const exportRows = async (expectedRows: PlantEvent[]) => {
      vi.mocked(csvDownload).mockClear();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Export event history as CSV' }));
      expect(csvDownload).toHaveBeenCalledExactlyOnceWith('ltl-event-history.csv', expectedRows);
    };

    const initialRows = [selectedEvent('initial', 'plant-1', 'Test plant', 10)];
    await complete(await expectRequest(0, base), initialRows);
    await expectVisible(initialRows);

    // Two date requests overlap. Resolve the latest date first, then allow the
    // superseded date response to arrive afterward.
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: firstDate.startDate } });
    const oldDateRequest = await expectRequest(1, firstDate);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: latestDate.endDate } });
    const latestDateRequest = await expectRequest(2, latestDate);
    const latestDateRows = [selectedEvent('latest-date', 'plant-1', 'Test plant', 33)];
    await complete(latestDateRequest, latestDateRows);
    await expectVisible(latestDateRows, ['initial']);
    await exportRows(latestDateRows);

    const olderDateRows = [
      selectedEvent('old-date-a', 'plant-1', 'Test plant', 900),
      selectedEvent('old-date-b', 'plant-1', 'Test plant', 800),
    ];
    await complete(oldDateRequest, olderDateRows);
    await expectVisible(latestDateRows, ['old-date-a', 'old-date-b', 'initial']);
    await exportRows(latestDateRows);
    expect((screen.getByTestId('input-date-from') as HTMLInputElement).value).toBe(latestDate.startDate);
    expect((screen.getByTestId('input-date-to') as HTMLInputElement).value).toBe(latestDate.endDate);

    // Repeat the ordering check for plant changes with the same date range.
    await userEvent.setup().selectOptions(screen.getByTestId('select-event-plant'), 'plant-1');
    const oldPlantRequest = await expectRequest(3, plantOne);
    await userEvent.setup().selectOptions(screen.getByTestId('select-event-plant'), 'plant-2');
    const latestPlantRequest = await expectRequest(4, plantTwo);
    const latestPlantRows = [selectedEvent('latest-plant', 'plant-2', 'Second plant', 44)];
    await complete(latestPlantRequest, latestPlantRows);
    await expectVisible(latestPlantRows, ['latest-date', 'initial']);
    await exportRows(latestPlantRows);

    const olderPlantRows = [
      selectedEvent('old-plant-a', 'plant-1', 'Test plant', 700),
      selectedEvent('old-plant-b', 'plant-1', 'Test plant', 600),
    ];
    await complete(oldPlantRequest, olderPlantRows);
    await expectVisible(latestPlantRows, ['old-plant-a', 'old-plant-b', 'latest-date', 'initial']);
    await exportRows(latestPlantRows);
    expect((screen.getByTestId('select-event-plant') as HTMLSelectElement).value).toBe('plant-2');

    // The generated query key keeps dates and plant filters in separate cache
    // records rather than reusing one selection's result for another.
    for (const selection of [base, firstDate, latestDate, plantOne, plantTwo]) {
      expect(client.getQueryCache().find({ queryKey: queryKey(selection), exact: true })).toBeTruthy();
    }
    expect(queryKey(firstDate)).not.toEqual(queryKey(latestDate));
    expect(queryKey(plantOne)).not.toEqual(queryKey(plantTwo));
    expect(client.getQueryData(queryKey(latestDate))).toEqual(latestDateRows);
    expect(client.getQueryData(queryKey(plantTwo))).toEqual(latestPlantRows);
  });
});

describe('event history refresh availability', () => {
  it('hides retained-cache totals, rows and exports on failure and restores newly fetched search results on retry', async () => {
    const user = userEvent.setup();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false } },
    });
    const oldRows = [event('old-1', 'Turbine old trip', 70), event('old-2', 'Other old trip', 30, 'resolved')];
    let nextResponse = () => Promise.resolve(response(oldRows));
    const fetch = vi.fn((input: RequestInfo | URL) => {
      expect(String(input)).toContain('/api/events');
      return nextResponse();
    });
    vi.stubGlobal('fetch', fetch);
    render(<QueryClientProvider client={client}><EventsPage /></QueryClientProvider>);

    await screen.findByTestId('row-event-old-1');
    fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-02-03' } });
    await user.selectOptions(screen.getByTestId('select-event-country'), 'Sri Lanka');
    await user.selectOptions(screen.getByTestId('select-event-plant'), 'plant-1');
    await user.selectOptions(screen.getByTestId('select-event-severity'), 'critical');
    await user.type(screen.getByTestId('input-event-search'), 'Turbine');
    await waitFor(() => expect((screen.getByTestId('button-refresh') as HTMLButtonElement).disabled).toBe(false));
    const exportButton = screen.getByRole('button', { name: 'Export event history as CSV' }) as HTMLButtonElement;
    const expectSummary = (label: string, value: string) => {
      expect(within(screen.getByText(label, { selector: 'p' }).parentElement!).getByText(value)).toBeTruthy();
    };
    const expectSelections = () => {
      for (const [id, value] of [
        ['input-date-from', '2026-02-01'], ['input-date-to', '2026-02-03'],
        ['select-event-country', 'Sri Lanka'], ['select-event-plant', 'plant-1'],
        ['select-event-severity', 'critical'], ['input-event-search', 'Turbine'],
      ]) expect((screen.getByTestId(id) as HTMLInputElement | HTMLSelectElement).value).toBe(value);
    };
    const params = { startDate: '2026-02-01', endDate: '2026-02-03', limit: 500, country: 'Sri Lanka' as const, plantId: 'plant-1', severity: 'critical' as const };
    const queryKey = getGetPlantEventsQueryKey(params);
    expectSummary('Events recorded', '2');
    expectSummary('Critical events', '2');
    expectSummary('Currently active', '1');
    expectSummary('Lost energy', '100 MWh');
    expect(screen.queryByTestId('row-event-old-2')).toBeNull();
    await user.click(exportButton);
    expect(csvDownload).toHaveBeenLastCalledWith('ltl-event-history.csv', [oldRows[0]]);
    vi.mocked(csvDownload).mockClear();

    nextResponse = () => Promise.resolve(response([], 503));
    await user.click(screen.getByTestId('button-refresh'));
    await screen.findByRole('alert');
    // Crucially, React Query still holds the last successful response.
    expect(client.getQueryData(queryKey)).toEqual(oldRows);
    expect(client.getQueryState(queryKey)?.status).toBe('error');
    for (const label of ['Events recorded', 'Critical events', 'Currently active', 'Lost energy']) expectSummary(label, '—');
    expect(screen.queryAllByTestId(/^row-event-/)).toHaveLength(0);
    expect(screen.queryByText('1 records shown')).toBeNull();
    expect(screen.queryByText('0 records shown')).toBeNull();
    expect(screen.queryByText('Nothing found.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Operational events (—)' })).toBeTruthy();
    expect(exportButton.disabled).toBe(true);
    await user.click(exportButton);
    expect(csvDownload).not.toHaveBeenCalled();
    expectSelections();
    const failedRequest = fetch.mock.calls.at(-1)![0];

    // Hold the retry open: retained data must not reappear during recovery.
    let resolveRetry!: (value: Response) => void;
    nextResponse = () => new Promise((resolve) => { resolveRetry = resolve; });
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(resolveRetry).toBeTypeOf('function'));
    expect(screen.queryAllByTestId(/^row-event-/)).toHaveLength(0);
    expectSummary('Events recorded', '—');
    expect(exportButton.disabled).toBe(true);
    expect(fetch.mock.calls.at(-1)![0]).toEqual(failedRequest);
    expectSelections();

    const recoveredRows = [
      event('new-1', 'Turbine new trip', 10),
      event('new-2', 'Other new trip', 20, 'resolved'),
      event('new-3', 'Turbine second trip', 30),
    ];
    await act(async () => { resolveRetry(response(recoveredRows)); });
    await screen.findByTestId('row-event-new-1');
    expect(screen.getByTestId('row-event-new-3')).toBeTruthy();
    expect(screen.queryByTestId('row-event-new-2')).toBeNull();
    expect(screen.queryByTestId('row-event-old-1')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expectSummary('Events recorded', '3');
    expectSummary('Critical events', '3');
    expectSummary('Currently active', '2');
    expectSummary('Lost energy', '60 MWh');
    expect(screen.getByText('2 records shown')).toBeTruthy();
    expect(exportButton.disabled).toBe(false);
    expectSelections();
    await user.click(exportButton);
    expect(csvDownload).toHaveBeenCalledExactlyOnceWith('ltl-event-history.csv', [recoveredRows[0], recoveredRows[2]]);
    expect(client.getQueryData(queryKey)).toEqual(recoveredRows);
  });
});

describe('successful event history refresh', () => {
  it('keeps country, plant and severity selections while replacing rows and totals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 1, 3, 12));
    const user = userEvent.setup();
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false } },
    });

    const requests: ReturnType<typeof deferredEvents>[] = [];
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
      expect(url.pathname).toBe('/api/events');
      expect(url.searchParams.get('limit')).toBe('500');
      const selection: EventSelection = {
        startDate: url.searchParams.get('startDate')!,
        endDate: url.searchParams.get('endDate')!,
        ...(url.searchParams.has('country') ? { country: url.searchParams.get('country')! as Country } : {}),
        ...(url.searchParams.has('plantId') ? { plantId: url.searchParams.get('plantId')! } : {}),
        ...(url.searchParams.has('severity') ? { severity: url.searchParams.get('severity')! as EventSeverity } : {}),
      };
      const request = deferredEvents(selection);
      requests.push(request);
      return request.promise;
    });
    vi.stubGlobal('fetch', fetch);
    render(<QueryClientProvider client={client}><EventsPage /></QueryClientProvider>);

    const base = { startDate: '2026-01-21', endDate: '2026-02-03' };
    const countrySelection: EventSelection = { ...base, country: 'Sri Lanka' };
    const plantSelection: EventSelection = { ...countrySelection, plantId: 'plant-1' };
    const filters: EventSelection = { ...plantSelection, severity: 'critical' };
    const expectRequest = async (index: number, selection: EventSelection) => {
      await waitFor(() => expect(requests).toHaveLength(index + 1));
      expect(requests[index].selection).toEqual(selection);
      return requests[index];
    };
    const complete = async (request: ReturnType<typeof deferredEvents>, rows: PlantEvent[]) => {
      await act(async () => {
        request.complete(rows);
        await request.promise;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };
    const expectSelection = () => {
      expect((screen.getByTestId('select-event-country') as HTMLSelectElement).value).toBe('Sri Lanka');
      expect((screen.getByTestId('select-event-plant') as HTMLSelectElement).value).toBe('plant-1');
      expect((screen.getByTestId('select-event-severity') as HTMLSelectElement).value).toBe('critical');
    };
    const expectSummary = (label: string, value: string) => {
      expect(within(screen.getByText(label, { selector: 'p' }).parentElement!).getByText(value)).toBeTruthy();
    };

    const initialRows = [
      event('before-active', 'Before refresh active', 40, 'active'),
      event('before-resolved', 'Before refresh resolved', 60, 'resolved'),
    ];
    await complete(await expectRequest(0, base), initialRows);

    await user.selectOptions(screen.getByTestId('select-event-country'), 'Sri Lanka');
    await complete(await expectRequest(1, countrySelection), initialRows);
    await user.selectOptions(screen.getByTestId('select-event-plant'), 'plant-1');
    await complete(await expectRequest(2, plantSelection), initialRows);
    await user.selectOptions(screen.getByTestId('select-event-severity'), 'critical');
    await complete(await expectRequest(3, filters), initialRows);
    expectSelection();

    const refreshButton = screen.getByTestId('button-refresh');
    await user.click(refreshButton);
    const refreshRequest = await expectRequest(4, filters);
    expectSelection();
    expect(screen.getByTestId('row-event-before-active')).toBeTruthy();
    expectSummary('Events recorded', '2');
    expectSummary('Critical events', '2');
    expectSummary('Currently active', '1');
    expectSummary('Lost energy', '100 MWh');

    const refreshedRows = [
      event('after-resolved', 'After refresh resolved', 11, 'resolved'),
      event('after-active-one', 'After refresh active one', 22, 'active'),
      event('after-active-two', 'After refresh active two', 33, 'active'),
    ];
    await complete(refreshRequest, refreshedRows);

    for (const row of refreshedRows) expect(screen.getByTestId(`row-event-${row.id}`)).toBeTruthy();
    expect(screen.queryByTestId('row-event-before-active')).toBeNull();
    expect(screen.queryByTestId('row-event-before-resolved')).toBeNull();
    expectSummary('Events recorded', '3');
    expectSummary('Critical events', '3');
    expectSummary('Currently active', '2');
    expectSummary('Lost energy', '66 MWh');
    expect(screen.getByRole('heading', { name: /Operational events/ }).textContent).toContain('(3)');
    expect(screen.getByText('3 records shown')).toBeTruthy();
    expectSelection();

    const resolvedRow = screen.getByTestId('row-event-after-resolved');
    const activeRow = screen.getByTestId('row-event-after-active-one');
    expect(within(resolvedRow).getByText('resolved')).toBeTruthy();
    expect(within(activeRow).getByText('active')).toBeTruthy();
  });
});
