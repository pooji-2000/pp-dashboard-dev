import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartCard, ChartEmpty } from '@/components/chart-card';
import { formatDate } from '@/lib/dashboard';

const activeTint = '#075dff';
const reactiveTint = '#00a8e8';
const chartTooltip = { border: '1px solid hsl(var(--border))', borderRadius: 10, background: 'hsl(var(--card))', color: 'hsl(var(--foreground))', fontSize: 11 };
const axisTick = { fontSize: 10, fill: '#647b9e' };

export type UnitPowerTrendPoint = {
  timestamp: string;
  units: {
    id: string;
    name: string;
    type: string;
    activePowerMW: number;
    reactivePowerMvar: number;
  }[];
};

type TurbinePowerPoint = {
  date: string;
  activePowerMW: number;
  reactivePowerMvar: number;
};

function aggregateDailyUnitPower(trend: UnitPowerTrendPoint[], unitId: string): TurbinePowerPoint[] {
  const daily = new Map<string, { activePowerTotal: number; reactivePowerTotal: number; samples: number }>();
  for (const point of trend) {
    const unit = point.units.find((entry) => entry.id === unitId);
    if (!unit) continue;
    const date = point.timestamp.slice(0, 10);
    const day = daily.get(date) ?? { activePowerTotal: 0, reactivePowerTotal: 0, samples: 0 };
    day.activePowerTotal += unit.activePowerMW;
    day.reactivePowerTotal += unit.reactivePowerMvar;
    day.samples += 1;
    daily.set(date, day);
  }
  return [...daily.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, day]) => ({
      date,
      activePowerMW: Math.round((day.activePowerTotal / day.samples) * 100) / 100,
      reactivePowerMvar: Math.round((day.reactivePowerTotal / day.samples) * 100) / 100,
    }));
}

function TurbinePowerChart({ plantId, name, type, readings }: {
  plantId: string;
  name: string;
  type: string;
  readings: TurbinePowerPoint[];
}) {
  return <div data-testid={`unit-power-chart-${name.toLowerCase()}`}>
    <ChartCard
      title={`Daily active & reactive power · ${name}`}
      eyebrow={`${type} · daily average · last 7 days`}
      description="Daily active and reactive averages from simulated 30-minute samples."
      data={readings}
      filename={`${plantId}-${name.toLowerCase()}-daily-active-reactive-power.csv`}
    >
      {readings.length ? <ResponsiveContainer width="100%" height={250}>
        <LineChart data={readings} margin={{ top: 8, right: 8, left: -12, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
          <XAxis dataKey="date" tickFormatter={(value) => formatDate(String(value), { month: 'short', day: 'numeric' })} tick={axisTick} axisLine={false} tickLine={false} minTickGap={24} />
          <YAxis yAxisId="active" tick={axisTick} axisLine={false} tickLine={false} />
          <YAxis yAxisId="reactive" orientation="right" tick={axisTick} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={chartTooltip} labelFormatter={(value) => formatDate(String(value), { month: 'long', day: 'numeric', year: 'numeric' })} />
          <Legend iconType="circle" wrapperStyle={{ fontSize: 10, paddingTop: 12 }} />
          <Line yAxisId="active" type="monotone" dataKey="activePowerMW" name="Active power · MW" stroke={activeTint} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line yAxisId="reactive" type="monotone" dataKey="reactivePowerMvar" name="Reactive power · Mvar" stroke={reactiveTint} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer> : <ChartEmpty />}
    </ChartCard>
  </div>;
}

export function UnitPowerCharts({ plantId, trend }: { plantId: string; trend: UnitPowerTrendPoint[] }) {
  const units = (trend[0]?.units ?? [])
    .filter((unit) => /gas turbine|steam turbine/i.test(unit.type) || /^(?:GT\d+|ST)$/i.test(unit.name))
    .sort((left, right) => {
      const turbineOrder = (name: string) => {
        const gasTurbine = name.match(/^GT0*(\d+)$/i);
        if (gasTurbine) return [0, Number(gasTurbine[1])];
        if (/^ST$/i.test(name)) return [1, 0];
        return [2, 0];
      };
      const [leftGroup, leftNumber] = turbineOrder(left.name);
      const [rightGroup, rightNumber] = turbineOrder(right.name);
      return leftGroup - rightGroup || leftNumber - rightNumber || left.name.localeCompare(right.name);
    })
    .map((unit) => ({ ...unit, readings: aggregateDailyUnitPower(trend, unit.id) }));

  if (!units.length) return <p className="rounded-lg border border-dashed border-border p-5 text-center text-xs text-muted-foreground">No turbine power readings are available.</p>;

  return <div data-testid="unit-power-charts" className="grid grid-cols-1 gap-4">
    {units.map((unit) => <section key={unit.id} data-testid={`unit-power-group-${unit.name.toLowerCase()}`} className="space-y-2">
      <TurbinePowerChart plantId={plantId} name={unit.name} type={unit.type} readings={unit.readings} />
    </section>)}
  </div>;
}
