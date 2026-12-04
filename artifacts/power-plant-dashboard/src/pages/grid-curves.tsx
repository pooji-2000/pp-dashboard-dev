import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { getGetGridCurvesQueryKey, useGetGridCurves } from '@workspace/api-client-react';
import type { GridCurveDataset, GridCurveSeries, GridCurvesDashboardInterval } from '@workspace/api-client-react';
import { ChartEmpty } from '@/components/chart-card';
import { CsvButton, SectionEyebrow, useDashboardTheme } from '@/components/dashboard-shell';

const TZ = 'Asia/Colombo';
const REFRESH_MS = 5 * 60_000;
const fallbackPalette = ['#2f77c7', '#2c9b90', '#8a68b3', '#d58b26', '#7f9b47', '#ca5f5a', '#6f8798'];
const tooltipStyle = { border: '1px solid hsl(var(--border))', borderRadius: 10, background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', fontSize: 11 };
const tick = { fontSize: 10, fill: '#647b9e' };
const sourceTabs: { value: Grouping; label: string }[] = [
  { value: 'sources', label: 'Sources' },
  { value: 'plants', label: 'Power Plants' },
  { value: 'fuel', label: 'Renewables / Fossil Fuels' },
];
type Grouping = 'sources' | 'plants' | 'fuel';
type DisplaySeries = { key: string; label: string; color: string; members: GridCurveSeries[] };
type ChartRow = { t: string } & Record<string, string | number | null>;

const colomboDate = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const shiftDay = (date: string, days: number) => { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + days); return value.toISOString().slice(0, 10); };
const fmtTime = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const fmtDate = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));
const fmtMonth = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, month: 'short', year: 'numeric' }).format(new Date(iso));
const fmtStamp = (iso: string | null) => iso
  ? `${new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))} (Asia/Colombo)`
  : 'No reading';
const safeCsv = (value: string) => /^\s*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value;
const csvCell = (value: string | number | null) => value === null ? '' : typeof value === 'number' ? String(value) : `"${safeCsv(value).replace(/"/g, '""')}"`;

function datePeriod(startDate: string, endDate: string) {
  return startDate === endDate ? startDate : `${startDate} to ${endDate}`;
}

function dateDiffDays(startDate: string, endDate: string) {
  return (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000 + 1;
}

function validPeriod(startDate: string, endDate: string, interval: GridCurvesDashboardInterval) {
  if (startDate > endDate) return false;
  const days = dateDiffDays(startDate, endDate);
  if (interval === '15min') return days <= 2;
  if (interval === 'day') return days <= 366;
  const months = Number(endDate.slice(0, 4)) * 12 + Number(endDate.slice(5, 7))
    - Number(startDate.slice(0, 4)) * 12 - Number(startDate.slice(5, 7)) + 1;
  return months <= 120;
}

function intervalHint(interval: GridCurvesDashboardInterval) {
  if (interval === '15min') return '15-minute data supports periods up to 2 days.';
  if (interval === 'day') return 'Daily data supports periods up to 366 days.';
  return 'Monthly data supports periods up to 120 months.';
}

function groupingKey(series: GridCurveSeries, grouping: Grouping) {
  if (grouping === 'sources') return `source:${series.source}`;
  if (grouping === 'plants') return series.key;
  return `fuel:${series.category}`;
}

function hashColor(value: string) {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return fallbackPalette[Math.abs(hash) % fallbackPalette.length];
}

function makeGroups(dataset: GridCurveDataset, grouping: Grouping): DisplaySeries[] {
  const map = new Map<string, DisplaySeries>();
  for (const series of dataset.series) {
    const key = groupingKey(series, grouping);
    const label = grouping === 'sources' ? series.source
      : grouping === 'plants' ? series.label
        : series.category === 'Renewable' ? 'Renewables' : series.category;
    const group = map.get(key) ?? {
      key,
      label,
      color: grouping === 'fuel' ? hashColor(label) : series.color,
      members: [],
    };
    group.members.push(series);
    map.set(key, group);
  }
  return [...map.values()].sort((a, b) => {
    const orderA = Math.min(...a.members.map((series) => series.sortOrder));
    const orderB = Math.min(...b.members.map((series) => series.sortOrder));
    return orderA - orderB || a.label.localeCompare(b.label);
  });
}

function makeChartRows(dataset: GridCurveDataset, groups: DisplaySeries[]): ChartRow[] {
  return dataset.points.map((point) => {
    const values: Record<string, number | null> = {};
    for (const group of groups) {
      const members = group.members.map((series) => point.values[series.key]);
      values[group.key] = members.length > 0 && members.every((value): value is number => typeof value === 'number')
        ? members.reduce((sum, value) => sum + value, 0)
        : null;
    }
    return { t: point.timestamp, ...values };
  });
}

function mixRows(
  dataset: GridCurveDataset,
  groups: DisplaySeries[],
  interval: GridCurvesDashboardInterval,
) {
  return groups.map((group) => {
    let value = 0;
    let hasReading = false;
    for (const point of dataset.points) {
      for (const series of group.members) {
        const reading = point.values[series.key];
        if (typeof reading !== 'number') continue;
        hasReading = true;
        value += interval === '15min' ? (reading * 0.25) / 1_000 : reading;
      }
    }
    return { key: group.key, name: group.label, color: group.color, value, hasReading };
  }).filter((row) => row.hasReading && row.value > 0);
}

function formatValue(value: unknown, unit: string) {
  return typeof value === 'number'
    ? `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${unit}`
    : `No reading`;
}

function axisLabel(interval: GridCurvesDashboardInterval) {
  if (interval === '15min') return fmtTime;
  if (interval === 'day') return fmtDate;
  return fmtMonth;
}

function downloadCsv(name: string, header: string[], rows: (string | number | null)[][]) {
  const text = [header, ...rows].map((row) => header.map((_, index) => csvCell(row[index] ?? null)).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

function exportView(
  dataset: GridCurveDataset,
  groups: DisplaySeries[],
  rows: ChartRow[],
  period: string,
  name: string,
) {
  const header = ['selected_period', 'timestamp_asia_colombo', ...groups.map((group) => `${group.label} (${dataset.unit})`)];
  const data = rows.map((row) => [
    period,
    new Date(String(row.t)).toLocaleString('sv-SE', { timeZone: TZ }),
    ...groups.map((group) => typeof row[group.key] === 'number' ? row[group.key] as number : null),
  ]);
  downloadCsv(`pucsl-${name}-${period.replaceAll(' ', '-')}.csv`, header, data);
}

function Panel({ title, eyebrow, note, action, children }: { title: ReactNode; eyebrow: string; note?: string; action?: ReactNode; children: ReactNode }) {
  const { isDark } = useDashboardTheme();
  return <section className="overflow-hidden rounded-xl border border-border bg-card">
    <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-3.5">
      <div><p className="text-[10px] font-bold uppercase tracking-[.14em] text-muted-foreground">{eyebrow}</p><h2 className="mt-1 text-[13px] font-extrabold">{title}</h2>{note && <p className="mt-1 text-[10px] text-muted-foreground">{note}</p>}</div>{action}
    </div>
    <div className={`p-4 pt-5 ${isDark ? 'chart-dark' : ''}`}>{children}</div>
  </section>;
}

function DatasetMeta({ dataset }: { dataset: GridCurveDataset }) {
  return <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-[10px] text-muted-foreground sm:grid-cols-3">
    <div><dt className="font-bold uppercase tracking-[.1em]">Status</dt><dd data-testid={`status-${dataset.sourceUrl.endsWith('generation-costs') ? 'costs' : 'profile'}`} className="capitalize text-foreground">{dataset.status}</dd></div>
    <div><dt className="font-bold uppercase tracking-[.1em]">Source checked</dt><dd className="text-foreground">{fmtStamp(dataset.checkedAt)}</dd></div>
    <div><dt className="font-bold uppercase tracking-[.1em]">Last reading</dt><dd className="text-foreground">{fmtStamp(dataset.latestReadingAt)}</dd></div>
  </dl>;
}

function EmptyState({ dataset }: { dataset: GridCurveDataset }) {
  return <div data-testid={`empty-${dataset.sourceUrl.endsWith('generation-costs') ? 'costs' : 'profile'}`}>
    <ChartEmpty>{dataset.status === 'unavailable' ? 'PUCSL is unavailable. No data is shown.' : 'No published data for this period.'}</ChartEmpty>
    {dataset.message && <p className="mt-3 text-center text-[11px] text-muted-foreground">{dataset.message}</p>}
  </div>;
}

function SourceLink({ dataset, id }: { dataset: GridCurveDataset; id: 'profile' | 'costs' }) {
  return <a href={dataset.sourceUrl} target="_blank" rel="noopener noreferrer" data-testid={`link-source-${id}`} className="inline-flex items-center gap-1 text-[10px] font-bold text-primary hover:underline">
    Open PUCSL source <ExternalLink size={11} />
  </a>;
}

function ProfileChart({
  dataset, groups, rows, interval, period,
}: {
  dataset: GridCurveDataset;
  groups: DisplaySeries[];
  rows: ChartRow[];
  interval: GridCurvesDashboardInterval;
  period: string;
}) {
  const hasData = rows.some((row) => groups.some((group) => typeof row[group.key] === 'number'));
  return <Panel eyebrow="Generation Profile" title="Generation by selected source" note={`PUCSL published generation · ${dataset.unit} · Asia/Colombo`}
    action={hasData ? <CsvButton label="Export generation profile CSV" onClick={() => exportView(dataset, groups, rows, period, 'generation-profile')} /> : undefined}>
    <div className="mb-4 space-y-2">
      <DatasetMeta dataset={dataset} />
      <SourceLink dataset={dataset} id="profile" />
      {dataset.message && dataset.status !== 'empty' && dataset.status !== 'unavailable' && <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-[11px]">{dataset.message}</p>}
    </div>
    {hasData ? <ResponsiveContainer width="100%" height={300}><AreaChart data={rows} stackOffset="sign" margin={{ top: 4, right: 8, left: -10, bottom: 0 }}>
      <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
      <XAxis dataKey="t" tickFormatter={(value) => axisLabel(interval)(String(value))} tick={tick} axisLine={false} tickLine={false} minTickGap={32} />
      <YAxis tick={tick} axisLine={false} tickLine={false} unit={` ${dataset.unit}`} width={70} />
      <Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => `${axisLabel(interval)(String(label))} · Asia/Colombo`} formatter={(value: unknown, name) => [formatValue(value, dataset.unit), name]} />
      <Legend iconType="circle" formatter={(value) => <span className="text-foreground">{value}</span>} wrapperStyle={{ fontSize: 10, paddingTop: 12 }} />
      {groups.map((group) => <Area key={group.key} type="linear" stackId="profile" dataKey={group.key} name={group.label} stroke={group.color} fill={group.color} fillOpacity={0.75} strokeWidth={1} connectNulls={false} isAnimationActive={false} />)}
    </AreaChart></ResponsiveContainer> : <EmptyState dataset={dataset} />}
  </Panel>;
}

function MixChart({
  dataset, groups, interval, period,
}: {
  dataset: GridCurveDataset;
  groups: DisplaySeries[];
  interval: GridCurvesDashboardInterval;
  period: string;
}) {
  const mix = useMemo(() => mixRows(dataset, groups, interval), [dataset, groups, interval]);
  return <Panel eyebrow="Generation Profile" title="Power / Energy Mix" note={`Selected period: ${period} · GWh`}>
    <div className="mb-4 space-y-2">
      <DatasetMeta dataset={dataset} />
      <SourceLink dataset={dataset} id="profile" />
      {dataset.status === 'partial' && <p className="text-[11px] text-muted-foreground">Partial mix: only published readings are included.</p>}
    </div>
    {mix.length ? <>
      <ResponsiveContainer width="100%" height={245}><PieChart>
        <Pie data={mix} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={56} outerRadius={86} paddingAngle={2} isAnimationActive={false}>
          {mix.map((item) => <Cell key={item.key} fill={item.color} />)}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => [formatValue(value, 'GWh'), 'Generation']} />
      </PieChart></ResponsiveContainer>
      <div className="space-y-1.5 border-t border-border/70 pt-3">
        {mix.map((item) => <div key={item.key} className="flex items-center justify-between gap-3 text-[10px]">
          <span className="flex min-w-0 items-center gap-2"><i className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} /><span className="truncate">{item.name}</span></span>
          <strong className="shrink-0 tabular-nums">{item.value.toLocaleString('en-US', { maximumFractionDigits: 2 })} GWh</strong>
        </div>)}
      </div>
    </> : <ChartEmpty>No generation mix is available for this period.</ChartEmpty>}
  </Panel>;
}

function CostChart({
  dataset, groups, rows, interval, period,
}: {
  dataset: GridCurveDataset;
  groups: DisplaySeries[];
  rows: ChartRow[];
  interval: GridCurvesDashboardInterval;
  period: string;
}) {
  const hasData = rows.some((row) => groups.some((group) => typeof row[group.key] === 'number'));
  return <Panel eyebrow="Estimated Generation Costs" title="Estimated generation cost by selected source" note="PUCSL bulk-supply tariff estimates · LKR millions · Asia/Colombo"
    action={hasData ? <CsvButton label="Export estimated generation costs CSV" onClick={() => exportView(dataset, groups, rows, period, 'generation-costs')} /> : undefined}>
    <div className="mb-4 space-y-2">
      <DatasetMeta dataset={dataset} />
      <SourceLink dataset={dataset} id="costs" />
      {dataset.message && dataset.status !== 'empty' && dataset.status !== 'unavailable' && <p className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-[11px]">{dataset.message}</p>}
    </div>
    {hasData ? <ResponsiveContainer width="100%" height={300}><AreaChart data={rows} stackOffset="sign" margin={{ top: 4, right: 8, left: -10, bottom: 0 }}>
      <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
      <XAxis dataKey="t" tickFormatter={(value) => axisLabel(interval)(String(value))} tick={tick} axisLine={false} tickLine={false} minTickGap={32} />
      <YAxis tick={tick} axisLine={false} tickLine={false} unit=" Mn" width={70} />
      <Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => `${axisLabel(interval)(String(label))} · Asia/Colombo`} formatter={(value: unknown, name) => [formatValue(value, 'LKR Mn'), name]} />
      <Legend iconType="circle" formatter={(value) => <span className="text-foreground">{value}</span>} wrapperStyle={{ fontSize: 10, paddingTop: 12 }} />
      {groups.map((group) => <Area key={group.key} type="linear" stackId="cost" dataKey={group.key} name={group.label} stroke={group.color} fill={group.color} fillOpacity={0.75} strokeWidth={1} connectNulls={false} isAnimationActive={false} />)}
    </AreaChart></ResponsiveContainer> : <EmptyState dataset={dataset} />}
  </Panel>;
}

export default function GridCurvesPage() {
  const today = colomboDate(new Date());
  const [startDate, setStartDate] = useState(() => shiftDay(colomboDate(new Date()), -1));
  const [endDate, setEndDate] = useState(() => shiftDay(colomboDate(new Date()), -1));
  const [interval, setInterval] = useState<GridCurvesDashboardInterval>('15min');
  const [grouping, setGrouping] = useState<Grouping>('sources');
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(() => new Set());
  const period = datePeriod(startDate, endDate);
  const isValid = validPeriod(startDate, endDate, interval);
  const params = useMemo(() => ({ startDate, endDate, interval }), [startDate, endDate, interval]);
  const query = useGetGridCurves(params, {
    query: {
      queryKey: getGetGridCurvesQueryKey(params),
      refetchInterval: REFRESH_MS,
      staleTime: 0,
      retry: 1,
      enabled: isValid,
    },
  });
  const result = query.isError || query.isPending ? undefined : query.data;
  const data = result && result.startDate === startDate && result.endDate === endDate && result.interval === interval ? result : undefined;
  const refresh = useCallback(() => { void query.refetch(); }, [query.refetch]);
  const profileGroups = useMemo(() => makeGroups(data?.profile ?? emptyForGrouping, grouping), [data?.profile, grouping]);
  const visibleGroups = useMemo(() => profileGroups.filter((group) => !hiddenGroups.has(group.key)), [profileGroups, hiddenGroups]);
  const profileRows = useMemo(() => makeChartRows(data?.profile ?? emptyForGrouping, visibleGroups), [data?.profile, visibleGroups]);
  const costRows = useMemo(() => makeChartRows(data?.costs ?? emptyForGrouping, visibleGroups), [data?.costs, visibleGroups]);
  const costGroups = useMemo(() => makeGroups(data?.costs ?? emptyForGrouping, grouping).filter((group) => !hiddenGroups.has(group.key)), [data?.costs, grouping, hiddenGroups]);

  const toggleGroup = (key: string) => setHiddenGroups((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const pickToday = () => { setStartDate(today); setEndDate(today); };
  const pickYesterday = () => { const yesterday = shiftDay(today, -1); setStartDate(yesterday); setEndDate(yesterday); };

  return <div className="rise-in space-y-6">
    <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-start">
      <div className="max-w-2xl">
        <SectionEyebrow>SRI LANKA GRID CONTEXT · OFFICIAL PUCSL DATA</SectionEyebrow>
        <h1 className="font-display text-[32px] leading-[1.05] tracking-[-.03em]">Grid <span className="text-primary">Curves</span></h1>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">PUCSL generation profile, power / energy mix, and estimated generation costs. This public grid data is separate from plant telemetry elsewhere in the dashboard.</p>
      </div>
      <div className="flex flex-col items-start gap-2 xl:items-end">
        <button onClick={refresh} disabled={query.isFetching || !isValid} data-testid="button-grid-refresh" className="flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-[12px] font-bold hover:bg-muted disabled:opacity-50"><RefreshCw size={14} className={query.isFetching ? 'animate-spin' : ''} />Refresh</button>
        <p className="text-[10px] text-muted-foreground">Auto-refresh every 5 min · Asia/Colombo</p>
      </div>
    </div>

    <section className="space-y-4 rounded-xl border border-border bg-card/65 p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block w-[170px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Period start</span><input type="date" value={startDate} min="2000-01-01" max={today} onChange={(event) => setStartDate(event.target.value)} data-testid="input-grid-start-date" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs outline-none focus:border-primary" /></label>
        <label className="block w-[170px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Period end</span><input type="date" value={endDate} min="2000-01-01" max={today} onChange={(event) => setEndDate(event.target.value)} data-testid="input-grid-end-date" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs outline-none focus:border-primary" /></label>
        <label className="block w-[150px]"><span className="mb-1 block text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Time interval</span><select value={interval} onChange={(event) => setInterval(event.target.value as GridCurvesDashboardInterval)} data-testid="select-grid-interval" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs outline-none focus:border-primary">
          <option value="15min">15 min</option>
          <option value="day">1 day</option>
          <option value="month">1 month</option>
        </select></label>
        <div className="flex h-9 items-center gap-0.5 rounded-lg border border-border bg-card p-1">
          <button onClick={pickToday} data-testid="button-grid-today" className="h-full rounded-md px-2.5 text-[10px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground">Today</button>
          <button onClick={pickYesterday} data-testid="button-grid-yesterday" className="h-full rounded-md px-2.5 text-[10px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground">Yesterday</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
        <strong className="text-foreground">Selected period:</strong>
        <span data-testid="selected-period">{period}</span>
        <span>·</span><span>{interval === '15min' ? '15-minute intervals' : interval === 'day' ? 'Daily totals' : 'Monthly totals'}</span>
      </div>
      {!isValid && <p role="alert" data-testid="grid-range-error" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px]">{intervalHint(interval)} Choose a valid period before loading data.</p>}
    </section>

    <section className="rounded-xl border border-border bg-card/65 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Group by</span>
        {sourceTabs.map((tab) => <button key={tab.value} onClick={() => setGrouping(tab.value)} data-testid={`grid-group-${tab.value}`} aria-pressed={grouping === tab.value} className={`rounded-lg border px-3 py-2 text-[11px] font-bold transition-colors ${grouping === tab.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{tab.label}</button>)}
        {profileGroups.length > 0 && <button onClick={() => setHiddenGroups(new Set())} data-testid="button-grid-show-all" className="ml-auto rounded-lg border border-border px-3 py-2 text-[10px] font-bold text-muted-foreground hover:bg-muted">Show all</button>}
      </div>
      {profileGroups.length > 0 && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 border-t border-border/70 pt-3" data-testid="grid-source-filters">
        {profileGroups.map((group) => <label key={group.key} className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] text-muted-foreground">
          <input type="checkbox" checked={!hiddenGroups.has(group.key)} onChange={() => toggleGroup(group.key)} aria-label={`Show ${group.label}`} data-testid={`grid-source-${group.key}`} className="accent-primary" />
          <i className="h-2 w-2 rounded-full" style={{ backgroundColor: group.color }} /><span>{group.label}</span>
        </label>)}
      </div>}
    </section>

    {query.isError && isValid && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5"><p className="font-semibold">PUCSL data could not be loaded for {period}.</p><p className="mt-1 text-xs text-muted-foreground">The charts do not substitute simulated values.</p><button onClick={refresh} data-testid="button-grid-retry" className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Retry</button></div>}
    {query.isPending && isValid && <div className="space-y-4" data-testid="grid-loading">{[0, 1, 2].map((index) => <div key={index} className="h-[300px] animate-pulse rounded-xl border border-border bg-card" />)}</div>}

    {data && <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="xl:col-span-2">
        <ProfileChart dataset={data.profile} groups={visibleGroups} rows={profileRows} interval={interval} period={period} />
      </div>
      <MixChart dataset={data.profile} groups={visibleGroups} interval={interval} period={period} />
      <div className="xl:col-span-3">
        <CostChart dataset={data.costs} groups={costGroups} rows={costRows} interval={interval} period={period} />
      </div>
    </div>}

    <footer className="border-t border-border pt-4 text-[9px] uppercase tracking-[.13em] text-muted-foreground">PUCSL public grid data · all times Asia/Colombo · estimated cost in LKR millions</footer>
  </div>;
}

const emptyForGrouping: GridCurveDataset = {
  sourceUrl: 'https://gendata.pucsl.gov.lk/generation-profile',
  status: 'empty',
  message: null,
  checkedAt: '',
  latestReadingAt: null,
  unit: 'MW',
  series: [],
  points: [],
};
