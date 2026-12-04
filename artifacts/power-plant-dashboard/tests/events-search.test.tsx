import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GetPlantEventsParams, PlantEvent } from '@workspace/api-client-react';
import EventsPage from '../src/pages/events';

const api = vi.hoisted(() => ({ plants: vi.fn(), events: vi.fn() }));
vi.mock('@workspace/api-client-react', () => ({
  useGetPlants: api.plants,
  useGetPlantEvents: api.events,
}));

const plants = [
  { id: 'sl-a', name: 'Aster Falls', country: 'Sri Lanka' },
  { id: 'sl-b', name: 'Mango Ridge', country: 'Sri Lanka' },
] as const;

const rows: PlantEvent[] = [
  {
    id: 'plant-name-match', plantId: 'sl-b', plantName: 'Mango Ridge', country: 'Sri Lanka',
    severity: 'critical', occurredAt: '2026-02-02T11:00:00.000Z', category: 'Turbine inspection',
    message: 'Scheduled work completed', durationHours: 1, lostEnergyMWh: 5, status: 'resolved',
  },
  {
    id: 'other-aster-event', plantId: 'sl-a', plantName: 'Aster Falls', country: 'Sri Lanka',
    severity: 'critical', occurredAt: '2026-02-02T12:00:00.000Z', category: 'Generator trip',
    message: 'Unit stopped after a voltage fluctuation', durationHours: 1, lostEnergyMWh: 10, status: 'resolved',
  },
  {
    id: 'category-match', plantId: 'sl-a', plantName: 'Aster Falls', country: 'Sri Lanka',
    severity: 'critical', occurredAt: '2026-02-02T13:00:00.000Z', category: 'Scheduled inspection',
    message: 'Routine maintenance completed', durationHours: 2, lostEnergyMWh: 20, status: 'resolved',
  },
  {
    id: 'message-match', plantId: 'sl-a', plantName: 'Aster Falls', country: 'Sri Lanka',
    severity: 'critical', occurredAt: '2026-02-02T14:00:00.000Z', category: 'Grid reconnection',
    message: 'Breaker returned online', durationHours: 3, lostEnergyMWh: 30, status: 'resolved',
  },
  {
    id: 'status-match', plantId: 'sl-a', plantName: 'Aster Falls', country: 'Sri Lanka',
    severity: 'critical', occurredAt: '2026-02-02T15:00:00.000Z', category: 'Cooling alert',
    message: 'Temperature remains above threshold', durationHours: 4, lostEnergyMWh: 40, status: 'active',
  },
];

const queryState = {
  isLoading: false, isFetching: false, isError: false, dataUpdatedAt: 1, refetch: vi.fn(),
};
const periodParams = { startDate: '2026-01-21', endDate: '2026-02-03', limit: 500 };

beforeEach(() => {
  api.plants.mockReturnValue({ ...queryState, data: plants });
  api.events.mockImplementation((params: GetPlantEventsParams) => ({
    ...queryState,
    data: rows.filter((row) =>
      (!params.country || row.country === params.country)
      && (!params.plantId || row.plantId === params.plantId)
      && (!params.severity || row.severity === params.severity)),
  }));
});
afterEach(cleanup);

function expectedQueryParams(plantId?: string): GetPlantEventsParams {
  return {
    ...periodParams,
    country: 'Sri Lanka',
    severity: 'critical',
    ...(plantId ? { plantId } : {}),
  };
}

function expectVisibleRows(ids: string[]) {
  expect(screen.queryAllByTestId(/^row-event-/).map((row) => row.dataset.testid))
    .toEqual(ids.map((id) => `row-event-${id}`));
  expect(screen.getByText(`${ids.length} records shown`)).toBeTruthy();
  expect(screen.getByRole('heading', { name: `Operational events (${ids.length})` })).toBeTruthy();
}

describe('event search fields', () => {
  it('matches each field case-insensitively without changing selected server query parameters', async () => {
    const user = userEvent.setup();
    render(<EventsPage />);
    fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: periodParams.endDate } });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Country' }), 'Sri Lanka');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Severity' }), 'critical');

    const expectQueryParamsUnchanged = (selectedParams: GetPlantEventsParams) => {
      expect(api.events).toHaveBeenCalled();
      for (const [params] of api.events.mock.calls) {
        expect(params).toEqual(selectedParams);
      }
    };
    const search = screen.getByTestId('input-event-search');
    const searchFor = async (
      term: string,
      expectedIds: string[],
      selectedParams: GetPlantEventsParams,
    ) => {
      await user.clear(search);
      await user.type(search, term);
      expectVisibleRows(expectedIds);
      expectQueryParamsUnchanged(selectedParams);
    };

    const countryAndSeverityParams = expectedQueryParams();
    expectVisibleRows(rows.map((row) => row.id));
    expect(api.events).toHaveBeenLastCalledWith(countryAndSeverityParams);
    api.events.mockClear();

    await searchFor('mAnGo RiDgE', ['plant-name-match'], countryAndSeverityParams);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Plant' }), 'sl-a');
    const selectedParams = expectedQueryParams('sl-a');
    expect(api.events).toHaveBeenLastCalledWith(selectedParams);
    api.events.mockClear();
    await searchFor('aStEr', ['other-aster-event', 'category-match', 'message-match', 'status-match'], selectedParams);
    await searchFor('sChEdUlEd InSpEcTiOn', ['category-match'], selectedParams);
    await searchFor('bReAkEr ReTuRnEd', ['message-match'], selectedParams);
    await searchFor('aCtIvE', ['status-match'], selectedParams);
    await searchFor('no-such-event', [], selectedParams);

    expect(screen.getByText('Nothing found.')).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Country' }) as HTMLSelectElement).value).toBe('Sri Lanka');
    expect((screen.getByRole('combobox', { name: 'Plant' }) as HTMLSelectElement).value).toBe('sl-a');
    expect((screen.getByRole('combobox', { name: 'Severity' }) as HTMLSelectElement).value).toBe('critical');
    expectQueryParamsUnchanged(selectedParams);
  });
});
