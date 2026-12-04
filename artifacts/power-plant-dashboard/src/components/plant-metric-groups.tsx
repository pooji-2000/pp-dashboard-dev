import { formatNumber } from '@/lib/dashboard';
import { isLatestMetric, isLiveMetric, isLivePrefixMetric, isPeriodMetric, ReadingLabel } from '@/components/reading-label';
import { MetricGroupSections } from '@/components/metric-group-sections';
import { isHiddenPlantMetric } from '@/lib/condition-metrics';

type PlantMetric = {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  category: string;
};

type PlantMetricGroup = {
  name: string;
  metrics: PlantMetric[];
};

type PlantUnitReading = {
  id: string;
  name: string;
  type: string;
  status: string;
  activePowerMW: number;
  reactivePowerMvar: number;
  availabilityPct: number;
};

export function PlantMetricGroups({
  groups,
  units,
  technology,
  loading = false,
}: {
  groups: PlantMetricGroup[];
  units: PlantUnitReading[];
  technology: string;
  loading?: boolean;
}) {
  const unitMetricMap = new Map(groups.flatMap((group) => group.metrics).map((metric) => [metric.key, metric]));
  const isWindOrHydro = /wind|hydro/i.test(technology);
  const hoursLabel = technology.toLowerCase() === 'thermal' ? 'Sync h' : 'Operating h';
  const siteMetrics = groups.map((group) => ({
    ...group,
    metrics: group.metrics.filter((metric) =>
      !units.some((unit) => metric.key.startsWith(`${unit.id}-`))
      && !isHiddenPlantMetric(metric.key)
      && !(metric.key === 'turbines-running' && unitMetricMap.has('units-running-now'))
      && !(metric.key === 'turbines-available' && unitMetricMap.has('units-available'))),
  })).filter((group) => group.metrics.length > 0);

  return <section data-testid="selected-plant-telemetry" className="space-y-3 rounded-xl border border-border bg-card p-4 sm:p-5">
    <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border/70 pb-3">
      <div>
        <p className="text-[10px] font-extrabold uppercase tracking-[.13em] text-primary">Plant-specific telemetry · simulated</p>
        <h2 className="mt-1 text-[14px] font-extrabold">Live readings and selected-period data</h2>
        <p className="mt-1 text-[10px] text-muted-foreground">Each category shows live or latest readings first, followed by values for the selected dates. No SCADA / PLC is connected.</p>
      </div>
    </div>

    {loading && !groups.length ? <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <div key={index} className="h-16 animate-pulse rounded-lg bg-muted/50" />)}</div> : <>
      <MetricGroupSections
        groups={siteMetrics}
        testIdPrefix="plant-metric-group"
        renderMetric={(metric) => <div key={metric.key} data-testid={`plant-metric-${metric.key}`} className="min-w-0 rounded-lg border border-border/70 bg-muted/25 px-3 py-2.5">
          <p className="text-[10px] font-semibold text-muted-foreground" title={metric.label}><ReadingLabel label={metric.label} live={isLiveMetric(metric.key)} livePrefix={isLivePrefixMetric(metric.key)} period={isPeriodMetric(metric.key)} latest={isLatestMetric(metric.key)} /></p>
          <p className="mt-1.5 font-data text-[17px] leading-none">{formatNumber(metric.value, 2)}<span className="ml-1 text-[9px] font-semibold text-muted-foreground">{metric.unit}</span></p>
        </div>}
      />

      {!!units.length && <div className="space-y-2">
        <div>
          <h3 className="text-[10px] font-extrabold uppercase tracking-[.12em] text-muted-foreground">Unit readings</h3>
          <p className="mt-1 text-[10px] text-muted-foreground">Live unit status and measurements are separated from energy and operating totals for the selected dates.</p>
          <p className="mt-1 text-[10px] text-muted-foreground">Per-unit limits are illustrative simulator assumptions, not verified equipment nameplates. Installed plant capacity is shown separately.</p>
        </div>
        <div className="space-y-3">
          <div>
            <h4 className="mb-2 text-[10px] font-bold text-primary">Live readings</h4>
            <div className="overflow-x-auto rounded-lg border border-border/70">
              <table data-testid="unit-readings-live-table" className="w-full min-w-[480px] text-left text-[10px]">
                <thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.08em] text-muted-foreground">
                  <tr>{['Unit', 'Status', `Active · ${isWindOrHydro ? 'kW' : 'MW'}`, `Reactive · ${isWindOrHydro ? 'kVar' : 'Mvar'}`, 'Available · %'].map((label, index) => <th key={label} className="whitespace-nowrap px-3 py-2.5"><ReadingLabel label={label} live={index > 0} /></th>)}</tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {units.map((unit) => <tr key={unit.id} data-testid={`plant-telemetry-unit-live-${unit.id}`}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold">{unit.name}<span className="mt-0.5 block font-normal text-muted-foreground">{unit.type}</span></td>
                    <td className="whitespace-nowrap px-3 py-2.5"><span className="rounded-full bg-primary/10 px-2 py-1 font-bold text-primary">{unit.status}</span></td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unit.activePowerMW * (isWindOrHydro ? 1000 : 1), 2)}</td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unit.reactivePowerMvar * (isWindOrHydro ? 1000 : 1), 2)}</td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unit.availabilityPct, 1)}%</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h4 className="mb-2 text-[10px] font-bold text-muted-foreground">Selected-period readings</h4>
            <div className="overflow-x-auto rounded-lg border border-border/70">
              <table data-testid="unit-readings-period-table" className="w-full min-w-[420px] text-left text-[10px]">
                <thead className="bg-muted/50 text-[9px] font-bold uppercase tracking-[.08em] text-muted-foreground">
                  <tr>{['Unit', 'Generation · MWh', `${hoursLabel} · h`, 'Stopped · h'].map((label, index) => <th key={label} className="whitespace-nowrap px-3 py-2.5"><ReadingLabel label={label} period={index > 0} /></th>)}</tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {units.map((unit) => <tr key={unit.id} data-testid={`plant-telemetry-unit-period-${unit.id}`}>
                    <td className="whitespace-nowrap px-3 py-2.5 font-bold">{unit.name}<span className="mt-0.5 block font-normal text-muted-foreground">{unit.type}</span></td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-generation`)?.value, 2)}</td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-${hoursLabel === 'Sync h' ? 'status' : 'hours'}`)?.value, 1)}</td>
                    <td className="px-3 py-2.5 font-data">{formatNumber(unitMetricMap.get(`${unit.id}-stopped`)?.value, 1)}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>}
      {!siteMetrics.length && !units.length && !loading && <p className="py-5 text-center text-xs text-muted-foreground">Plant-specific telemetry is not available for this selection.</p>}
    </>}
  </section>;
}
