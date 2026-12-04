import { useCallback, useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Activity, ArrowRight, Cog, Download, Droplets, Factory, Gauge, RadioTower, Wind } from 'lucide-react';
import { useGetPlantDashboard, useGetPlants, useGetPortfolioDashboard } from '@workspace/api-client-react';
import type { Country, PlantSummary } from '@workspace/api-client-react';
import { ChartCard, ChartEmpty } from '@/components/chart-card';
import { DateRangeControls, EmptyHistory, LoadingBlocks, PageActions, SectionEyebrow, StatusPill } from '@/components/dashboard-shell';
import { PlantMetricGroups } from '@/components/plant-metric-groups';
import { ReadingLabel } from '@/components/reading-label';
import { withoutHiddenMetricFields } from '@/lib/condition-metrics';
import { csvDownload, dateIsBeforeSeed, formatDate, formatNumber, getDateRangeValidationMessage, usePeriod } from '@/lib/dashboard';
import { getPlantLogo } from '@/lib/plant-logos';
import sriLankaFlag from '@assets/image_1792390243069.png';
import bangladeshFlag from '@assets/image_1792390407962.png';
import nepalFlag from '@assets/Untitled_design_1792390550291.png';

const colors = { primary: '#075dff', bar: '#5b87c5', cyan: '#00a8e8', sky: '#39c3f2' };
const countryFlags: Record<string, string> = { 'Sri Lanka': sriLankaFlag, Nepal: nepalFlag, Bangladesh: bangladeshFlag };
const tooltipStyle = { border: '1px solid hsl(var(--border))', borderRadius: 10, background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', fontSize: 11, boxShadow: '0 8px 30px rgba(24,35,40,.08)' };
const tick = { fontSize: 10, fill: '#647b9e' };

const plantTypeInfo: Record<string, { label: string; icon: typeof Factory }> = {
  yugadhanavi: { label: 'Combined cycle power plant', icon: Factory },
  sobadhanavi: { label: 'Combined cycle power plant', icon: Factory },
  pawandanavi: { label: 'Wind power plant', icon: Wind },
  assupiniella: { label: 'Mini-hydro power plant', icon: Droplets },
  belihuloya: { label: 'Mini-hydro power plant', icon: Droplets },
  'makari-gad': { label: 'Hydroelectric power plant', icon: Droplets },
  'raj-lanka': { label: 'IC engine power plant', icon: Cog },
  'lakdhanavi-bangla': { label: 'IC engine power plant', icon: Cog },
  'feni-lanka': { label: 'IC engine power plant', icon: Cog },
};

function PlantAxisTick({ x, y, payload, plants }: {
  x: number;
  y: number;
  payload: { value?: string };
  plants: PlantSummary[];
}) {
  const plant = plants.find((item) => item.name === payload.value);
  if (!plant) return null;

  const plantType = plantTypeInfo[plant.id] ?? { label: `${plant.technology} power plant`, icon: Factory };
  const TypeIcon = plantType.icon;

  return <g transform={`translate(${x},${y})`} role="img" aria-label={`${plant.name}, ${plantType.label}`} data-testid={`plant-chart-label-${plant.id}`}>
    <title>{`${plant.name} — ${plantType.label}`}</title>
    <TypeIcon x={-198} y={-7} width={13} height={13} stroke="hsl(var(--primary))" strokeWidth={2} />
    <text x={-179} y={-1} textAnchor="start" fill="hsl(var(--foreground))" fontSize={9} fontWeight={700}>{plant.name}</text>
    <text x={-179} y={11} textAnchor="start" fill="hsl(var(--muted-foreground))" fontSize={7.5}>{plantType.label}</text>
  </g>;
}

function Kpi({ label, value, unit, detail, icon: Icon, accent = 'text-primary', loading = false, live = false, period = false }: {
  label: string; value: string; unit?: string; detail: string; icon: typeof Gauge; accent?: string; loading?: boolean; live?: boolean; period?: boolean;
}) {
  return <div className="group rounded-xl border border-border bg-card p-4 transition-transform duration-300 hover:-translate-y-0.5 sm:p-5">
    <div className="flex items-start justify-between"><p className="text-[10px] font-extrabold uppercase tracking-[.13em] text-muted-foreground"><ReadingLabel label={label} live={live} period={period} /></p><span className={`flex size-8 items-center justify-center rounded-lg bg-primary/8 ${accent}`}><Icon size={15} /></span></div>
    {loading ? <div className="mt-5 h-8 w-28 animate-pulse rounded bg-muted" /> : <p className="mt-4 font-data text-[26px] font-medium tracking-[-.07em] text-foreground sm:text-[30px]">{value}<span className="ml-1 text-[11px] font-semibold tracking-normal text-muted-foreground">{unit}</span></p>}
    <p className="mt-2 text-[10px] text-muted-foreground">{detail}</p>
  </div>;
}

export default function PortfolioPage() {
  const period = usePeriod({ refreshDefaultOnDayChange: true });
  const [country, setCountry] = useState('');
  const [plantId, setPlantId] = useState('');
  const plantsQuery = useGetPlants();
  const apiParams = useMemo(() => ({ startDate: period.startDate, endDate: period.endDate, ...(country ? { country: country as Country } : {}), ...(plantId ? { plantId } : {}) }), [period.startDate, period.endDate, country, plantId]);
  const query = useGetPortfolioDashboard(apiParams);
  const plantReadingsParams = useMemo(() => ({ plantId, startDate: period.startDate, endDate: period.endDate }), [plantId, period.startDate, period.endDate]);
  const plantReadingsQuery = useGetPlantDashboard(plantReadingsParams, {
    query: {
      queryKey: ['portfolio-plant-readings', plantReadingsParams],
      enabled: Boolean(plantId),
      refetchInterval: 15_000,
      refetchIntervalInBackground: true,
    },
  });
  // A failed refetch can retain cached data. Do not present or export it as current.
  const dateValidationMessage = getDateRangeValidationMessage(period.startDate, period.endDate);
  const invalidDateRange = Boolean(dateValidationMessage);
  const data = query.isError || invalidDateRange ? undefined : query.data;
  const busy = query.isLoading || query.isFetching;
  const singleDayWindow = period.startDate === period.endDate;
  const today = new Date().toISOString().slice(0, 10);
  const includesToday = period.startDate <= today && period.endDate >= today;
  const refresh = useCallback(() => { void query.refetch(); void plantsQuery.refetch(); if (plantId) void plantReadingsQuery.refetch(); }, [query.refetch, plantsQuery.refetch, plantId, plantReadingsQuery.refetch]);
  const unavailable = dateIsBeforeSeed(period.startDate, period.endDate) || data?.period.dataStatus === 'empty';
  const plantOptions = plantsQuery.data ?? [];
  const selectedPlant = plantOptions.find((plant) => plant.id === plantId);
  const selectedPlantLogo = selectedPlant ? getPlantLogo(selectedPlant.id) : undefined;
  const selectedPlantType = selectedPlant
    ? plantTypeInfo[selectedPlant.id] ?? { label: `${selectedPlant.technology} power plant`, icon: Factory }
    : undefined;
  const monthlyRows = data?.monthlyTrend ?? [];
  const trendRows = withoutHiddenMetricFields(data?.dailyTrend ?? []);
  const cumulativeRows = data?.cumulativeTrend ?? [];
  const comparisonRows = data?.plants ?? [];
  const showMultiPlantSections = comparisonRows.length > 1;
  const countryPlants = useMemo(() => {
    const groups: Record<string, (typeof comparisonRows)[number][]> = {};
    comparisonRows.forEach((plant) => { (groups[plant.country] ??= []).push(plant); });
    return groups;
  }, [comparisonRows]);
  const latestEvents = data?.recentEvents ?? [];

  return <div className="rise-in space-y-7">
    <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-start">
      <div className="max-w-2xl">
        <SectionEyebrow>POWER PLANT PERFORMANCE MONITORING</SectionEyebrow>
        <h1 className="font-display text-[36px] leading-[1.04] tracking-[-.035em] sm:text-[43px]">Every <span className="text-primary">Plant,</span> One Clear <span className="text-primary">View.</span></h1>
        <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-muted-foreground">Live performance and historical insights across our power plants in Sri Lanka, Nepal and Bangladesh.</p>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[10px] font-semibold">
          <span className="rounded-full border border-sky-400/45 bg-sky-100 px-2.5 py-1 text-sky-800 dark:bg-sky-950 dark:text-sky-200">DEMO DATA · SIMULATED READINGS</span>
          <span className="text-muted-foreground">Not connected to SCADA / PLC</span>
        </div>
      </div>
      <PageActions onRefresh={refresh} busy={busy} />
    </div>

    <div className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card/65 p-4 md:flex-row md:items-end">
      <DateRangeControls {...period} />
      <div className="flex flex-wrap gap-2">
        <label className="w-[180px]"><span className="mb-1 flex h-6 items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><span>Country</span>{country && <span data-testid="selected-country-flag" className="inline-flex items-center gap-1.5 rounded-full bg-primary/8 px-2 py-0.5 normal-case tracking-normal text-foreground"><span className="flex h-5 w-7 items-center justify-center"><img src={countryFlags[country]} alt={`${country} flag`} className="max-h-full max-w-full object-contain" /></span>{country}</span>}</span><select value={country} onChange={(event) => { setCountry(event.target.value); setPlantId(''); }} data-testid="select-country" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs"><option value="">All countries</option>{['Sri Lanka', 'Nepal', 'Bangladesh'].map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="w-[200px] sm:w-[260px]"><span className="mb-1 flex h-6 items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><span>Plant</span>{selectedPlant && selectedPlantType && <span title={selectedPlantType.label} data-testid="selected-plant-type" className="inline-flex max-w-[190px] min-w-0 items-center gap-1 rounded-full bg-primary/8 px-1.5 py-0.5 text-[8px] normal-case tracking-normal text-primary"><selectedPlantType.icon size={11} className="shrink-0" /><span className="truncate">{selectedPlantType.label}</span></span>}</span><select value={plantId} onChange={(event) => setPlantId(event.target.value)} data-testid="select-plant" className="h-9 w-full rounded-lg border border-border bg-card px-2.5 text-xs"><option value="">All plants</option>{plantOptions.filter((plant) => !country || plant.country === country).map((plant) => <option key={plant.id} value={plant.id}>{plant.name}</option>)}</select></label>
      </div>
    </div>
    {dateValidationMessage && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs"><p className="font-semibold">Check your date range</p><p className="mt-1 text-muted-foreground">{dateValidationMessage}</p></div>}
    {!invalidDateRange && data?.period.dataStatus === 'partial' && <div className="rounded-lg border border-amber-400/50 bg-amber-100 px-4 py-3 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">{data.period.message}</div>}
    {selectedPlant && <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-3">
      {selectedPlantLogo && <div className="flex h-14 w-40 shrink-0 items-center justify-center rounded-lg bg-white p-2"><img src={selectedPlantLogo} alt={`${selectedPlant.name} logo`} className="max-h-full max-w-full object-contain" /></div>}
      <div className="flex-1"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground">Selected plant</p><p className="mt-1 text-sm font-bold">{selectedPlant.name}</p><p className="text-[10px] text-muted-foreground">{selectedPlant.country}</p></div>
      <div className="rounded-lg border border-primary/15 bg-primary/5 px-4 py-2">
        <p className="text-[10px] font-bold uppercase tracking-[.12em] text-primary">Installed capacity</p>
        <p data-testid="selected-plant-capacity" className="mt-1 font-data text-2xl font-semibold">{formatNumber(selectedPlant.capacityMW)} <span className="text-xs">MW</span></p>
        <p className="mt-1 text-[9px] text-muted-foreground">Rated capacity · not current output</p>
      </div>
    </div>}
    {selectedPlant && includesToday && <div role="status" className="rounded-lg border border-sky-400/45 bg-sky-100 px-4 py-3 text-[10px] text-sky-900 dark:bg-sky-950 dark:text-sky-200">Today’s generation and export are estimated from the same simulated minute samples as live active power, through the latest sample. Completed historical days are unchanged.</div>}
    {!invalidDateRange && selectedPlant && plantReadingsQuery.isError && <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-xs"><p className="font-semibold">Plant-specific readings are unavailable.</p><button onClick={() => void plantReadingsQuery.refetch()} className="mt-2 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Retry plant readings</button></div>}
    {!invalidDateRange && selectedPlant && !plantReadingsQuery.isError && <PlantMetricGroups
      groups={plantReadingsQuery.data?.metricGroups ?? []}
      units={plantReadingsQuery.data?.units ?? []}
      technology={selectedPlant.technology}
      loading={plantReadingsQuery.isLoading || plantReadingsQuery.isFetching}
    />}
    {!invalidDateRange && selectedPlant && !plantReadingsQuery.isError && selectedPlant.fuelUnit !== '—' && !singleDayWindow && <ChartCard
      title="Fuel consumption & usable stock"
      eyebrow="Fuel history"
      description="Daily fuel use and recorded stock across the selected period."
      data={plantReadingsQuery.data?.dailyTrend ?? []}
      filename={`${plantId}-fuel-use-stock.csv`}
    >
      {plantReadingsQuery.data?.dailyTrend.length ? <ResponsiveContainer width="100%" height={230}><ComposedChart data={plantReadingsQuery.data.dailyTrend} margin={{ top: 4, right: 8, left: -17, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
        <XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={tick} axisLine={false} tickLine={false} minTickGap={24} />
        <YAxis yAxisId="fuel" tick={tick} axisLine={false} tickLine={false} />
        <YAxis yAxisId="stock" orientation="right" tick={tick} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} />
        <Bar yAxisId="fuel" dataKey="fuelConsumption" name={`Fuel use · ${selectedPlant.fuelUnit}`} fill={colors.bar} radius={[3, 3, 0, 0]} maxBarSize={18} isAnimationActive={false} />
        <Line yAxisId="stock" type="monotone" dataKey="fuelStockM3" name="Usable stock · m³" stroke={colors.cyan} strokeWidth={2} dot={false} isAnimationActive={false} />
      </ComposedChart></ResponsiveContainer> : <ChartEmpty />}
    </ChartCard>}

    {!invalidDateRange && query.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5"><p className="font-semibold">Portfolio metrics are unavailable.</p><p className="mt-1 text-xs text-muted-foreground">The dashboard could not retrieve the selected period. Portfolio values and CSV downloads are hidden until a refresh succeeds.</p><button onClick={refresh} className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Retry</button></div>}

    {!invalidDateRange && !query.isError && (unavailable ? <EmptyHistory /> : <>
      {!selectedPlant && <div className="space-y-4" data-testid="fleet-summary">
        <section data-testid="fleet-live-summary" aria-labelledby="fleet-live-heading" className="space-y-2.5">
          <h2 id="fleet-live-heading" className="text-[10px] font-extrabold uppercase tracking-[.13em] text-primary">Live / latest readings</h2>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Kpi label="Active power" live value={formatNumber(data?.summary.activePowerMW, 1)} unit="MW" detail="Current simulated fleet output" icon={RadioTower} loading={busy} />
            <Kpi label="Reactive power" live value={formatNumber(data?.summary.reactivePowerMvar, 1)} unit="Mvar" detail="Current simulated fleet reactive output" icon={Activity} loading={busy} accent="text-[#00a8e8]" />
            <div className="rounded-xl border border-border bg-card px-4 py-3.5"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><ReadingLabel label="Units running" live /></p><p className="mt-2 font-data text-xl">{data?.summary.runningUnits ?? '—'}<span className="ml-1 text-[10px] text-muted-foreground">/ {data?.summary.totalUnits ?? '—'}</span></p></div>
            {showMultiPlantSections && <div className="rounded-xl border border-border bg-card px-4 py-3.5"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><ReadingLabel label="Operating plants" live /></p><p className="mt-2 font-data text-xl">{data?.countries.reduce((total, item) => total + item.runningPlants, 0) ?? '—'}<span className="ml-1 text-[10px] text-muted-foreground">/ {data?.countries.reduce((total, item) => total + item.plantCount, 0) ?? '—'} sites</span></p></div>}
          </div>
        </section>
        <section data-testid="fleet-period-summary" aria-labelledby="fleet-period-heading" className="space-y-2.5">
          <h2 id="fleet-period-heading" className="text-[10px] font-extrabold uppercase tracking-[.13em] text-muted-foreground">Selected-period readings</h2>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
            <Kpi label="Net generation" period value={formatNumber(data?.summary.generationMWh, 0)} unit="MWh" detail={includesToday ? "Today is simulated through the latest sample" : "Gross generated energy"} icon={Factory} loading={busy} />
            <Kpi label="Grid export" period value={formatNumber(data?.summary.exportMWh, 0)} unit="MWh" detail={includesToday ? "Today is net of simulated auxiliary load" : "Delivered beyond plant auxiliaries"} icon={Download} loading={busy} />
            <Kpi label="Plant factor" period value={formatNumber(data?.summary.plantFactorPct, 1)} unit="%" detail={`${formatNumber(data?.summary.targetAchievementPct, 1)}% of period target`} icon={Gauge} loading={busy} />
            <div className="rounded-xl border border-border bg-card px-4 py-3.5"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><ReadingLabel label="Availability" period /></p><p className="mt-2 font-data text-xl">{formatNumber(data?.summary.availabilityPct)}<span className="ml-1 text-[10px] text-muted-foreground">%</span></p></div>
            <div className="rounded-xl border border-border bg-card px-4 py-3.5"><p className="text-[10px] font-bold uppercase tracking-[.12em] text-muted-foreground"><ReadingLabel label="System alerts" period /></p><p className="mt-2 font-data text-xl">{data?.summary.eventCount ?? '—'}<span className="ml-1 text-[10px] text-muted-foreground">events</span></p></div>
          </div>
        </section>
      </div>}
      {!!data?.summary.unitOutputUnavailablePlantCount && <div role="status" className="rounded-lg border border-amber-400/50 bg-amber-100 px-4 py-3 text-[11px] text-amber-900 dark:bg-amber-950 dark:text-amber-200">Plant-level readings remain available, but simulated unit output is unavailable for {data.summary.unitOutputUnavailablePlantCount} plant{data.summary.unitOutputUnavailablePlantCount === 1 ? '' : 's'} until an illustrative rating profile is configured.</div>}

      {busy && !data ? <LoadingBlocks /> : <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {!singleDayWindow && <ChartCard title="Daily generation & export" eyebrow="Energy · MWh" description="Daily sent-out energy against gross generation" data={trendRows} filename="daily-generation-export.csv">
          {trendRows.length ? <ResponsiveContainer width="100%" height={250}><ComposedChart data={trendRows} margin={{ top: 4, right: 4, left: -17, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={tick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={tick} axisLine={false} tickLine={false} /><Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Area type="monotone" dataKey="generationMWh" name="Generation" stroke={colors.primary} fill={colors.primary} fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} /><Line type="monotone" dataKey="exportMWh" name="Export" stroke={colors.cyan} strokeWidth={2} dot={false} isAnimationActive={false} /></ComposedChart></ResponsiveContainer> : <ChartEmpty /> }
        </ChartCard>}
        {!singleDayWindow && <ChartCard title="Daily active & reactive power" eyebrow="Power · MW / Mvar" description="Historical daily operating output across the selected portfolio" data={trendRows} filename="daily-active-reactive-power.csv">
          {trendRows.length ? <ResponsiveContainer width="100%" height={250}><LineChart data={trendRows} margin={{ top: 4, right: 5, left: -17, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={tick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={tick} axisLine={false} tickLine={false} /><Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Line type="monotone" dataKey="activePowerMW" name="Active power · MW" stroke={colors.primary} strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="reactivePowerMvar" name="Reactive power · Mvar" stroke={colors.sky} strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer> : <ChartEmpty />}
        </ChartCard>}
        <ChartCard title="Monthly output vs target" eyebrow="Target tracking" description="Actual monthly energy and the approved generation plan" data={monthlyRows} filename="monthly-target-comparison.csv">
          {monthlyRows.length ? <ResponsiveContainer width="100%" height={250}><ComposedChart data={monthlyRows} margin={{ top: 4, right: 4, left: -17, bottom: 0 }}><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="month" tick={tick} axisLine={false} tickLine={false} /><YAxis tick={tick} axisLine={false} tickLine={false} /><Tooltip contentStyle={tooltipStyle} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Bar dataKey="generationMWh" name="Generation" fill={colors.bar} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} /><Line type="monotone" dataKey="targetMWh" name="Target" stroke={colors.cyan} strokeWidth={2} dot={false} isAnimationActive={false} /></ComposedChart></ResponsiveContainer> : <ChartEmpty /> }
        </ChartCard>
        {!singleDayWindow && <ChartCard title="Cumulative energy delivered" eyebrow="Portfolio trajectory" description="Running total of generation and export over selected period" data={cumulativeRows} filename="cumulative-generation-export.csv">
          {cumulativeRows.length ? <ResponsiveContainer width="100%" height={250}><AreaChart data={cumulativeRows} margin={{ top: 4, right: 4, left: -17, bottom: 0 }}><defs><linearGradient id="generationFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={colors.sky} stopOpacity={.3} /><stop offset="100%" stopColor={colors.sky} stopOpacity={0} /></linearGradient></defs><CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" /><XAxis dataKey="date" tickFormatter={(date) => formatDate(date)} tick={tick} axisLine={false} tickLine={false} minTickGap={24} /><YAxis tick={tick} axisLine={false} tickLine={false} /><Tooltip contentStyle={tooltipStyle} labelFormatter={(label) => formatDate(String(label), { month: 'long', day: 'numeric', year: 'numeric' })} /><Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} /><Area type="monotone" dataKey="generationMWh" name="Generation" stroke={colors.sky} fill="url(#generationFill)" strokeWidth={2} isAnimationActive={false} /><Line type="monotone" dataKey="exportMWh" name="Export" stroke={colors.cyan} strokeWidth={2} dot={false} isAnimationActive={false} /></AreaChart></ResponsiveContainer> : <ChartEmpty /> }
        </ChartCard>}
        {showMultiPlantSections && <ChartCard title="Generation by plant" eyebrow="Country-separated comparison" description="Tap a plant to inspect its operating profile" data={comparisonRows} filename="plant-generation-comparison.csv">
          {comparisonRows.length ? <div className="space-y-5">{Object.entries(countryPlants).map(([groupName, plants]) => <div key={groupName}><div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-extrabold uppercase tracking-[.13em]">{groupName}</span><span className="text-[10px] text-muted-foreground">{plants?.length ?? 0} assets</span></div><ResponsiveContainer width="100%" height={Math.max(68, (plants?.length ?? 0) * 37)}><BarChart data={plants ?? []} layout="vertical" margin={{ top: 0, right: 8, left: 0, bottom: 0 }}><XAxis type="number" hide /><YAxis type="category" dataKey="name" width={238} tick={(props) => <PlantAxisTick {...props} plants={plants ?? []} />} axisLine={false} tickLine={false} /><Tooltip contentStyle={tooltipStyle} formatter={(value: number) => [`${formatNumber(value, 0)} MWh`, 'Generation']} /><Bar dataKey="generationMWh" name="Generation" fill={colors.bar} radius={[0, 4, 4, 0]} maxBarSize={17} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>)}</div> : <ChartEmpty />}
        </ChartCard>}
      </div>}

      {showMultiPlantSections && <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-4"><div><SectionEyebrow>Sites / operating now</SectionEyebrow><h2 className="text-[14px] font-extrabold">Plant comparison</h2></div><button onClick={() => csvDownload('plant-operating-summary.csv', comparisonRows)} className="icon-button print:hidden" aria-label="Export plant comparison as CSV"><Download size={14} /></button></div>
        <div className="overflow-x-auto">
           <table className="w-full min-w-[850px] text-left text-xs">
            <thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.12em] text-muted-foreground"><tr>{['Plant / country', 'State', 'Units online', 'Net MW', 'Generation MWh', 'Export MWh', 'Plant factor', 'Availability'].map((heading, index) => <th key={heading} className="px-4 py-3 font-bold"><ReadingLabel label={heading} live={[1, 2, 3].includes(index)} period={[4, 5, 6, 7].includes(index)} /></th>)}</tr></thead>
            <tbody className="divide-y divide-border/70">{busy && !data ? Array.from({ length: 5 }, (_, index) => <tr key={index}><td colSpan={8} className="px-4 py-3"><div className="h-5 animate-pulse rounded bg-muted" /></td></tr>) : comparisonRows.map((plant) => <tr key={plant.id} data-testid={`row-plant-${plant.id}`} className="transition-colors hover:bg-muted/40">
              <td className="px-4 py-3"><Link href={`/plant/${plant.id}`} className="group block"><span className="font-bold group-hover:text-primary">{plant.name}<ArrowRight className="ml-1 inline opacity-0 transition-opacity group-hover:opacity-100" size={12} /></span><span className="mt-1 block text-[10px] text-muted-foreground">{plant.country} · {plant.technology} · {formatNumber(plant.capacityMW)} MW</span></Link></td>
               <td className="px-4 py-3"><StatusPill status={plant.status} /></td><td className="px-4 py-3 font-data">{plant.unitOutputAvailable ? `${plant.runningUnits} / ${plant.totalUnits}` : 'Unavailable'}</td><td className="px-4 py-3 font-data">{formatNumber(plant.activePowerMW)}</td><td className="px-4 py-3 font-data">{formatNumber(plant.generationMWh, 0)}</td><td className="px-4 py-3 font-data">{formatNumber(plant.exportMWh, 0)}</td><td className="px-4 py-3 font-data">{formatNumber(plant.plantFactorPct)}%</td><td className="px-4 py-3 font-data">{formatNumber(plant.availabilityPct)}%</td>
            </tr>)}
              {!busy && !comparisonRows.length && <tr><td colSpan={8} className="p-6 text-center text-xs text-muted-foreground">No sites match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>}

      <section>
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border/70 px-5 py-4"><div><SectionEyebrow>Recent activity</SectionEyebrow><h2 className="text-[14px] font-extrabold">Latest events</h2>{selectedPlant && <p className="mt-1 text-[10px] text-muted-foreground">System alerts: {data?.summary.eventCount ?? '—'} in selected period</p>}</div><Link href="/events" className="text-[10px] font-bold text-primary hover:underline">Full event log <ArrowRight className="ml-1 inline" size={12} /></Link></div>
          <div className="divide-y divide-border/70">{busy && !data ? Array.from({ length: 3 }, (_, i) => <div key={i} className="h-[58px] animate-pulse bg-muted/30" />) : latestEvents.slice(0, 5).map((event) => <div key={event.id} className="flex items-start gap-3 px-5 py-3.5"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${event.severity === 'critical' ? 'bg-destructive' : event.severity === 'warning' ? 'bg-[#cd9042]' : 'bg-primary'}`} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-[11px] font-bold">{event.plantName}</span><span className="text-[10px] text-muted-foreground">{event.category}</span></div><p className="mt-1 text-[11px] text-muted-foreground">{event.message}</p></div><time className="whitespace-nowrap text-[10px] text-muted-foreground">{formatDate(event.occurredAt, { month: 'short', day: 'numeric' })}</time></div>)}
          {!busy && !latestEvents.length && <div className="p-8 text-center text-xs text-muted-foreground">No recent events for this period.</div>}</div>
        </div>
      </section>
    </>)}
    <footer className="flex items-center justify-between border-t border-border pt-4 text-[9px] uppercase tracking-[.13em] text-muted-foreground"><span>LTL HOLDINGS · PORTFOLIO INTELLIGENCE</span><span className="flex items-center gap-1.5"><Wind size={12} /> Data window starts 21 Jan 2026</span></footer>
  </div>;
}
