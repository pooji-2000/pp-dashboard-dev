// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { and, desc, eq, gte, inArray, lte, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { PlantEvent, PlantDashboard, PortfolioDashboard } from '@workspace/api-client-react';

// Replace the connection module before importing the route or demo helpers.
// No pool, seed function, running API, or shared database is used.
const database = vi.hoisted(() => ({ select: vi.fn() }));
vi.mock('../../../lib/db/src/index.ts', async () => ({
  ...await import('../../../lib/db/src/schema/index.ts'),
  db: database,
}));
import { DEMO_PLANTS } from '../../api-server/src/lib/power-demo-data';
import router from '../../api-server/src/routes/power-dashboard';
import {
  plantDailyRecordsTable, plantEventsTable, powerPlantsTable,
} from '../../../lib/db/src/schema/index';

const dialect = new PgDialect();
const plants = [DEMO_PLANTS[0], DEMO_PLANTS[1], DEMO_PLANTS[5]];
const [target, neighbor, foreign] = plants;
const period = { startDate: '2026-01-23', endDate: '2026-01-23' };
const start = new Date('2026-01-23T00:00:00.000Z');
const end = new Date('2026-01-23T23:59:59.999Z');
const cutoffTieRanks = new Map([[0, 0], [1, 0], [99, 99], [100, 99], [499, 499], [500, 499]]);

function event(plant: typeof target, index: number, offsetSeconds: number): PlantEvent {
  // ID order deliberately differs from chronology.
  return {
    id: `${plant.id}-event-${1000 - index}`,
    plantId: plant.id,
    plantName: plant.name,
    country: plant.country,
    occurredAt: new Date(Date.parse('2026-01-23T18:00:00Z') - offsetSeconds * 1000).toISOString(),
    severity: index % 2 ? 'warning' : 'info',
    category: 'operations',
    message: `${plant.id} isolated event ${index}`,
    durationHours: index / 10,
    lostEnergyMWh: index,
    status: 'resolved',
  };
}

// 64 events for one plant; equal timestamps inside the result and straddling
// both the 12th and 50th slots. Other-site events are interleaved in time and
// storage order, including a newer event than the target plant's newest one.
const fixtures = Array.from({ length: 64 }, (_, index) => {
  const rank = index === 4 ? 3 : index === 12 ? 11 : index === 50 ? 49 : index;
  return [
    event(target, index, rank * 60),
    event(neighbor, index, index * 60 - 30),
    event(foreign, index, index * 60 - 15),
  ];
}).flat();

const largeEventFixtures = Array.from({ length: 620 }, (_, index) => {
  // Equal timestamps straddle the 1-, 100-, and 500-row cutoffs.
  const rank = cutoffTieRanks.get(index) ?? index;
  return [
    event(target, index + 1000, rank * 60),
    // These rows are newer and interleaved, but must not displace target events.
    event(neighbor, index + 2000, index * 60 - 120),
    event(foreign, index + 3000, index * 60 - 30),
  ];
}).flat();

afterEach(() => vi.useRealTimers());

/**
 * Supply isolated rows while checking the actual Drizzle predicates and order.
 * Unlike a canned, pre-truncated response, the fake applies the route's limit:
 * removing/changing limit, scope, or newest-first order must fail these tests.
 */
function mockDatabase(eligiblePlantIds: string[], reverseStorage: boolean) {
  const stored = reverseStorage ? [...fixtures].reverse() : [...fixtures];
  const eligible = stored.filter((row) => eligiblePlantIds.includes(row.plantId));
  const expectedFilter = dialect.sqlToQuery(and(
    inArray(plantEventsTable.plantId, eligiblePlantIds),
    gte(plantEventsTable.occurredAt, start),
    lte(plantEventsTable.occurredAt, end),
  )!);
  const eventQueries: { count: boolean; limit?: number }[] = [];
  database.select.mockReset();
  database.select.mockImplementation((selection?: Record<string, unknown>) => {
    let table: unknown;
    let condition: SQL | undefined;
    let ordering: SQL[] = [];
    let limit: number | undefined;
    const query = {
      from: (value: unknown) => { table = value; return query; },
      innerJoin: () => query,
      where: (value: SQL) => { condition = value; return query; },
      orderBy: (...value: SQL[]) => { ordering = value; return query; },
      limit: (value: number) => { limit = value; return query; },
      then: (resolve: (rows: unknown[]) => unknown) => {
        let rows: unknown[];
        if (table === powerPlantsTable) {
          if (condition) {
            expect(dialect.sqlToQuery(condition)).toEqual(
              dialect.sqlToQuery(eq(powerPlantsTable.id, target.id)),
            );
            rows = [target];
          } else {
            rows = [...plants];
          }
        } else if (table === plantDailyRecordsTable) {
          rows = []; // Historical energy readings are unrelated to event caps.
        } else {
          expect(table).toBe(plantEventsTable);
          expect(condition).toBeDefined();
          const actualFilter = dialect.sqlToQuery(condition!);
          // IN-list order is immaterial (the catalog sorts plants by name).
          const normalize = (params: unknown[]) => [
            ...params.slice(0, eligiblePlantIds.length).sort(),
            ...params.slice(eligiblePlantIds.length),
          ];
          expect({ ...actualFilter, params: normalize(actualFilter.params) }).toEqual({
            ...expectedFilter, params: normalize(expectedFilter.params),
          });
          const isCount = selection !== undefined && 'value' in selection;
          eventQueries.push({ count: isCount, limit });
          if (isCount) {
            rows = [{ value: eligible.length }];
          } else {
            expect(ordering.map((item) => dialect.sqlToQuery(item))).toEqual([
              dialect.sqlToQuery(desc(plantEventsTable.occurredAt)),
            ]);
            rows = [...eligible]
              .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
              .slice(0, limit);
          }
        }
        return Promise.resolve(rows).then(resolve);
      },
    };
    return query;
  });
  return { eligible, eventQueries };
}

function mockLargeEventsDatabase(reverseStorage: boolean) {
  const stored = reverseStorage ? [...largeEventFixtures].reverse() : [...largeEventFixtures];
  const eligible = stored.filter((row) => row.plantId === target.id);
  const expectedFilter = dialect.sqlToQuery(and(
    inArray(plantEventsTable.plantId, [target.id]),
    gte(plantEventsTable.occurredAt, start),
    lte(plantEventsTable.occurredAt, end),
  )!);
  const eventQueries: { limit?: number }[] = [];
  database.select.mockReset();
  database.select.mockImplementation((selection?: Record<string, unknown>) => {
    let table: unknown;
    let condition: SQL | undefined;
    let ordering: SQL[] = [];
    let limit: number | undefined;
    const query = {
      from: (value: unknown) => { table = value; return query; },
      innerJoin: () => query,
      where: (value: SQL) => { condition = value; return query; },
      orderBy: (...value: SQL[]) => { ordering = value; return query; },
      limit: (value: number) => { limit = value; return query; },
      then: (resolve: (rows: unknown[]) => unknown) => {
        let rows: unknown[];
        if (table === powerPlantsTable) {
          rows = [...plants];
        } else {
          expect(table).toBe(plantEventsTable);
          expect(condition).toBeDefined();
          expect(dialect.sqlToQuery(condition!)).toEqual(expectedFilter);
          expect(selection).not.toHaveProperty('value');
          eventQueries.push({ limit });
          expect(ordering.map((item) => dialect.sqlToQuery(item))).toEqual([
            dialect.sqlToQuery(desc(plantEventsTable.occurredAt)),
          ]);
          rows = [...eligible]
            .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
            .slice(0, limit);
        }
        return Promise.resolve(rows).then(resolve);
      },
    };
    return query;
  });
  return { eligible, eventQueries };
}

function mockEventBoundaryDatabase(
  rows: PlantEvent[],
  expectedStart: Date,
  expectedEnd: Date,
  eligiblePlantIds: string[],
) {
  const expectedFilter = dialect.sqlToQuery(and(
    inArray(plantEventsTable.plantId, eligiblePlantIds),
    gte(plantEventsTable.occurredAt, expectedStart),
    lte(plantEventsTable.occurredAt, expectedEnd),
  )!);
  const eligible = rows.filter((row) => {
    const occurredAt = Date.parse(row.occurredAt);
    return eligiblePlantIds.includes(row.plantId)
      && occurredAt >= expectedStart.getTime()
      && occurredAt <= expectedEnd.getTime();
  });
  database.select.mockReset();
  database.select.mockImplementation((selection?: Record<string, unknown>) => {
    let table: unknown;
    let condition: SQL | undefined;
    let ordering: SQL[] = [];
    let limit: number | undefined;
    const query = {
      from: (value: unknown) => { table = value; return query; },
      innerJoin: () => query,
      where: (value: SQL) => { condition = value; return query; },
      orderBy: (...value: SQL[]) => { ordering = value; return query; },
      limit: (value: number) => { limit = value; return query; },
      then: (resolve: (result: unknown[]) => unknown) => {
        let result: unknown[];
        if (table === powerPlantsTable) {
          if (condition) {
            expect(dialect.sqlToQuery(condition)).toEqual(
              dialect.sqlToQuery(eq(powerPlantsTable.id, target.id)),
            );
            result = [target];
          } else {
            result = [...plants];
          }
        } else if (table === plantDailyRecordsTable) {
          result = [];
        } else {
          expect(table).toBe(plantEventsTable);
          expect(condition).toBeDefined();
          const actualFilter = dialect.sqlToQuery(condition!);
          const normalize = (params: unknown[]) => [
            ...params.slice(0, eligiblePlantIds.length).sort(),
            ...params.slice(eligiblePlantIds.length),
          ];
          expect({ ...actualFilter, params: normalize(actualFilter.params) }).toEqual({
            ...expectedFilter, params: normalize(expectedFilter.params),
          });
          if (selection !== undefined && 'value' in selection) {
            result = [{ value: eligible.length }];
          } else {
            expect(ordering.map((item) => dialect.sqlToQuery(item))).toEqual([
              dialect.sqlToQuery(desc(plantEventsTable.occurredAt)),
            ]);
            result = [...eligible]
              .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt))
              .slice(0, limit);
          }
        }
        return Promise.resolve(result).then(resolve);
      },
    };
    return query;
  });
  return eligible;
}

async function responseFor(endpoint: string, filters: Record<string, string>) {
  const handler = router.stack.find((layer) => layer.route?.path === endpoint)!.route!.stack[0].handle;
  let response: PlantDashboard | PortfolioDashboard | undefined;
  await handler(
    { query: { ...period, ...filters } } as unknown as Parameters<typeof handler>[0],
    { json: (value: unknown) => {
      response = JSON.parse(JSON.stringify(value)) as typeof response;
    } } as Parameters<typeof handler>[1],
    (error: unknown) => { throw error; },
  );
  expect(response).toBeDefined();
  return response!;
}

async function eventsResponseFor(filters: Record<string, string>): Promise<PlantEvent[]> {
  const handler = router.stack.find((layer) => layer.route?.path === '/events')!.route!.stack[0].handle;
  let response: PlantEvent[] | undefined;
  await handler(
    { query: { ...period, plantId: target.id, ...filters } } as unknown as Parameters<typeof handler>[0],
    { json: (value: unknown) => {
      response = JSON.parse(JSON.stringify(value)) as PlantEvent[];
    } } as Parameters<typeof handler>[1],
    (error: unknown) => { throw error; },
  );
  expect(response).toBeDefined();
  return response!;
}

function expectNewestEvents(actual: PlantEvent[], eligible: PlantEvent[], cap: number) {
  expect(eligible.length).toBeGreaterThan(50);
  expect(actual).toHaveLength(cap);
  expect(new Set(actual.map((row) => row.id)).size).toBe(cap);

  const sorted = [...eligible].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const cutoff = Date.parse(sorted[cap - 1].occurredAt);
  const mandatory = eligible.filter((row) => Date.parse(row.occurredAt) > cutoff);
  const tied = eligible.filter((row) => Date.parse(row.occurredAt) === cutoff);
  const returnedIds = new Set(actual.map((row) => row.id));
  // Every strictly newer identity is required, regardless of database tie order.
  for (const row of mandatory) expect(returnedIds.has(row.id), row.id).toBe(true);
  expect(actual.filter((row) => Date.parse(row.occurredAt) === cutoff))
    .toHaveLength(cap - mandatory.length);
  const allowed = new Map([...mandatory, ...tied].map((row) => [row.id, row]));
  for (const [index, row] of actual.entries()) {
    // Check full identity/payload, not just matching timestamps or counts.
    expect(row).toEqual(allowed.get(row.id));
    if (index > 0) {
      expect(Date.parse(actual[index - 1].occurredAt)).toBeGreaterThanOrEqual(Date.parse(row.occurredAt));
    }
  }
}

describe.each([false, true])('embedded events with reversed storage order = %s', (reverseStorage) => {
  const cases: {
    label: string; endpoint: string; cap: number;
    filters: Record<string, string>; ids: string[];
  }[] = [
    { label: 'selected-plant portfolio', endpoint: '/dashboard', cap: 12,
      filters: { plantId: target.id }, ids: [target.id] },
    { label: 'selected-plant detail', endpoint: '/plant-dashboard', cap: 50,
      filters: { plantId: target.id }, ids: [target.id] },
    { label: 'country portfolio', endpoint: '/dashboard', cap: 12,
      filters: { country: target.country }, ids: [target.id, neighbor.id] },
    { label: 'all-plant portfolio', endpoint: '/dashboard', cap: 12,
      filters: {}, ids: plants.map((plant) => plant.id) },
  ];

  it.each(cases)('$label returns the newest $cap identities without leaking other sites', async ({ endpoint, cap, filters, ids }) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-01T12:00:00Z'));
    const { eligible, eventQueries } = mockDatabase(ids, reverseStorage);
    const body = await responseFor(endpoint, filters);
    const events = 'recentEvents' in body ? body.recentEvents : body.events;
    expectNewestEvents(events, eligible, cap);
    expect(eventQueries.filter((query) => !query.count)).toEqual([{ count: false, limit: cap }]);
    if ('recentEvents' in body) {
      // The summary counts ALL matching events, not the embedded 12-row page.
      expect(body.summary.eventCount).toBe(eligible.length);
      expect(eventQueries.filter((query) => query.count)).toEqual([{ count: true, limit: undefined }]);
    }
    if (ids.length === 1) {
      expect(new Set(events.map((row) => row.plantId))).toEqual(new Set([target.id]));
      const cutoff = events.at(-1)!.occurredAt;
      expect(eligible.filter((row) => row.occurredAt === cutoff)).toHaveLength(2);
    } else {
      expect(new Set(events.map((row) => row.plantId))).toEqual(new Set(ids));
    }
  });
});

describe.each([false, true])('/events with reversed storage order = %s', (reverseStorage) => {
  const cases: { label: string; filters: Record<string, string>; cap: number }[] = [
    { label: 'the default limit', filters: {}, cap: 100 },
    { label: 'an explicit limit of one', filters: { limit: '1' }, cap: 1 },
    { label: 'the maximum limit', filters: { limit: '500' }, cap: 500 },
  ];

  it.each(cases)('returns the newest identities for $label without imposing tie ordering', async ({ filters, cap }) => {
    const { eligible, eventQueries } = mockLargeEventsDatabase(reverseStorage);
    expect(eligible).toHaveLength(620);

    const events = await eventsResponseFor(filters);

    expectNewestEvents(events, eligible, cap);
    expect(eventQueries).toEqual([{ limit: cap }]);
    expect(new Set(events.map((row) => row.plantId))).toEqual(new Set([target.id]));
    // The cutoff tie may be returned in either order; no other tied rows may leak in.
    const cutoff = events.at(-1)!.occurredAt;
    const tiedAtCutoff = eligible.filter((row) => row.occurredAt === cutoff);
    const requiredAtCutoff = cap - eligible.filter((row) => row.occurredAt > cutoff).length;
    expect(events.filter((row) => row.occurredAt === cutoff)).toHaveLength(requiredAtCutoff);
    expect(tiedAtCutoff).toHaveLength(2);
  });
});

it('caps embedded events and portfolio counts at today when the requested range extends into tomorrow', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-02-01T12:00:00.000Z'));
  const today = '2026-02-01';
  const range = { startDate: today, endDate: '2026-02-02' };
  const rows = [
    { ...event(target, 101, 0), id: `${target.id}-today-morning`, occurredAt: `${today}T08:00:00.000Z` },
    { ...event(target, 102, 0), id: `${target.id}-today-end`, occurredAt: `${today}T23:59:59.999Z` },
    { ...event(target, 103, 0), id: `${target.id}-tomorrow`, occurredAt: '2026-02-02T00:00:00.000Z' },
  ];
  const expectedStart = new Date(`${today}T00:00:00.000Z`);
  const expectedEnd = new Date(`${today}T23:59:59.999Z`);
  const eligible = mockEventBoundaryDatabase(rows, expectedStart, expectedEnd, [target.id]);
  const expectedIds = eligible.map((row) => row.id).sort();

  const portfolio = await responseFor('/dashboard', { plantId: target.id, ...range }) as PortfolioDashboard;
  expect(portfolio.recentEvents.map((row) => row.id).sort()).toEqual(expectedIds);
  expect(portfolio.recentEvents.map((row) => row.id)).not.toContain(`${target.id}-tomorrow`);
  expect(portfolio.summary.eventCount).toBe(2);

  mockEventBoundaryDatabase(rows, expectedStart, expectedEnd, [target.id]);
  const detail = await responseFor('/plant-dashboard', { plantId: target.id, ...range }) as PlantDashboard;
  expect(detail.events.map((row) => row.id).sort()).toEqual(expectedIds);
  expect(detail.events.map((row) => row.id)).not.toContain(`${target.id}-tomorrow`);
});

it('includes both exact day boundaries and excludes events immediately outside the selected window', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-02-01T12:00:00.000Z'));
  const selectedRange = { startDate: '2026-01-23', endDate: '2026-01-23' };
  const expectedStart = new Date('2026-01-23T00:00:00.000Z');
  const expectedEnd = new Date('2026-01-23T23:59:59.999Z');
  const timestampCases = [
    { suffix: 'before-start', occurredAt: '2026-01-22T23:59:59.999Z', included: false },
    { suffix: 'start-midnight', occurredAt: '2026-01-23T00:00:00.000Z', included: true },
    { suffix: 'end-millisecond', occurredAt: '2026-01-23T23:59:59.999Z', included: true },
    { suffix: 'next-midnight', occurredAt: '2026-01-24T00:00:00.000Z', included: false },
  ] as const;
  const rows = [target, neighbor].flatMap((plant) => timestampCases.map(({ suffix, occurredAt }, index) => ({
    ...event(plant, 200 + index, 0),
    id: `${plant.id}-${suffix}`,
    occurredAt,
  })));
  const expectScopedEvents = (actual: PlantEvent[], plantIds: string[]) => {
    const expectedIds = new Set(plantIds.flatMap((plantId) => timestampCases
      .filter((item) => item.included)
      .map((item) => `${plantId}-${item.suffix}`)));
    const expected = rows
      .filter((row) => expectedIds.has(row.id))
      .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    expect(actual).toEqual(expected);
    expect(actual.map((row) => row.id).sort()).toEqual([...expectedIds].sort());
  };

  const selectedPlantIds = [target.id];
  const selectedEligible = mockEventBoundaryDatabase(rows, expectedStart, expectedEnd, selectedPlantIds);
  const portfolio = await responseFor('/dashboard', {
    plantId: target.id,
    ...selectedRange,
  }) as PortfolioDashboard;
  expectScopedEvents(portfolio.recentEvents, selectedPlantIds);
  expect(portfolio.summary.eventCount).toBe(selectedEligible.length);

  mockEventBoundaryDatabase(rows, expectedStart, expectedEnd, selectedPlantIds);
  const detail = await responseFor('/plant-dashboard', {
    plantId: target.id,
    ...selectedRange,
  }) as PlantDashboard;
  expectScopedEvents(detail.events, selectedPlantIds);

  const countryPlantIds = [target.id, neighbor.id];
  mockEventBoundaryDatabase(rows, expectedStart, expectedEnd, countryPlantIds);
  const countryPortfolio = await responseFor('/dashboard', {
    country: target.country,
    ...selectedRange,
  }) as PortfolioDashboard;
  expectScopedEvents(countryPortfolio.recentEvents, countryPlantIds);
  expect(countryPortfolio.summary.eventCount).toBe(countryPlantIds.length * 2);
});

it('/plant-dashboard returns a clear 404 for a missing plant without reading site data', async () => {
  const unknownPlantId = 'missing-plant';
  const queryTables: unknown[] = [];
  let plantCondition: SQL | undefined;
  database.select.mockReset();
  database.select.mockImplementation(() => {
    let table: unknown;
    let condition: SQL | undefined;
    const query = {
      from: (value: unknown) => { table = value; return query; },
      where: (value: SQL) => { condition = value; return query; },
      limit: () => query,
      then: (resolve: (rows: unknown[]) => unknown) => {
        queryTables.push(table);
        plantCondition = condition;
        return Promise.resolve([]).then(resolve);
      },
    };
    return query;
  });

  const handler = router.stack.find((layer) => layer.route?.path === '/plant-dashboard')!.route!.stack[0].handle;
  let statusCode: number | undefined;
  let responseBody: unknown;
  await handler(
    { query: { ...period, plantId: unknownPlantId } } as unknown as Parameters<typeof handler>[0],
    {
      status: (status: number) => {
        statusCode = status;
        return {
          json: (value: unknown) => { responseBody = value; },
        };
      },
    } as unknown as Parameters<typeof handler>[1],
    (error: unknown) => { throw error; },
  );

  expect(statusCode).toBe(404);
  expect(responseBody).toEqual({ error: 'Plant not found' });
  expect(queryTables).toEqual([powerPlantsTable]);
  expect(dialect.sqlToQuery(plantCondition!)).toEqual(
    dialect.sqlToQuery(eq(powerPlantsTable.id, unknownPlantId)),
  );
});
