import type { ReactNode } from 'react';
import { isPeriodMetric } from '@/components/reading-label';

export type GroupedReadingMetric = {
  key: string;
  label: string;
  value: number | null;
  unit: string;
};

export type GroupedReadingCategory = {
  name: string;
  metrics: GroupedReadingMetric[];
};

export function MetricGroupSections({
  groups,
  renderMetric,
  testIdPrefix,
  gridClassName = 'grid grid-cols-2 gap-2 lg:grid-cols-3 2xl:grid-cols-4',
}: {
  groups: GroupedReadingCategory[];
  renderMetric: (metric: GroupedReadingMetric, groupName: string) => ReactNode;
  testIdPrefix: string;
  gridClassName?: string;
}) {
  return <div className="space-y-4">
    {groups.map((group, groupIndex) => {
      const liveMetrics = group.metrics.filter((metric) => !isPeriodMetric(metric.key));
      const periodMetrics = group.metrics.filter((metric) => isPeriodMetric(metric.key));

      return <section key={group.name} data-testid={`${testIdPrefix}-${groupIndex}`} className="space-y-3">
        <h3 className="text-[10px] font-extrabold uppercase tracking-[.12em] text-muted-foreground">{group.name}</h3>
        {liveMetrics.length > 0 && <div data-testid={`${testIdPrefix}-${groupIndex}-live`} className="space-y-2">
          <h4 className="text-[10px] font-bold text-primary">Live / latest readings</h4>
          <div className={gridClassName}>{liveMetrics.map((metric) => renderMetric(metric, group.name))}</div>
        </div>}
        {periodMetrics.length > 0 && <div data-testid={`${testIdPrefix}-${groupIndex}-period`} className="space-y-2">
          <h4 className="text-[10px] font-bold text-muted-foreground">Selected-period readings</h4>
          <div className={gridClassName}>{periodMetrics.map((metric) => renderMetric(metric, group.name))}</div>
        </div>}
      </section>;
    })}
  </div>;
}
