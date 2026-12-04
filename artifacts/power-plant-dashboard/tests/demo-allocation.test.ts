// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

// Independent generator checks: no route aggregation or stored-history oracle.
vi.mock('../../../lib/db/src/index.ts', async () => ({
  ...await import('../../../lib/db/src/schema/index.ts'),
  db: {},
}));
import { buildDailyRow, DEMO_PLANTS, generateUnits } from '../../api-server/src/lib/power-demo-data';
import { getHourlyPowerTrend, getLivePlantState } from '../../api-server/src/lib/power-simulation';
import { allocateWithinLimits } from '../../api-server/src/lib/power-allocation';
import { getIllustrativeUnitRatingsMW } from '../../api-server/src/lib/power-unit-ratings';

// Independent equipment assumptions, not computed from the generator's output.
const expectedRatings: Record<string, number[]> = {
  yugadhanavi: [112.5, 112.5, 75],
  sobadhanavi: [230, 120],
  pawandanavi: Array(12).fill(10 / 12),
  assupiniella: [2, 2],
  belihuloya: [1.1, 1.1],
  'makari-gad': [5, 5],
  'raj-lanka': Array(6).fill(8.7),
  'lakdhanavi-bangla': Array(6).fill(8.7),
  'feni-lanka': Array(7).fill(114 / 7),
};

function cents(value: number) {
  return Math.round(value * 100);
}

describe('simulated power and energy allocation', () => {
  it('keeps plant readings available without inventing per-unit limits', () => {
    const configuredPlant = DEMO_PLANTS.find((item) => item.id === 'yugadhanavi')!;
    const plant = {
      ...configuredPlant,
      id: 'new-plant-without-a-rating-profile',
      createdAt: new Date('2026-01-21T00:00:00Z'),
    } as Parameters<typeof getLivePlantState>[0];
    const at = new Date('2026-02-01T12:17:00Z');
    const live = getLivePlantState(plant, at);

    expect(live.unitOutputAvailable).toBe(false);
    expect(live.units).toEqual([]);
    expect(live.runningUnits).toBeNull();
    expect(live.totalUnits).toBe(plant.unitNames.length);
    expect(live.activePowerMW).toBeGreaterThanOrEqual(0);
    expect(live.activePowerMW).toBeLessThanOrEqual(plant.capacityMW);
    expect(Number.isFinite(live.reactivePowerMvar)).toBe(true);

    const trend = getHourlyPowerTrend(plant, at);
    expect(trend).toHaveLength(60);
    expect(trend.every((point) =>
      Number.isFinite(point.activePowerMW) &&
      point.activePowerMW >= 0 &&
      point.activePowerMW <= plant.capacityMW &&
      Number.isFinite(point.reactivePowerMvar),
    )).toBe(true);
    expect(() => getIllustrativeUnitRatingsMW(plant.id, plant.unitNames, plant.capacityMW))
      .toThrow('Illustrative unit ratings are missing or inconsistent');
  });

  it.each(DEMO_PLANTS)('$name live plant and unit power reconcile through dispatch changes', (seed) => {
    const plant = { ...seed, createdAt: new Date('2026-01-21T00:00:00Z') } as Parameters<typeof getLivePlantState>[0];
    const ratings = expectedRatings[plant.id];
    expect(seed.unitNames.map((name) => seed.unitRatingsMW[name])).toEqual(ratings);
    const statuses = new Set<string>();
    const dispatchSets = new Set<string>();
    for (let day = 1; day <= 28; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const at = new Date(`2026-02-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:17:00Z`);
        const live = getLivePlantState(plant, at);
        statuses.add(live.status);
        const running = live.units.filter((unit) => unit.status === 'running');
        dispatchSets.add(running.map((unit) => unit.name).join(','));
        expect(live.runningUnits).not.toBeNull();
        expect(live.units.reduce((sum, unit) => sum + cents(unit.activePowerMW), 0)).toBe(cents(live.activePowerMW));
        expect(live.units.reduce((sum, unit) => sum + cents(unit.reactivePowerMvar), 0)).toBe(cents(live.reactivePowerMvar));
        expect(running).toHaveLength(live.runningUnits!);
        let runningCapacity = 0;
        for (const [index, unit] of live.units.entries()) {
          const ratedMW = ratings[index];
          expect(Number.isFinite(unit.activePowerMW)).toBe(true);
          expect(unit.activePowerMW).toBeGreaterThanOrEqual(0);
          expect(unit.activePowerMW, `${plant.id}/${at.toISOString()}/${unit.name} MW`).toBeLessThanOrEqual(ratedMW + 1e-8);
          expect(unit.generationMWh, `${plant.id}/${at.toISOString()}/${unit.name} MWh`).toBeLessThanOrEqual(ratedMW * unit.operatingHours + 1e-8);
          if (unit.status === 'running') runningCapacity += ratedMW;
          if (unit.status !== 'running') expect([unit.activePowerMW, unit.generationMWh]).toEqual([0, 0]);
        }
        expect(live.activePowerMW).toBeLessThanOrEqual(runningCapacity + 1e-8);
        expect(live.activePowerMW).toBeLessThanOrEqual(plant.capacityMW);
        if (live.runningUnits === 1) {
          expect(running[0].activePowerMW).toBe(live.activePowerMW);
        }
      }
    }
    expect(statuses.has('running')).toBe(true);
    expect(dispatchSets.size).toBeGreaterThan(1);
    if (plant.id === 'sobadhanavi') {
      expect(dispatchSets.has('GT01')).toBe(true);
      expect(dispatchSets.has('ST')).toBe(true);
    }
    if (['Thermal', 'Engine', 'Mini hydro'].includes(plant.technology)) expect(statuses.has('standby')).toBe(true);
    const at = new Date('2026-02-01T12:17:00Z');
    expect(getLivePlantState(plant, at)).toEqual(getLivePlantState(plant, at));
  });

  it('reconciles live reactive power when fully running, partially dispatched, and all stopped', () => {
    const seed = DEMO_PLANTS.find((item) => item.id === 'yugadhanavi')!;
    const plant = { ...seed, createdAt: new Date('2026-01-21T00:00:00Z') } as Parameters<typeof getLivePlantState>[0];
    const samples: { fullyRunning?: ReturnType<typeof getLivePlantState>; partiallyDispatched?: ReturnType<typeof getLivePlantState>; allStopped?: ReturnType<typeof getLivePlantState> } = {};
    for (let day = 1; day <= 28 && (!samples.fullyRunning || !samples.partiallyDispatched || !samples.allStopped); day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const at = new Date(`2026-02-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:17:00Z`);
        const live = getLivePlantState(plant, at);
        if (live.runningUnits === live.totalUnits) samples.fullyRunning ??= live;
        if (live.runningUnits != null && live.runningUnits > 0 && live.runningUnits < live.totalUnits) samples.partiallyDispatched ??= live;
        if (live.runningUnits === 0) samples.allStopped ??= live;
      }
    }

    expect(samples.fullyRunning).toBeDefined();
    expect(samples.partiallyDispatched).toBeDefined();
    expect(samples.allStopped).toBeDefined();
    for (const sample of [samples.fullyRunning!, samples.partiallyDispatched!]) {
      expect(sample.reactivePowerMvar).toBeGreaterThan(0);
      expect(sample.units.reduce((sum, unit) => sum + cents(unit.reactivePowerMvar), 0)).toBe(cents(sample.reactivePowerMvar));
    }
    expect(samples.partiallyDispatched!.units.filter((unit) => unit.status === 'running')).toHaveLength(samples.partiallyDispatched!.runningUnits!);
    expect(samples.allStopped!.reactivePowerMvar).toBe(0);
    expect(samples.allStopped!.units.every((unit) => unit.reactivePowerMvar === 0)).toBe(true);
  });

  it.each(DEMO_PLANTS)('$name reconciles every generated day at storage precision', (plant) => {
    const ratings = expectedRatings[plant.id];
    expect(plant.unitNames.map((name) => plant.unitRatingsMW[name])).toEqual(ratings);
    expect(ratings.reduce((sum, rating) => sum + rating, 0)).toBeCloseTo(plant.capacityMW, 8);
    let sawPartialDispatch = false;
    let sawReactiveGeneration = false;
    for (const date = new Date('2026-01-21T00:00:00Z'); date.getUTCFullYear() === 2026; date.setUTCDate(date.getUTCDate() + 1)) {
      const day = date.toISOString().slice(0, 10);
      const row = buildDailyRow(plant, day);
      expect(row.units.reduce((sum, unit) => sum + cents(unit.activePowerMW), 0), day).toBe(cents(row.activePowerMW));
      expect(row.units.reduce((sum, unit) => sum + cents(unit.generationMWh), 0), day).toBe(cents(row.generationMWh));
      expect(row.units.reduce((sum, unit) => sum + cents(unit.reactivePowerMvar), 0), day).toBe(cents(row.reactivePowerMvar));
      expect(row.units.filter((unit) => unit.status === 'running')).toHaveLength(row.runningUnits);
      let runningCapacity = 0;
      let dailyCapacity = 0;
      for (const [index, unit] of row.units.entries()) {
        const ratedMW = ratings[index];
        expect(unit.name).toBe(plant.unitNames[index]);
        expect(unit.activePowerMW, `${plant.id}/${day}/${unit.name} MW`).toBeLessThanOrEqual(ratedMW + 1e-8);
        expect(unit.generationMWh, `${plant.id}/${day}/${unit.name} MWh`).toBeLessThanOrEqual(ratedMW * unit.operatingHours + 1e-8);
        expect(unit.generationMWh).toBeLessThanOrEqual(ratedMW * 24 + 1e-8);
        if (unit.status === 'running') runningCapacity += ratedMW;
        dailyCapacity += ratedMW * unit.operatingHours;
        for (const [value, total] of [[unit.activePowerMW, row.activePowerMW], [unit.generationMWh, row.generationMWh], [unit.reactivePowerMvar, row.reactivePowerMvar]]) {
          expect(Number.isFinite(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThanOrEqual(total);
          expect(value).toBeCloseTo(cents(value) / 100, 10);
        }
        if (unit.status !== 'running') {
          expect([unit.activePowerMW, unit.generationMWh, unit.reactivePowerMvar]).toEqual([0, 0, 0]);
        }
      }
      expect(row.activePowerMW).toBeLessThanOrEqual(runningCapacity + 1e-8);
      expect(row.generationMWh).toBeLessThanOrEqual(dailyCapacity + 1e-8);
      if (row.runningUnits > 0 && row.runningUnits < row.units.length) sawPartialDispatch = true;
      if (row.runningUnits > 0 && row.reactivePowerMvar > 0) sawReactiveGeneration = true;
      if (row.runningUnits === 1) {
        expect(row.reactivePowerMvar).toBe(row.units.find((unit) => unit.status === 'running')!.reactivePowerMvar);
      }
      if (row.runningUnits === 0) {
        expect([row.activePowerMW, row.reactivePowerMvar, row.generationMWh, row.exportMWh, row.fuelConsumption]).toEqual([0, 0, 0, 0, 0]);
      }
    }
    expect(sawPartialDispatch).toBe(true);
    expect(sawReactiveGeneration).toBe(true);
  });

  it.each([0, 0.5, 0.999999])('reconciles fractional, tiny and zero totals with random draw %s', (draw) => {
    for (const plant of DEMO_PLANTS) {
      for (const running of [1, plant.unitNames.length - 1, plant.unitNames.length]) {
        for (const [energy, power] of [[0.57, 0.26], [0.01, 0.02], [0, 0], [1.234, 0.126]]) {
          const units = generateUnits(plant, () => draw, energy, running, 12, power);
          expect(units.filter((unit) => unit.status === 'running')).toHaveLength(running);
          expect(units.reduce((sum, unit) => sum + cents(unit.activePowerMW), 0)).toBe(cents(power));
          expect(units.reduce((sum, unit) => sum + cents(unit.generationMWh), 0)).toBe(cents(energy));
          for (const unit of units) {
            expect(unit.activePowerMW).toBeGreaterThanOrEqual(0);
            expect(unit.generationMWh).toBeGreaterThanOrEqual(0);
            if (unit.status !== 'running') expect([unit.activePowerMW, unit.generationMWh]).toEqual([0, 0]);
          }
          if (running === 1) {
            const unit = units.find((item) => item.status === 'running')!;
            expect([cents(unit.generationMWh), cents(unit.activePowerMW)]).toEqual([cents(energy), cents(power)]);
          }
        }
      }
    }
  });

  it('uses the actual selected gas or steam rating, not the average unit size', () => {
    const plant = DEMO_PLANTS.find((item) => item.id === 'sobadhanavi')!;
    for (const [draw, name, ratedMW, hours] of [[0, 'ST', 120, 10.8], [0.5, 'GT01', 230, 11.52]] as const) {
      const energy = Math.floor(ratedMW * hours * 100 + 1e-8) / 100;
      const units = generateUnits(plant, () => draw, energy, 1, 12, ratedMW);
      const unit = units.find((item) => item.status === 'running')!;
      expect([unit.name, unit.activePowerMW, unit.generationMWh, unit.operatingHours]).toEqual([name, ratedMW, energy, hours]);
      expect(() => generateUnits(plant, () => draw, energy, 1, 12, ratedMW + 0.01)).toThrow('rated limits');
      expect(() => generateUnits(plant, () => draw, energy + 0.01, 1, 12, ratedMW)).toThrow('rated limits');
    }
  });

  it('rejects missing, nonpositive or mismatched ratings and invalid hours', () => {
    const plant = DEMO_PLANTS[0];
    for (const unitRatingsMW of [{}, { ...plant.unitRatingsMW, ST: 0 }, { ...plant.unitRatingsMW, ST: NaN }, { ...plant.unitRatingsMW, ST: 76 }]) {
      expect(() => generateUnits({ ...plant, unitRatingsMW }, () => 0.5, 0, 1, 12, 0)).toThrow('Unit ratings');
    }
    for (const hours of [-1, NaN, Infinity]) {
      expect(() => generateUnits(plant, () => 0.5, 0, 1, hours, 0)).toThrow('Operating hours');
    }
    expect(() => generateUnits(plant, () => 0.5, 0.01, 1, 0, 0)).toThrow('rated limits');
  });

  it('keeps rounding residuals within fractional ratings and hour budgets', () => {
    for (const limits of [[10 / 12, 10 / 12, 10 / 12], [0, 0.019, 0.025], [230, 120], [1.1 * 10.81, 1.1 * 23.99]]) {
      const maxCents = limits.reduce((sum, limit) => sum + Math.floor(limit * 100 + 1e-8), 0);
      for (const totalCents of [0, 1, Math.floor(maxCents / 2), maxCents]) {
        const allocated = allocateWithinLimits(totalCents / 100, limits);
        expect(allocated.reduce((sum, share) => sum + cents(share), 0)).toBe(totalCents);
        allocated.forEach((share, index) => {
          expect(share).toBeGreaterThanOrEqual(0);
          expect(share).toBeLessThanOrEqual(limits[index] + 1e-8);
        });
      }
      expect(() => allocateWithinLimits((maxCents + 1) / 100, limits)).toThrow('rated limits');
    }
    expect(allocateWithinLimits(0, [0, 0])).toEqual([0, 0]);
    for (const limit of [-1, NaN, Infinity]) expect(() => allocateWithinLimits(0, [limit])).toThrow('Unit limits');
  });

  it('keeps standby/maintenance and naturally generated sub-hour days at zero', () => {
    for (const draw of [0.5, 0.999]) {
      const units = generateUnits(DEMO_PLANTS[0], () => draw, 0, 0, 24, 0);
      expect(units.every((unit) => unit.status === (draw === 0.5 ? 'standby' : 'maintenance'))).toBe(true);
      expect(units.every((unit) => unit.activePowerMW === 0 && unit.reactivePowerMvar === 0 && unit.generationMWh === 0)).toBe(true);
    }
    // Fixed dates exercise both the former sub-hour/nonzero-energy case and
    // a true full shutdown, rather than accepting a vacuous yearly assertion.
    for (const day of ['2026-02-04', '2026-03-30']) {
      const row = buildDailyRow(DEMO_PLANTS[0], day);
      expect(row.runningUnits).toBe(0);
      expect([row.activePowerMW, row.reactivePowerMvar, row.generationMWh, row.fuelConsumption, row.exportMWh, row.metrics.unitOperatingHours]).toEqual([0, 0, 0, 0, 0, 0]);
    }
  });

  it('is deterministic and explicitly rejects impossible allocations', () => {
    const plant = DEMO_PLANTS[0];
    expect(buildDailyRow(plant, '2026-02-01')).toEqual(buildDailyRow(plant, '2026-02-01'));
    expect(() => generateUnits(plant, () => 0.5, 1, 0, 0, 0)).toThrow('without running units');
    expect(() => generateUnits(plant, () => 0.5, 0, 0, 0, 1)).toThrow('without running units');
    for (const invalid of [-1, 0.5, plant.unitNames.length + 1, NaN]) {
      expect(() => generateUnits(plant, () => 0.5, 0, invalid, 0, 0)).toThrow('Running unit count');
    }
    for (const invalid of [-1, NaN, Infinity]) {
      expect(() => generateUnits(plant, () => 0.5, invalid, 1, 12, 1)).toThrow('finite, nonnegative');
      expect(() => generateUnits(plant, () => 0.5, 1, 1, 12, invalid)).toThrow('finite, nonnegative');
    }
  });
});
