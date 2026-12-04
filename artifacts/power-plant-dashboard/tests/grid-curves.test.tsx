import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { GridCurveDataset, GridCurvesDashboard } from '@workspace/api-client-react';
import GridCurvesPage from '../src/pages/grid-curves';

const api = vi.hoisted(() => ({ hook: vi.fn() }));
vi.mock('@workspace/api-client-react', () => ({
  useGetGridCurves: api.hook,
  getGetGridCurvesQueryKey: (params: { startDate: string; endDate: string; interval: string }) => ['/api/grid-curves', params],
}));
vi.mock('@/components/dashboard-shell', () => ({
  useDashboardTheme: () => ({ isDark: false }),
  SectionEyebrow: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  CsvButton: ({ label, onClick }: { label: string; onClick: () => void }) => <button aria-label={label} onClick={onClick}>Export</button>,
}));
vi.mock('recharts', () => {
  const container = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  const areaChart = ({ children, data }: { children: ReactNode; data: unknown }) => <div data-testid="mock-area-chart" data-chart-data={JSON.stringify(data)}>{children}</div>;
  const area = ({ name, fill }: { name: string; fill: string }) => <span data-testid={`mock-area-${name}`} data-color={fill} />;
  const pieChart = ({ children, data }: { children: ReactNode; data: unknown }) => <div data-testid="mock-pie-chart" data-pie-data={JSON.stringify(data)}>{children}</div>;
  const pie = ({ children }: { children: ReactNode }) => <div>{children}</div>;
  const nothing = () => null;
  return {
    ResponsiveContainer: container, AreaChart: areaChart, PieChart: pieChart,
    Pie: pie, Area: area, Cell: nothing, CartesianGrid: nothing, Legend: nothing,
    Tooltip: nothing, XAxis: nothing, YAxis: nothing,
  };
});

const profileSource = 'https://gendata.pucsl.gov.lk/generation-profile';
const costSource = 'https://gendata.pucsl.gov.lk/generation-costs';
const series = [
  { key: 'plant_1', label: 'Coal Plant 1', source: 'Coal', category: 'Fossil Fuels', color: '#884b23', sortOrder: 1 },
  { key: 'plant_2', label: 'Hydro Plant 1', source: 'Major Hydro', category: 'Renewable', color: '#4f80c4', sortOrder: 2 },
];
function dataset(sourceUrl: string, unit: string, cost = false): GridCurveDataset {
  return {
    sourceUrl,
    status: 'available',
    message: null,
    checkedAt: '2026-10-21T10:00:00Z',
    latestReadingAt: '2026-10-20T18:15:00Z',
    unit,
    series,
    points: [
      { timestamp: '2026-10-20T18:00:00Z', values: cost ? { plant_1: 1.25, plant_2: 0.6 } : { plant_1: 50, plant_2: 20 } },
      { timestamp: '2026-10-20T18:15:00Z', values: cost ? { plant_1: 1.3, plant_2: 0.7 } : { plant_1: 52, plant_2: 25 } },
    ],
  };
}

let data: GridCurvesDashboard;
let pending: boolean;
let failed: boolean;
const refetch = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-21T10:00:00Z'));
  data = {
    startDate: '2026-10-20',
    endDate: '2026-10-20',
    interval: '15min',
    timezone: 'Asia/Colombo',
    profile: dataset(profileSource, 'MW'),
    costs: dataset(costSource, 'LKR Mn', true),
  };
  pending = false;
  failed = false;
  api.hook.mockImplementation(() => ({ data, isPending: pending, isError: failed, isFetching: pending, refetch }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

test('shows PUCSL generation, mix, and costs with selected period and source timestamps', () => {
  render(<GridCurvesPage />);
  expect((screen.getByTestId('input-grid-start-date') as HTMLInputElement).value).toBe('2026-10-20');
  expect((screen.getByTestId('input-grid-end-date') as HTMLInputElement).value).toBe('2026-10-20');
  expect(screen.getByTestId('selected-period').textContent).toBe('2026-10-20');
  expect(api.hook.mock.calls.at(-1)?.[0]).toEqual({ startDate: '2026-10-20', endDate: '2026-10-20', interval: '15min' });
  expect(screen.getAllByTestId('link-source-profile')[0].getAttribute('href')).toBe(profileSource);
  expect(screen.getByTestId('link-source-costs').getAttribute('href')).toBe(costSource);
  expect(screen.getAllByText('Source checked').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Last reading').length).toBeGreaterThan(0);
  expect(screen.getAllByTestId('status-profile')[0].textContent).toBe('available');
  expect(screen.getByTestId('status-costs').textContent).toBe('available');
  expect(screen.getByTestId('mock-pie-chart')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /Export/ })).toHaveLength(2);
  expect(screen.queryByText('CEB / NSO')).toBeNull();
  expect(screen.queryByText('Total generation, PUCSL and CEB/NSO')).toBeNull();
});

test('selects PUCSL interval values and turns off requests outside supported bounds', () => {
  render(<GridCurvesPage />);
  fireEvent.change(screen.getByTestId('select-grid-interval'), { target: { value: 'day' } });
  expect(api.hook.mock.calls.at(-1)?.[0]).toEqual({ startDate: '2026-10-20', endDate: '2026-10-20', interval: 'day' });

  fireEvent.change(screen.getByTestId('select-grid-interval'), { target: { value: 'month' } });
  expect(api.hook.mock.calls.at(-1)?.[0].interval).toBe('month');

  fireEvent.change(screen.getByTestId('input-grid-start-date'), { target: { value: '2026-10-18' } });
  expect(api.hook.mock.calls.at(-1)?.[1].query.enabled).toBe(true);

  fireEvent.change(screen.getByTestId('select-grid-interval'), { target: { value: '15min' } });
  expect(screen.getByTestId('grid-range-error').textContent).toContain('15-minute data supports periods up to 2 days.');
  expect(api.hook.mock.calls.at(-1)?.[1].query.enabled).toBe(false);
});

test('grouping and source checkboxes filter both profile and cost curves', () => {
  render(<GridCurvesPage />);
  fireEvent.click(screen.getByTestId('grid-group-plants'));
  expect(screen.getByRole('button', { name: 'Power Plants' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Show Coal Plant 1')).toBeTruthy();
  expect(screen.getByLabelText('Show Hydro Plant 1')).toBeTruthy();

  fireEvent.click(screen.getByLabelText('Show Coal Plant 1'));
  expect((screen.getByTestId('grid-source-plant_1') as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByTestId('mock-area-Coal Plant 1')).toBeNull();
  expect(screen.getAllByTestId('mock-area-Hydro Plant 1').length).toBeGreaterThan(0);

  fireEvent.click(screen.getByTestId('button-grid-show-all'));
  expect((screen.getByLabelText('Show Coal Plant 1') as HTMLInputElement).checked).toBe(true);
});

test('date changes do not display or export data returned for the previous period', () => {
  render(<GridCurvesPage />);
  fireEvent.change(screen.getByTestId('input-grid-start-date'), { target: { value: '2026-10-19' } });
  expect(api.hook.mock.calls.at(-1)?.[0].startDate).toBe('2026-10-19');
  expect(screen.queryByTestId('mock-area-chart')).toBeNull();
  expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
});

test('loading and request errors hide stale charts and allow retry', () => {
  pending = true;
  const view = render(<GridCurvesPage />);
  expect(screen.getByTestId('grid-loading')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
  pending = false;
  failed = true;
  view.rerender(<GridCurvesPage />);
  expect(screen.getByRole('alert').textContent).toContain('PUCSL data could not be loaded');
  expect(screen.queryByTestId('mock-area-chart')).toBeNull();
  fireEvent.click(screen.getByTestId('button-grid-retry'));
  expect(refetch).toHaveBeenCalledTimes(1);
});

test('source failures remain explicit without fallback graphs', () => {
  data = {
    ...data,
    profile: { ...data.profile, status: 'unavailable', points: [], series: [], message: 'PUCSL unavailable.' },
    costs: { ...data.costs, status: 'unavailable', points: [], series: [], message: 'PUCSL unavailable.' },
  };
  render(<GridCurvesPage />);
  expect(screen.getAllByTestId('status-profile')[0].textContent).toBe('unavailable');
  expect(screen.getByTestId('status-costs').textContent).toBe('unavailable');
  expect(screen.getByTestId('empty-profile')).toBeTruthy();
  expect(screen.getByTestId('empty-costs')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Export/ })).toBeNull();
});
