import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GetPlantEventsParams, PlantEvent } from '@workspace/api-client-react';
import EventsPage from '../src/pages/events';
import { csvDownload } from '../src/lib/dashboard';

const api = vi.hoisted(() => ({ plants: vi.fn(), events: vi.fn() }));
vi.mock('@workspace/api-client-react', () => ({
  useGetPlants: api.plants,
  useGetPlantEvents: api.events,
}));
vi.mock('../src/lib/dashboard', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/dashboard')>(),
  csvDownload: vi.fn(),
}));

const plants = [
  { id: 'sl-a', name: 'Sri Lanka Alpha', country: 'Sri Lanka' },
  { id: 'sl-b', name: 'Sri Lanka Beta', country: 'Sri Lanka' },
  { id: 'np-a', name: 'Nepal Alpha', country: 'Nepal' },
  { id: 'bd-a', name: 'Bangladesh Alpha', country: 'Bangladesh' },
] as const;
const severities = ['critical', 'warning', 'info'] as const;
// Every severity exists at multiple sites, and Sri Lanka has two plants:
// omitting any one filter must visibly introduce extra rows.
const rows: PlantEvent[] = plants.flatMap((plant) => severities
  .filter((severity) => plant.id !== 'bd-a' || severity !== 'info')
  .map((severity) => ({
    id: `${plant.id}-${severity}`, plantId: plant.id, plantName: plant.name,
    country: plant.country, severity, occurredAt: '2026-02-02T12:00:00.000Z',
    category: 'Test event', message: `${plant.name} ${severity} fixture`,
    durationHours: 1, lostEnergyMWh: 10, status: 'resolved' as const,
  })));
const queryState = {
  isLoading: false, isFetching: false, isError: false, dataUpdatedAt: 1, refetch: vi.fn(),
};
const periodParams = { startDate: '2026-01-21', endDate: '2026-02-03', limit: 500 };

beforeEach(() => {
  api.plants.mockReturnValue({ ...queryState, data: plants });
  // This is a mocked successful query response, not a network/cache test.
  // Expected identities below are explicit and independent of this filtering.
  api.events.mockImplementation((params: GetPlantEventsParams) => ({
    ...queryState,
    data: rows.filter((row) =>
      (!params.country || row.country === params.country)
      && (!params.plantId || row.plantId === params.plantId)
      && (!params.severity || row.severity === params.severity)),
  }));
});
afterEach(cleanup);

function renderEvents() {
  render(<EventsPage />);
  // Fix the requested period without changing the production clock or history.
  fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: periodParams.endDate } });
}

function expectSelection(filters: Partial<GetPlantEventsParams>, ids: string[]) {
  // Exact equality also proves cleared optional fields are omitted, not sent
  // as empty strings or retained from the previous selection.
  expect(api.events).toHaveBeenLastCalledWith({ ...periodParams, ...filters });
  expect(screen.queryAllByTestId(/^row-event-/).map((row) => row.dataset.testid))
    .toEqual(ids.map((id) => `row-event-${id}`));
  expect(screen.getByRole('heading', { name: `Operational events (${ids.length})` })).toBeTruthy();
  expect(screen.getByText(`${ids.length} records shown`)).toBeTruthy();
  const summary = screen.getByText('Events recorded', { selector: 'p' }).parentElement!;
  expect(within(summary).getByText(String(ids.length))).toBeTruthy();
}

describe('event severity and location filters', () => {
  it.each(severities)('combines %s with country and plant and clears it back to all', async (severity) => {
    const user = userEvent.setup();
    renderEvents();
    expectSelection({}, [
      'sl-a-critical', 'sl-a-warning', 'sl-a-info',
      'sl-b-critical', 'sl-b-warning', 'sl-b-info',
      'np-a-critical', 'np-a-warning', 'np-a-info',
      'bd-a-critical', 'bd-a-warning',
    ]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), severity);
    expectSelection({ severity }, [
      `sl-a-${severity}`, `sl-b-${severity}`, `np-a-${severity}`,
      ...(severity === 'info' ? [] : [`bd-a-${severity}`]),
    ]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), 'Sri Lanka');
    expectSelection({ country: 'Sri Lanka', severity }, [`sl-a-${severity}`, `sl-b-${severity}`]);
    const plantSelect = screen.getByRole('combobox', { name: 'Plant' });
    expect(within(plantSelect).getAllByRole('option').map((option) => (option as HTMLOptionElement).value))
      .toEqual(['', 'sl-a', 'sl-b']);

    await user.selectOptions(plantSelect, 'sl-a');
    expectSelection({ country: 'Sri Lanka', plantId: 'sl-a', severity }, [`sl-a-${severity}`]);
    await user.selectOptions(plantSelect, 'sl-b');
    expectSelection({ country: 'Sri Lanka', plantId: 'sl-b', severity }, [`sl-b-${severity}`]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), 'Nepal');
    expect((plantSelect as HTMLSelectElement).value).toBe('');
    expect(within(plantSelect).getAllByRole('option').map((option) => (option as HTMLOptionElement).value))
      .toEqual(['', 'np-a']);
    expectSelection({ country: 'Nepal', severity }, [`np-a-${severity}`]);
    await user.selectOptions(plantSelect, 'np-a');
    expectSelection({ country: 'Nepal', plantId: 'np-a', severity }, [`np-a-${severity}`]);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), '');
    expect((screen.getByRole('combobox', { name: 'Severity' }) as HTMLSelectElement).value).toBe('');
    expectSelection({ country: 'Nepal', plantId: 'np-a' }, ['np-a-critical', 'np-a-warning', 'np-a-info']);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), '');
    expect((plantSelect as HTMLSelectElement).value).toBe('');
    expectSelection({}, [
      'sl-a-critical', 'sl-a-warning', 'sl-a-info',
      'sl-b-critical', 'sl-b-warning', 'sl-b-info',
      'np-a-critical', 'np-a-warning', 'np-a-info',
      'bd-a-critical', 'bd-a-warning',
    ]);
  });

  it('shows a successful empty response for a valid combined selection and recovers when severity changes', async () => {
    const user = userEvent.setup();
    renderEvents();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), 'Bangladesh');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Plant' }), 'bd-a');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), 'warning');
    expectSelection({ country: 'Bangladesh', plantId: 'bd-a', severity: 'warning' }, ['bd-a-warning']);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), 'info');
    expectSelection({ country: 'Bangladesh', plantId: 'bd-a', severity: 'info' }, []);
    expect(screen.getByText('Nothing found.')).toBeTruthy();
    expect(screen.getByText('Try another search or clear one of the filters.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Record count unavailable')).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Country' }) as HTMLSelectElement).value).toBe('Bangladesh');
    expect((screen.getByRole('combobox', { name: 'Plant' }) as HTMLSelectElement).value).toBe('bd-a');
    expect((screen.getByRole('combobox', { name: 'Severity' }) as HTMLSelectElement).value).toBe('info');

    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), '');
    expectSelection({ country: 'Bangladesh', plantId: 'bd-a' }, ['bd-a-critical', 'bd-a-warning']);
    expect(screen.queryByText('Nothing found.')).toBeNull();
  });
});

describe('event search and cleared-filter exports', () => {
  it('matches searches case-insensitively and keeps visible rows, empty states, and exports in sync', async () => {
    const user = userEvent.setup();
    const searchRows: PlantEvent[] = [
      {
        id: 'aster-active', plantId: 'sl-a', plantName: 'Aster Falls', country: 'Sri Lanka',
        severity: 'critical', occurredAt: '2026-02-02T12:00:00.000Z', category: 'Relay trip',
        message: 'Inverter reset initiated', durationHours: 1, lostEnergyMWh: 10, status: 'active',
      },
      {
        id: 'mango-resolved', plantId: 'sl-b', plantName: 'Mango Ridge', country: 'Sri Lanka',
        severity: 'warning', occurredAt: '2026-02-02T13:00:00.000Z', category: 'Scheduled inspection',
        message: 'Cooling system checked', durationHours: 2, lostEnergyMWh: 20, status: 'resolved',
      },
      {
        id: 'cloud-resolved', plantId: 'np-a', plantName: 'Cloud Peak', country: 'Nepal',
        severity: 'info', occurredAt: '2026-02-02T14:00:00.000Z', category: 'Grid reconnection',
        message: 'Breaker returned online', durationHours: 3, lostEnergyMWh: 30, status: 'resolved',
      },
    ];
    api.events.mockImplementation((params: GetPlantEventsParams) => ({
      ...queryState,
      data: searchRows.filter((row) =>
        (!params.country || row.country === params.country)
        && (!params.plantId || row.plantId === params.plantId)
        && (!params.severity || row.severity === params.severity)),
    }));
    renderEvents();

    const search = screen.getByTestId('input-event-search');
    const exportButton = screen.getByRole('button', { name: 'Export event history as CSV' });
    const expectVisible = (ids: string[]) => {
      expect(screen.queryAllByTestId(/^row-event-/).map((row) => row.dataset.testid))
        .toEqual(ids.map((id) => `row-event-${id}`));
      expect(screen.getByText(`${ids.length} records shown`)).toBeTruthy();
    };
    const searchAndExport = async (term: string, expected: PlantEvent) => {
      fireEvent.change(search, { target: { value: term } });
      expectVisible([expected.id]);
      expect(screen.queryByText('Nothing found.')).toBeNull();
      vi.mocked(csvDownload).mockClear();
      await user.click(exportButton);
      expect(csvDownload).toHaveBeenCalledExactlyOnceWith('ltl-event-history.csv', [expected]);
    };

    await searchAndExport('aStEr fAlLs', searchRows[0]);
    await searchAndExport('SCHEDULED INSPECTION', searchRows[1]);
    await searchAndExport('BREAKER RETURNED', searchRows[2]);
    await searchAndExport('ACTIVE', searchRows[0]);

    fireEvent.change(search, { target: { value: 'no-matching-event' } });
    expectVisible([]);
    expect(screen.getByText('Nothing found.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    vi.mocked(csvDownload).mockClear();
    await user.click(exportButton);
    expect(csvDownload).toHaveBeenCalledExactlyOnceWith('ltl-event-history.csv', []);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), 'Sri Lanka');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Plant' }), 'sl-a');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), 'critical');
    expect((screen.getByRole('combobox', { name: 'Country' }) as HTMLSelectElement).value).toBe('Sri Lanka');
    expect((screen.getByRole('combobox', { name: 'Plant' }) as HTMLSelectElement).value).toBe('sl-a');
    expect((screen.getByRole('combobox', { name: 'Severity' }) as HTMLSelectElement).value).toBe('critical');
    expect((search as HTMLInputElement).value).toBe('no-matching-event');
    expect(screen.getByText('Nothing found.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect((screen.getByRole('combobox', { name: 'Country' }) as HTMLSelectElement).value).toBe('');
    expect((screen.getByRole('combobox', { name: 'Plant' }) as HTMLSelectElement).value).toBe('');
    expect((screen.getByRole('combobox', { name: 'Severity' }) as HTMLSelectElement).value).toBe('');
    expect((search as HTMLInputElement).value).toBe('');
    expect(api.events).toHaveBeenLastCalledWith(periodParams);
    expectVisible(searchRows.map((row) => row.id));
    expect(screen.queryByText('Nothing found.')).toBeNull();

    vi.mocked(csvDownload).mockClear();
    await user.click(exportButton);
    expect(csvDownload).toHaveBeenCalledExactlyOnceWith('ltl-event-history.csv', searchRows);
  });
});
