import { useCallback, useMemo } from 'react';
import { Link, useParams } from 'wouter';
import { Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowLeft, Download, Droplets, Flame, Gauge, Wind } from 'lucide-react';
import { useGetPlantDashboard, useGetPlants } from '@workspace/api-client-react';
import { ChartCard, ChartEmpty } from '@/components/chart-card';
import { EmptyHistory, LoadingBlocks, PageActions, SectionEyebrow, StatusPill } from '@/components/dashboard-shell';
import { csvDownload, dateIsBeforeSeed, formatDate, formatNumber, usePeriod } from '@/lib/dashboard';
import { getPlantLogo } from '@/lib/plant-logos';
import { isLatestMetric, isLiveMetric, isLivePrefixMetric, isPeriodMetric, ReadingLabel } from '@/components/reading-label';
import { MetricGroupSections } from '@/components/metric-group-sections';
import { UnitPowerCharts } from '@/components/unit-power-charts';
import { isHiddenPlantMetric, withoutHiddenMetricFields } from '@/lib/condition-metrics';

const tint = '#075dff';
const chartTooltip = { border: '1px solid hsl(var(--border))', borderRadius: 10, background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', fontSize: 11 };
const axisTick = { fontSize: 10, fill: '#647b9e' };
const formatHour = (value: unknown) => new Date(String(value)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

function DetailKpi({ title, value, unit, note, live = false, period = false }: { title: string; value: string; unit: string; note: string; live?: boolean; period?: boolean }) {
  return <div className="rounded-xl border border-border bg-card p-4"><p className="text-[10px] font-extrabold uppercase tracking-[.12em] text-muted-foreground"><ReadingLabel label={title} live={live} period={period} /></p><p className="mt-3 font-data text-2xl tracking-[-.05em]">{value}<span className="ml-1.5 text-[10px] text-muted-foreground">{unit}</span></p><p className="mt-2 text-[10px] text-muted-foreground">{note}</p></div>;
}

export default function PlantDetailPage() {
  const params = useParams<{ plantId: string }>();
  const plantId = params.plantId ?? '';
  const period = usePeriod();
  const plantsQuery = useGetPlants();
  const queryParams = useMemo(() => ({ plantId, startDate: period.startDate, endDate: period.endDate }), [plantId, period.startDate, period.endDate]);
  const query = useGetPlantDashboard(queryParams, {
    query: {
      queryKey: ['plant-dashboard-live', queryParams],
      refetchInterval: 15_000,
      refetchIntervalInBackground: true,
    },
  });
  // React Query retains the last successful response after a refetch fails.
  // Keep every readings consumer (including CSV exports) behind this guard.
  const data = query.isError ? undefined : query.data;
  const busy = query.isLoading || query.isFetching;
  const singleDayWindow = period.startDate === period.endDate;
  const today = new Date().toISOString().slice(0, 10);
  const includesToday = period.startDate <= today && period.endDate >= today;
  const refresh = useCallback(() => { void query.refetch(); void plantsQuery.refetch(); }, [query.refetch, plantsQuery.refetch]);
  const site = data?.plant ?? plantsQuery.data?.find((plant) => plant.id === plantId);
  const logo = getPlantLogo(plantId);
  const noHistory = dateIsBeforeSeed(period.startDate, period.endDate) || data?.period.dataStatus === 'empty';
  const technology = site?.technology.toLowerCase() ?? '';
  const resourceDataKey = technology.includes('wind') ? 'windSpeedMps' : technology.includes('hydro') ? 'waterFlowM3s' : 'fuelConsumption';
  const resourceLabel = technology.includes('wind') ? 'Wind speed · m/s' : technology.includes('hydro') ? 'Water flow · m³/s' : `Fuel use · ${site && 'fuelUnit' in site ? site.fuelUnit : ''}`;
  const energyHistory = withoutHiddenMetricFields(data?.dailyTrend ?? []);
  const outputHistory = data?.hourlyTrend ?? [];
  const unitPowerTrend = data?.unitPowerTrend ?? [];
  const isCombinedCyclePlant = ['yugadhanavi', 'sobadhanavi'].includes(plantId);
  const events = data?.events ?? [];
  const summaryMetricKeys = new Set(['active-power', 'reactive-power', 'units-running-now', 'turbines-running', 'generation-period', 'export-period', 'plant-factor', 'availability']);
  const metricsShownInUnitTable = (key: string) => data?.units.some((unit) => key.startsWith(`${unit.id}-`)) ?? false;
  const readingGroups = (data?.metricGroups ?? []).map((group) => ({
    ...group,
    metrics: group.metrics.filter((metric) =>
      !summaryMetricKeys.has(metric.key)
      && !metricsShownInUnitTable(metric.key)
      && !isHiddenPlantMetric(metric.key)
      && !(metric.key === 'turbines-available' && data?.metricGroups.some((item) => item.metrics.some((entry) => entry.key === 'units-available')))),
  })).filter((group) => group.metrics.length > 0);
  const unitMetricMap = new Map((data?.metricGroups ?? []).flatMap((group) => group.metrics).map((metric) => [metric.key, metric]));
  const unitHoursKey = technology.includes('thermal') ? 'status' : 'hours';

  return <div className="rise-in space-y-7">
    <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-start">
      <div className="flex items-start gap-4">
        {logo && <div className="flex h-20 w-44 shrink-0 items-center justify-center rounded-xl border border-border bg-white p-3"><img src={logo} alt={`${site?.name ?? 'Plant'} logo`} className="max-h-full max-w-full object-contain" /></div>}
        <div>
        <Link href="/" className="mb-5 inline-flex items-center gap-2 text-[11px] font-bold text-muted-foreground transition-colors hover:text-primary"><ArrowLeft size={14} /> Portfolio overview</Link>
        <SectionEyebrow>Asset profile / {site?.country ?? 'Site'}</SectionEyebrow>
        <div className="flex flex-wrap items-end gap-3"><h1 className="font-display text-[36px] leading-none tracking-[-.03em] sm:text-[43px]">{site?.name ?? 'Plant telemetry'}</h1>{data && <StatusPill status={data.plant.status} />}</div>
        <p className="mt-3 text-[12px] text-muted-foreground">{site?.technology ?? 'Plant'} · {site ? ('unitCount' in site ? site.unitCount : site.totalUnits) : '—'} units</p>
        <div className="mt-3 inline-flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2">
          <span className="text-[10px] font-bold uppercase tracking-[.12em] text-primary">Installed capacity</span>
          <strong data-testid="plant-profile-capacity" className="font-data text-xl">{formatNumber(site?.capacityMW)} MW</strong>
          <span className="text-[9px] text-muted-foreground">Rated capacity · not current output</span>
        </div>
        <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-sky-400/45 bg-sky-100 px-2.5 py-1 text-[9px] font-extrabold tracking-[.08em] text-sky-800 dark:bg-sky-950 dark:text-sky-200">SIMULATED TELEMETRY <span className="h-3 w-px bg-current/30" /> NOT SCADA / PLC</div>
        </div>
      </div>
      <PageActions onRefresh={refresh} busy={busy} />
    </div>
    <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-card/65 p-4">
      <div><p className="mb-2 text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">History window</p><div className="flex flex-wrap items-center gap-2">
        <input type="date" value={period.startDate} onChange={(event) => period.setStartDate(event.target.value)} data-testid="input-plant-date-from" className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs" />
        <span className="text-xs text-muted-foreground">to</span>
        <input type="date" value={period.endDate} onChange={(event) => period.setEndDate(event.target.value)} data-testid="input-plant-date-to" className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs" />
        {([['Today', 'today'], ['MTD', 'month'], ['YTD', 'year']] as const).map(([label, preset]) => <button key={preset} onClick={() => period.applyPreset(preset)} className="h-9 rounded-lg border border-border bg-card px-2.5 text-[10px] font-bold text-muted-foreground hover:text-foreground">{label}</button>)}
        {[7, 30, 90].map((days) => <button key={days} onClick={() => period.applyDays(days)} className="h-9 rounded-lg border border-border bg-card px-2.5 text-[10px] font-bold text-muted-foreground hover:text-foreground">{days}D</button>)}
      </div></div>
      <div className="text-right text-[10px] text-muted-foreground">Demo history starts <span className="font-data text-foreground">21 JAN 2026</span></div>
    </div>
    {data?.period.dataStatus === 'partial' && <div className="rounded-lg border border-amber-400/50 bg-amber-100 px-4 py-3 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">{data.period.message}</div>}
    {query.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5"><p className="font-semibold">Plant telemetry is unavailable.</p><p className="mt-1 text-xs text-muted-foreground">Readings, history and CSV downloads are hidden until a refresh succeeds.</p><button onClick={refresh} disabled={busy} className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50">{busy ? 'Retrying…' : 'Retry'}</button></div>}
    {data && <section className="space-y-3">
       <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-400/45 bg-sky-100 px-4 py-3 text-[10px] text-sky-900 dark:bg-sky-950 dark:text-sky-200">
        <span className="font-extrabold tracking-[.08em]">SIMULATED OUTPUT · refreshed every 15 seconds · not connected to SCADA / PLC</span>
         {!data.plant.unitOutputAvailable && <span>Unit output unavailable until an illustrative rating profile is configured; plant-level readings remain available.</span>}
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        <DetailKpi title="Active power" live value={formatNumber(data.plant.activePowerMW)} unit="MW" note="Latest simulated minute sample" />
        <DetailKpi title="Reactive power" live value={formatNumber(data.plant.reactivePowerMvar)} unit="Mvar" note="Latest simulated minute sample" />
        <DetailKpi title="Units running" live value={data.plant.runningUnits == null ? 'Unavailable' : String(data.plant.runningUnits)} unit={data.plant.runningUnits == null ? '' : `/ ${data.plant.totalUnits}`} note={data.plant.runningUnits == null ? 'Illustrative rating profile required' : data.plant.status.toUpperCase()} />
      </div>
      <ChartCard title="Output · rolling 60 minutes" live eyebrow="One-minute samples" description="Auto-refreshes every 15 seconds; values are simulated until a plant gateway is connected." data={outputHistory} filename={`${plantId}-rolling-live-output.csv`}>
        {outputHistory.length ? <ResponsiveContainer width="100%" height={250}><LineChart data={outputHistory} margin={{ top: 4, right: 5, left: -18, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="timestamp" tickFormatter={formatHour} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={axisTick} axisLine={false} tickLine={false} /><Tooltip contentStyle={chartTooltip} labelFormatter={(label) => new Date(String(label)).toLocaleString()} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Line type="monotone" dataKey="activePowerMW" name="Active power · MW" stroke={tint} strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="reactivePowerMvar" name="Reactive power · Mvar" stroke="#39c3f2" strokeWidth={1.5} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="targetPowerMW" name="Nameplate capacity · MW" stroke="#2450b8" strokeWidth={1.5} dot={false} strokeDasharray="5 4" isAnimationActive={false} /></LineChart></ResponsiveContainer> : <ChartEmpty />}
      </ChartCard>
    </section>}
    {!query.isError && (!data ? <LoadingBlocks /> : noHistory ? <EmptyHistory title="No plant history for these dates" /> : <>
      {busy && !data ? <LoadingBlocks /> : <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        <DetailKpi title="Generation" period value={formatNumber(data?.plant.generationMWh, 0)} unit="MWh" note={includesToday ? "Simulated through the latest sample" : "Generated energy"} />
        <DetailKpi title="Grid export" period value={formatNumber(data?.plant.exportMWh, 0)} unit="MWh" note={includesToday ? "Net of simulated auxiliary load today" : "Energy delivered to grid"} />
        <DetailKpi title="Plant factor" period value={formatNumber(data?.plant.plantFactorPct)} unit="%" note={`${formatNumber(data?.plant.targetAchievementPct)}% target achievement`} />
      </div>}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
        <DetailKpi title="Availability" period value={formatNumber(data?.plant.availabilityPct)} unit="%" note="Machine availability" />
        <DetailKpi title="Outage time" period value={formatNumber(data?.current.outageHours)} unit="h" note={`${formatNumber(data?.current.lostEnergyMWh)} MWh estimated lost`} />
        <DetailKpi title="Trips" period value={String(data?.current.trips ?? '—')} unit="" note="Events in selected window" />
      </div>
      {!data && busy ? <LoadingBlocks count={2} /> : <div className={plantId === 'yugadhanavi' ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 gap-4 xl:grid-cols-2'}>
        {!singleDayWindow && <ChartCard title="Daily generation & export" eyebrow="Energy history" description="Daily generated energy with export overlay" data={energyHistory} filename={`${plantId}-daily-energy.csv`}>
          {energyHistory.length ? <ResponsiveContainer width="100%" height={250}><AreaChart data={energyHistory} margin={{ top: 4, right: 5, left: -18, bottom: 0 }}><defs><linearGradient id="plantEnergyFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={tint} stopOpacity={.24} /><stop offset="100%" stopColor={tint} stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={axisTick} axisLine={false} tickLine={false} /><Tooltip contentStyle={chartTooltip} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Area type="monotone" dataKey="generationMWh" name="Generation" stroke={tint} fill="url(#plantEnergyFill)" strokeWidth={2} isAnimationActive={false} /><Line type="monotone" dataKey="exportMWh" name="Export" stroke="#00a8e8" strokeWidth={2} dot={false} isAnimationActive={false} /></AreaChart></ResponsiveContainer> : <ChartEmpty />}
        </ChartCard>}
        {plantId === 'yugadhanavi' && unitPowerTrend.length > 0 && <section data-testid="yugadhanavi-daily-power-curves" className="space-y-2">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[.13em] text-primary">Daily active & reactive power</p>
            <p className="mt-1 text-[10px] text-muted-foreground">Separate daily-average charts for GT01, GT02, and ST · last 7 days.</p>
          </div>
          <UnitPowerCharts plantId={plantId} trend={unitPowerTrend} />
        </section>}
        {!singleDayWindow && !isCombinedCyclePlant && <ChartCard title="Daily active & reactive power" eyebrow="Historical power · MW / Mvar" description="Daily operating output across the selected period" data={energyHistory} filename={`${plantId}-daily-power-history.csv`}>
          {energyHistory.length ? <ResponsiveContainer width="100%" height={250}><LineChart data={energyHistory} margin={{ top: 4, right: 5, left: -18, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={axisTick} axisLine={false} tickLine={false} /><Tooltip contentStyle={chartTooltip} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Line type="monotone" dataKey="activePowerMW" name="Active power · MW" stroke={tint} strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="reactivePowerMvar" name="Reactive power · Mvar" stroke="#39c3f2" strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer> : <ChartEmpty />}
        </ChartCard>}
      </div>}
      {!!energyHistory.length && (technology.includes('wind') || technology.includes('hydro') || technology.includes('thermal') || technology.includes('engine')) && <ChartCard title={technology.includes('wind') ? 'Wind resource history' : technology.includes('hydro') ? 'Water resource history' : 'Fuel consumption history'} eyebrow="Technology-specific telemetry" description="Daily historical measurements for the selected plant" data={energyHistory} filename={`${plantId}-resource-history.csv`}>
        <ResponsiveContainer width="100%" height={250}><LineChart data={energyHistory} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={axisTick} axisLine={false} tickLine={false} /><Tooltip contentStyle={chartTooltip} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} />
          <Line type="monotone" dataKey={resourceDataKey} name={resourceLabel} stroke={tint} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart></ResponsiveContainer>
      </ChartCard>}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-4">
          <div>
            <SectionEyebrow>Equipment / simulated</SectionEyebrow>
            <h2 className="text-[14px] font-extrabold">Unit operating detail</h2>
            <p className="mt-1 text-[10px] text-muted-foreground">Live unit readings are listed first; operating totals for the selected period follow below. Per-unit limits are illustrative, not verified nameplate ratings.</p>
          </div>
          <button aria-label="Export unit data as CSV" onClick={() => csvDownload(`${plantId}-unit-details.csv`, withoutHiddenMetricFields(data?.units ?? []))} className="icon-button print:hidden"><Download size={14} /></button>
        </div>
        <div className="space-y-5 p-4">
          <div>
            <h3 className="mb-2 text-[10px] font-bold text-primary">Live readings</h3>
            <div className="overflow-x-auto rounded-lg border border-border/70">
              <table data-testid="plant-unit-live-table" className="w-full min-w-[640px] text-left text-xs">
                <thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.1em] text-muted-foreground">
                  <tr>{['Unit / type', 'Status', 'Active MW', 'Reactive Mvar', 'Availability'].map((label, index) => <th key={label} className="px-4 py-3"><ReadingLabel label={label} live={index > 0} /></th>)}</tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(data?.units ?? []).map((unit) => <tr key={unit.id} data-testid={`row-unit-live-${unit.id}`}>
                    <td className="px-4 py-3 font-bold">{unit.name}<span className="mt-1 block text-[10px] font-normal text-muted-foreground">{unit.type}</span></td>
                    <td className="px-4 py-3"><StatusPill status={unit.status} /></td>
                    <td className="px-4 py-3 font-data">{formatNumber(unit.activePowerMW)}</td>
                    <td className="px-4 py-3 font-data">{formatNumber(unit.reactivePowerMvar)}</td>
                    <td className="px-4 py-3 font-data">{formatNumber(unit.availabilityPct)}%</td>
                  </tr>)}
                  {!busy && !(data?.units.length) && <tr><td colSpan={5} className="p-6 text-center text-xs text-muted-foreground">{data?.plant.unitOutputAvailable ? 'No unit telemetry is available.' : 'Simulated unit output is unavailable until an illustrative rating profile is configured.'}</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          {!!data?.units.length && <div>
            <h3 className="mb-2 text-[10px] font-bold text-muted-foreground">Selected-period readings</h3>
            <div className="overflow-x-auto rounded-lg border border-border/70">
              <table data-testid="plant-unit-period-table" className="w-full min-w-[520px] text-left text-xs">
                <thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.1em] text-muted-foreground">
                  <tr>{['Unit / type', 'Generation · MWh', `${unitHoursKey === 'status' ? 'Synchronized' : 'Operating'} hours`, 'Stopped · h'].map((label, index) => <th key={label} className="px-4 py-3"><ReadingLabel label={label} period={index > 0} /></th>)}</tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.units.map((unit) => <tr key={unit.id} data-testid={`row-unit-period-${unit.id}`}>
                    <td className="px-4 py-3 font-bold">{unit.name}<span className="mt-1 block text-[10px] font-normal text-muted-foreground">{unit.type}</span></td>
                    <td className="px-4 py-3 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-generation`)?.value, 2)}</td>
                    <td className="px-4 py-3 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-${unitHoursKey}`)?.value, 1)}</td>
                    <td className="px-4 py-3 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-stopped`)?.value, 1)}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </div>}
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="rounded-xl border border-border bg-card">
          <div className="border-b border-border/70 px-5 py-4"><SectionEyebrow>Technology / operating envelope</SectionEyebrow><h2 className="text-[14px] font-extrabold">Plant readings</h2></div>
          <div className="p-4">
            {readingGroups.length ? <MetricGroupSections
              groups={readingGroups}
              testIdPrefix="plant-detail-metric-group"
              gridClassName="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
              renderMetric={(metric, groupName) => {
                const Icon = metric.key.toLowerCase().includes('wind') ? Wind : metric.key.toLowerCase().includes('water') || metric.key.toLowerCase().includes('flow') || metric.key.toLowerCase().includes('head') ? Droplets : metric.key.toLowerCase().includes('fuel') || metric.key.toLowerCase().includes('heat') ? Flame : Gauge;
                return <div key={`${groupName}-${metric.key}`} data-testid={`plant-detail-reading-${metric.key}`} className="rounded-lg bg-muted/45 p-3.5">
                  <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold text-muted-foreground"><ReadingLabel label={metric.label} live={isLiveMetric(metric.key)} livePrefix={isLivePrefixMetric(metric.key)} period={isPeriodMetric(metric.key)} latest={isLatestMetric(metric.key)} /></span><Icon size={13} className="text-primary" /></div>
                  <p className="mt-3 font-data text-lg">{formatNumber(metric.value)}<span className="ml-1.5 text-[9px] text-muted-foreground">{metric.unit}</span></p><p className="mt-1 text-[9px] uppercase tracking-[.1em] text-muted-foreground">{groupName} · demo</p>
                </div>;
              }}
            /> : !busy && <p className="p-6 text-center text-xs text-muted-foreground">No technology-specific metric groups are available for this plant.</p>}
          </div>
          {site && technology.includes('wind') && <div className="flex items-center gap-2 border-t border-border px-5 py-3 text-[10px] text-muted-foreground"><Wind size={13} className="text-primary" /> Wind speed and direction are simulated operating values.</div>}
          {site && (technology.includes('hydro') || technology.includes('water')) && <div className="flex items-center gap-2 border-t border-border px-5 py-3 text-[10px] text-muted-foreground"><Droplets size={13} className="text-primary" /> Water flow, reservoir level and net head are simulated values.</div>}
          {site && technology.includes('thermal') && <div className="flex items-center gap-2 border-t border-border px-5 py-3 text-[10px] text-muted-foreground"><Flame size={13} className="text-primary" /> Fuel and DM water readings are simulated values.</div>}
        </div>
        <div className="rounded-xl border border-border bg-card">
          <div className="border-b border-border/70 px-5 py-4"><SectionEyebrow>Event history</SectionEyebrow><h2 className="text-[14px] font-extrabold">Trips & outages</h2></div>
          <div className="divide-y divide-border/70">{events.slice(0, 6).map((event) => <div key={event.id} className="px-4 py-3"><div className="flex items-center justify-between gap-2"><span className="text-[10px] font-bold">{event.category}</span><StatusPill status={event.severity} /></div><p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">{event.message}</p><p className="mt-1.5 font-data text-[9px] text-muted-foreground">{formatDate(event.occurredAt)} · {formatNumber(event.durationHours)}h · {formatNumber(event.lostEnergyMWh)} MWh lost</p></div>)}{!busy && !events.length && <div className="p-8 text-center text-xs text-muted-foreground">No plant events in this range.</div>}</div>
        </div>
      </section>
      <div className="text-[9px] uppercase tracking-[.14em] text-muted-foreground">All readings shown are simulated demo data · no connected control system</div>
    </>)}
  </div>;
}
