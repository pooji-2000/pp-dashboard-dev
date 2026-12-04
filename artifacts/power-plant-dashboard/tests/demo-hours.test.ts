// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlantDashboard, PortfolioDashboard } from '@workspace/api-client-react';

// Exercise the real generator and response builder without connecting to or
// modifying stored history. Keep real table definitions for query construction.
const database = vi.hoisted(() => ({ select: vi.fn(), insert: vi.fn() }));
vi.mock('../../../lib/db/src/index.ts', async () => ({
  ...await import('../../../lib/db/src/schema/index.ts'),
  db: database,
}));
import {
  buildDailyRow,
  DEMO_DATA_START,
  DEMO_PLANTS,
  generateUnits,
  seedPowerPlantDemoData,
} from '../../api-server/src/lib/power-demo-data';
import router from '../../api-server/src/routes/power-dashboard';
import { getLivePlantState, getSimulatedDailyEnergy } from '../../api-server/src/lib/power-simulation';
import { plantDailyRecordsTable } from '../../../lib/db/src/schema/index';

afterEach(() => vi.useRealTimers());

describe('same-day simulated energy', () => {
  it.each(DEMO_PLANTS)('$name integrates minute readings without counting refreshes twice', (seed) => {
    const plant = { ...seed, createdAt: new Date('2026-01-21T00:00:00Z') };
    const at = new Date('2026-03-15T00:07:30Z');
    let generation = 0;
    let exported = 0;
    let auxiliary = 0;
    for (let minute = 0; minute <= 7; minute++) {
      const sample = getLivePlantState(plant, new Date(`2026-03-15T00:0${minute}:00Z`));
      const hours = minute === 7 ? 30 / 3600 : 1 / 60;
      generation += sample.activePowerMW * hours;
      exported += Math.max(0, sample.activePowerMW - sample.auxiliaryPowerMW) * hours;
      auxiliary += sample.auxiliaryPowerMW * hours;
    }
    const energy = getSimulatedDailyEnergy(plant, at);
    expect(energy.generationMWh).toBeCloseTo(generation, 2);
    expect(energy.exportMWh).toBeCloseTo(exported, 2);
    expect(energy.auxiliaryConsumptionMWh).toBeCloseTo(auxiliary, 2);
    expect(Object.values(energy.unitGenerationMWh).reduce((sum, value) => sum + value, 0))
      .toBeCloseTo(energy.generationMWh, 8);
    expect(getSimulatedDailyEnergy(plant, at)).toEqual(energy);
    getSimulatedDailyEnergy(plant, new Date('2026-03-15T00:08:45Z'));
    expect(getSimulatedDailyEnergy(plant, at)).toEqual(energy);
    expect(getSimulatedDailyEnergy(plant, new Date('2026-03-16T00:00:00Z')).generationMWh).toBe(0);
  });
});

function days(start: string, end: string) {
  const result: string[] = [];
  for (const date = new Date(`${start}T00:00:00Z`); date.toISOString().slice(0, 10) <= end; date.setUTCDate(date.getUTCDate() + 1)) {
    result.push(date.toISOString().slice(0, 10));
  }
  return result;
}

function queryResult(rows: unknown[]) {
  const query = {
    from: vi.fn(() => query),
    where: vi.fn(() => query),
    orderBy: vi.fn(() => query),
    limit: vi.fn(() => query),
    innerJoin: vi.fn(() => query),
    then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows).then(resolve),
  };
  return query;
}

function metric(data: PlantDashboard, key: string) {
  const found = data.metricGroups.flatMap((group) => group.metrics).find((item) => item.key === key);
  expect(found, key).toBeDefined();
  expect(found!.dataMode).toBe('simulated');
  return found!.value!;
}

describe('simulated daily unit clocks', () => {
  it.each(DEMO_PLANTS)('$name: running and stopped units reconcile across a full year', (plant) => {
    const statuses = new Set<string>();
    for (const day of days('2026-01-21', '2026-12-31')) {
      const row = buildDailyRow(plant, day);
      expect(row.units).toHaveLength(plant.unitNames.length);
      expect(row.units.filter((unit) => unit.status === 'running')).toHaveLength(row.runningUnits);
      for (const unit of row.units) {
        statuses.add(unit.status);
        for (const hours of [unit.operatingHours, unit.stoppedHours, unit.synchronizedHours]) {
          expect(Number.isFinite(hours)).toBe(true);
          expect(hours).toBeGreaterThanOrEqual(0);
          expect(hours).toBeLessThanOrEqual(24);
        }
        expect(unit.operatingHours + unit.stoppedHours).toBeCloseTo(24, 8);
        expect(unit.synchronizedHours).toBeLessThanOrEqual(unit.operatingHours);
        if (unit.status !== 'running') {
          expect([unit.operatingHours, unit.stoppedHours, unit.synchronizedHours]).toEqual([0, 24, 0]);
        } else {
          expect(unit.operatingHours).toBeGreaterThan(0);
          if (plant.technology === 'Thermal' || plant.technology === 'Engine') {
            expect(unit.synchronizedHours).toBeGreaterThan(0);
          }
        }
        if (plant.technology === 'Wind' || plant.technology === 'Mini hydro') {
          expect(unit.synchronizedHours).toBe(0);
        }
      }
      expect(row.metrics.unitOperatingHours).toBeCloseTo(row.units.reduce((sum, unit) => sum + unit.operatingHours, 0), 8);
      expect(row.metrics.unitStoppedHours).toBeCloseTo(row.units.reduce((sum, unit) => sum + unit.stoppedHours, 0), 8);
      expect(row.synchronizedHours).toBeCloseTo(row.units.reduce((sum, unit) => sum + unit.synchronizedHours, 0), 8);
      expect(row.metrics.unitOperatingHours + row.metrics.unitStoppedHours).toBeCloseTo(24 * plant.unitNames.length, 8);
    }
    expect(statuses.has('running')).toBe(true);
    expect(statuses.has('standby')).toBe(true);
  });

  it('clamps long running durations to 24 instead of producing negative stopped hours', () => {
    const plant = DEMO_PLANTS[0];
    const units = generateUnits(plant, () => 0.999, 100, plant.unitNames.length, 24, 10);
    for (const unit of units) {
      expect(unit.operatingHours).toBe(24);
      expect(unit.stoppedHours).toBe(0);
      expect(unit.synchronizedHours).toBeLessThanOrEqual(24);
    }
  });

  it('stopped and maintenance units consume the entire day as stopped time', () => {
    for (const draw of [0.5, 0.999]) {
      const units = generateUnits(DEMO_PLANTS[0], () => draw, 0, 0, 24, 0);
      for (const unit of units) {
        expect(unit.status).toBe(draw === 0.5 ? 'standby' : 'maintenance');
        expect([unit.operatingHours, unit.stoppedHours, unit.synchronizedHours]).toEqual([0, 24, 0]);
      }
    }
  });

  it('keeps deterministic dates and refuses pre-boundary history', () => {
    expect(DEMO_DATA_START).toBe('2026-01-21');
    expect(() => buildDailyRow(DEMO_PLANTS[0], '2026-01-20')).toThrow('2026-01-21');
    expect(buildDailyRow(DEMO_PLANTS[0], '2026-01-21')).toEqual(buildDailyRow(DEMO_PLANTS[0], '2026-01-21'));
  });
});

describe('generated hours through the selected-period response', () => {
  // Invoke the actual Express handler with generated database results, including
  // response-schema parsing. Do not substitute formulas for server aggregation.
  const handler = router.stack.find((layer) => layer.route?.path === '/plant-dashboard')!.route!.stack[0].handle;
  const windows = [
    ['2026-01-21', '2026-01-21', 'available'],
    ['2026-01-30', '2026-02-02', 'available'],
    ['2026-02-01', '2026-02-28', 'available'],
    ['2026-01-01', '2026-01-23', 'partial'],
    ['2026-01-01', '2026-12-31', 'partial'],
    ['2026-03-01', '2026-03-02', 'partial'],
    ['2026-01-01', '2026-01-20', 'empty'],
    ['2099-01-01', '2099-01-03', 'empty'],
  ] as const;

  it.each(DEMO_PLANTS)('$name: unit and site hours remain additive for covered days only', async (plant) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));
    for (const [startDate, endDate, status] of windows) {
      const coveredDays = status === 'empty' ? [] : days(
        startDate < '2026-01-21' ? '2026-01-21' : startDate,
        endDate > '2026-03-01' ? '2026-03-01' : endDate,
      );
      const rows = coveredDays.map((day) => buildDailyRow(plant, day));
      database.select.mockReset();
      database.select.mockReturnValueOnce(queryResult([plant]));
      if (rows.length) database.select.mockReturnValueOnce(queryResult(rows));
      database.select.mockReturnValueOnce(queryResult([])); // latest record
      if (rows.length) database.select.mockReturnValueOnce(queryResult([])); // events
      let response: PlantDashboard | undefined;
      await handler(
        { query: { plantId: plant.id, startDate, endDate } } as unknown as Parameters<typeof handler>[0],
        { json: (value: unknown) => { response = JSON.parse(JSON.stringify(value)) as PlantDashboard; } } as Parameters<typeof handler>[1],
        (error: unknown) => { throw error; },
      );
      const data = response!;
      // The response combines live power with selected-period energy/hours.
      // Check the values actually displayed, including renewable kW metrics.
      expect(data.units.reduce((sum, unit) => sum + Math.round(unit.activePowerMW * 100), 0))
        .toBe(Math.round(data.plant.activePowerMW * 100));
      let displayedUnitMW = 0;
      let selectedUnitMWh = 0;
      for (const unit of data.units) {
        const reading = data.metricGroups.flatMap((group) => group.metrics)
          .find((item) => item.key === `${unit.id}-power`)!;
        const valueMW = reading.unit === 'kW' ? reading.value! / 1000 : reading.value!;
        expect(valueMW).toBeCloseTo(unit.activePowerMW, 8);
        displayedUnitMW += valueMW;
        selectedUnitMWh += metric(data, `${unit.id}-generation`);
      }
      expect(displayedUnitMW).toBeCloseTo(data.plant.activePowerMW, 8);
      expect(selectedUnitMWh).toBeCloseTo(data.plant.generationMWh, 2);
      expect(data.demoData).toBe(true);
      expect(data.period.dataStartDate.slice(0, 10)).toBe('2026-01-21');
      expect(data.period.startDate.slice(0, 10)).toBe(startDate);
      expect(data.period.endDate.slice(0, 10)).toBe(endDate);
      expect(data.period.dataStatus).toBe(status);
      if (status !== 'available') expect(data.period.message).toBeTruthy();
      expect(data.dailyTrend.map((day) => day.date.slice(0, 10))).toEqual(coveredDays);
      let operating = 0;
      let stopped = 0;
      let synchronized = 0;
      for (const name of plant.unitNames) {
        const units = rows.flatMap((row) => row.units.filter((unit) => unit.name === name));
        const op = units.reduce((sum, unit) => sum + unit.operatingHours, 0);
        const stop = units.reduce((sum, unit) => sum + unit.stoppedHours, 0);
        const sync = units.reduce((sum, unit) => sum + unit.synchronizedHours, 0);
        const suffix = plant.technology === 'Thermal' ? 'status' : 'hours';
        expect(metric(data, `${plant.id}-${name}-${suffix}`)).toBeCloseTo(suffix === 'status' ? sync : op, 2);
        expect(metric(data, `${plant.id}-${name}-stopped`)).toBeCloseTo(stop, 2);
        expect(op + stop).toBeCloseTo(24 * coveredDays.length, 8);
        expect(sync).toBeLessThanOrEqual(op);
        operating += op;
        stopped += stop;
        synchronized += sync;
      }
      expect(data.dailyTrend.reduce((sum, day) => sum + (day.unitOperatingHours ?? 0), 0)).toBeCloseTo(operating, 2);
      expect(data.dailyTrend.reduce((sum, day) => sum + (day.unitStoppedHours ?? 0), 0)).toBeCloseTo(stopped, 2);
      expect(operating + stopped).toBeCloseTo(24 * coveredDays.length * plant.unitNames.length, 8);
      if (plant.technology === 'Thermal') {
        expect(metric(data, 'synchronized-hours')).toBeCloseTo(synchronized, 2);
      }
      if (plant.technology === 'Engine') {
        expect(metric(data, 'engine-operating-hours')).toBeCloseTo(operating, 2);
        expect(metric(data, 'engine-stopped-hours')).toBeCloseTo(stopped, 2);
      }
    }
  });
});

describe('portfolio coverage with a fixed history-end clock', () => {
  const handler = router.stack.find((layer) => layer.route?.path === '/dashboard')!.route!.stack[0].handle;

  it.each([
    { name: 'calendar year', startDate: '2026-01-01', endDate: '2026-12-31',
      firstDay: '2026-01-21', coveredDayCount: 40 },
    { name: 'partial at history end', startDate: '2026-03-01', endDate: '2026-03-02',
      firstDay: '2026-03-01', coveredDayCount: 1 },
  ])('$name retains strict date, bucket, cumulative and total checks', async ({
    startDate, endDate, firstDay, coveredDayCount,
  }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-01T12:00:00Z'));
    const coveredDays = days(firstDay, '2026-03-01');
    expect(coveredDays).toHaveLength(coveredDayCount);
    const rows = coveredDays.flatMap((day) => DEMO_PLANTS.map((plant) => buildDailyRow(plant, day)));
    database.select.mockReset();
    database.select.mockReturnValueOnce(queryResult([...DEMO_PLANTS]));
    database.select.mockReturnValueOnce(queryResult(rows));
    // One latest-record query per plant, then recent events and uncapped count.
    for (const _plant of DEMO_PLANTS) database.select.mockReturnValueOnce(queryResult([]));
    database.select.mockReturnValueOnce(queryResult([]));
    database.select.mockReturnValueOnce(queryResult([{ value: 0 }]));
    let response: PortfolioDashboard | undefined;
    await handler(
      { query: { startDate, endDate } } as unknown as Parameters<typeof handler>[0],
      { json: (value: unknown) => {
        response = JSON.parse(JSON.stringify(value)) as PortfolioDashboard;
      } } as Parameters<typeof handler>[1],
      (error: unknown) => { throw error; },
    );
    expect(response).toBeDefined();
    const data = response!;
    // Completed days stay database-backed; today's energy follows the same
    // minute samples as live power, even if an old full-day demo row exists.
    const expectedRows = rows.map((row) => row.day === '2026-03-01'
      ? { ...row, ...getSimulatedDailyEnergy({
          ...DEMO_PLANTS.find((plant) => plant.id === row.plantId)!,
          createdAt: new Date('2026-01-21T00:00:00Z'),
        }, new Date()) }
      : row);
    expect(data.period.startDate.slice(0, 10)).toBe(startDate);
    expect(data.period.endDate.slice(0, 10)).toBe(endDate);
    expect(data.period.dataStatus).toBe('partial');
    expect(data.period.message).toContain('2026-03-01');
    expect(data.dailyTrend.map((row) => row.date.slice(0, 10))).toEqual(coveredDays);
    expect(data.cumulativeTrend.map((row) => row.date.slice(0, 10))).toEqual(coveredDays);
    expect(data.monthlyTrend.map((row) => row.month))
      .toEqual([...new Set(coveredDays.map((day) => day.slice(0, 7)))]);
    for (const field of ['generationMWh', 'exportMWh'] as const) {
      const total = expectedRows.reduce((sum, row) => sum + row[field], 0);
      expect(total).toBeGreaterThan(0);
      expect(data.summary[field]).toBeCloseTo(total, 2);
      expect(data.plants.reduce((sum, plant) => sum + plant[field], 0)).toBeCloseTo(total, 2);
      let cumulative = 0;
      for (const [index, day] of coveredDays.entries()) {
        const daily = expectedRows.filter((row) => row.day === day).reduce((sum, row) => sum + row[field], 0);
        expect(data.dailyTrend[index][field]).toBeCloseTo(daily, 2);
        cumulative += data.dailyTrend[index][field];
        expect(data.cumulativeTrend[index][field]).toBeCloseTo(cumulative, 2);
      }
      for (const month of data.monthlyTrend) {
        const monthly = expectedRows.filter((row) => row.day.startsWith(month.month))
          .reduce((sum, row) => sum + row[field], 0);
        expect(month[field]).toBeCloseTo(monthly, 2);
      }
    }
    expect(database.select).toHaveBeenCalledTimes(DEMO_PLANTS.length + 4);
  });
});

describe('safe daily seeding', () => {
  it('inserts only boundary-covered dates and never updates existing daily rows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-22T12:00:00Z'));
    const dailyBatches: ReturnType<typeof buildDailyRow>[][] = [];
    const dailyConflicts = vi.fn();
    const dailyUpdates = vi.fn();
    database.insert.mockImplementation((table) => ({
      values: (rows: ReturnType<typeof buildDailyRow>[]) => {
        if (table === plantDailyRecordsTable) dailyBatches.push(rows);
        return {
          onConflictDoNothing: table === plantDailyRecordsTable ? dailyConflicts : vi.fn(),
          onConflictDoUpdate: table === plantDailyRecordsTable ? dailyUpdates : vi.fn(),
        };
      },
    }));
    database.select.mockReset();
    database.select.mockReturnValue(queryResult([{ value: 0 }]));
    await seedPowerPlantDemoData();
    expect(dailyBatches.flat()).toHaveLength(9 * 2);
    expect(dailyBatches.flat().every((row) => row.source === 'simulated')).toBe(true);
    expect(new Set(dailyBatches.flat().map((row) => row.day))).toEqual(new Set(['2026-01-21', '2026-01-22']));
    expect(dailyConflicts).toHaveBeenCalled();
    expect(dailyUpdates).not.toHaveBeenCalled();
  });
});
