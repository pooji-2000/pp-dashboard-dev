// @vitest-environment node
import { beforeAll, describe, expect, it } from 'vitest';
import type { PlantDashboard, Plant, PlantEvent, PortfolioDashboard } from '@workspace/api-client-react';
import { commonMetrics, plantRequirements } from './plant-requirements';

const baseUrl = process.env.POWER_DASHBOARD_TEST_URL ?? 'http://localhost:80';
// Fixed, fully seeded window, not a moving "today" that could hide lost history.
const period = { startDate: '2026-01-21', endDate: '2026-01-23' };

describe('user-confirmed installed capacities', () => {
  it.each(plantRequirements)('$name: list and selected-plant readings report $capacityMW MW', async (plant) => {
    const plants = await getJson<Plant[]>('plants');
    expect(plants.find((item) => item.id === plant.id)?.capacityMW).toBe(plant.capacityMW);
    const detail = await getJson<PlantDashboard>('plant-dashboard', { ...period, plantId: plant.id });
    expect(detail.plant.capacityMW).toBe(plant.capacityMW);
  });
});

describe('Bangladesh plant fuel types', () => {
  it('lists HFO for the Bangladesh plants and no diesel labels', async () => {
    const plants = await getJson<Plant[]>('plants');
    const bangladeshPlants = plants.filter((plant) => plant.country === 'Bangladesh');

    expect(bangladeshPlants).toHaveLength(3);
    expect(bangladeshPlants.every((plant) => /HFO/i.test(plant.fuelType))).toBe(true);
    expect(bangladeshPlants.some((plant) => /diesel/i.test(plant.fuelType))).toBe(false);

    for (const plant of bangladeshPlants.filter((entry) => entry.fuelType === 'HFO')) {
      const detail = await getJson<PlantDashboard>('plant-dashboard', { ...period, plantId: plant.id });
      const metricLabels = detail.metricGroups.flatMap((group) => group.metrics.map((metric) => metric.label));
      expect(metricLabels).toContain('HFO consumption');
      expect(metricLabels).toContain('Usable HFO stock');
    }
  });
});

async function getResponse(
  path: string,
  params: Record<string, string> | URLSearchParams = {},
): Promise<Response> {
  const url = new URL(`/api/${path}`, baseUrl);
  url.search = new URLSearchParams(params).toString();
  return fetch(url, { signal: AbortSignal.timeout(15_000) });
}

async function getJson<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const response = await getResponse(path, params);
  expect(response.ok, `${response.url} returned ${response.status}; start the seeded API workflow`).toBe(true);
  return response.json() as Promise<T>;
}

const invalidDates = [
  { label: 'missing', value: undefined },
  { label: 'empty', value: '' },
  { label: 'arbitrary text', value: 'not-a-date' },
  { label: 'unpadded month', value: '2026-1-21' },
  { label: 'unpadded day', value: '2026-01-1' },
  { label: 'timestamp instead of date', value: '2026-01-21T00:00:00.000Z' },
  { label: 'surrounding whitespace', value: ' 2026-01-21 ' },
  { label: 'out-of-range month', value: '2026-13-01' },
  { label: 'zero month', value: '2026-00-21' },
  { label: 'out-of-range day', value: '2026-01-32' },
  { label: 'zero day', value: '2026-01-00' },
  { label: 'day rolled into next month', value: '2026-04-31' },
  { label: 'non-leap February 29', value: '2026-02-29' },
  { label: 'impossible leap-year day', value: '2028-02-30' },
];

describe.each(['dashboard', 'plant-dashboard', 'events'])('%s date validation through the read-only HTTP API', (endpoint) => {
  const filters = { plantId: plantRequirements[0].id };

  it.each(
    (['startDate', 'endDate'] as const).flatMap((field) => [
      { field, label: 'different repeated dates', values: field === 'startDate' ? ['2026-01-21', '2026-01-22'] : ['2026-01-22', '2026-01-23'] },
      { field, label: 'identical repeated dates', values: field === 'startDate' ? ['2026-01-21', '2026-01-21'] : ['2026-01-23', '2026-01-23'] },
    ]),
  )('rejects $label for $field with a JSON 400 naming the field', async ({ field, values }) => {
    const params = new URLSearchParams({ ...filters, ...period });
    params.delete(field);
    for (const value of values) params.append(field, value);

    const response = await getResponse(endpoint, params);
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json();
    expect(typeof body.error).toBe('string');
    expect(body.error).toContain(field);
    expect(body.error).toMatch(/invalid|date/i);
  });

  it.each(invalidDates.flatMap((invalid) =>
    (['startDate', 'endDate'] as const).map((field) => ({ ...invalid, field })),
  ))('rejects $label $field with a clear JSON 400', async ({ field, value }) => {
    const params: Record<string, string> = { ...filters, ...period };
    if (value === undefined) delete params[field];
    else params[field] = value;
    const response = await getResponse(endpoint, params);
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json();
    expect(typeof body.error).toBe('string');
    expect(body.error).toContain(field);
    expect(body.error).toMatch(/invalid|date/i);
    expect(body.error).not.toMatch(/RangeError|Invalid time value|at parseDate/);
  });

  it('rejects both missing dates with errors for both fields', async () => {
    const response = await getResponse(endpoint, filters);
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain('startDate');
    expect(body.error).toContain('endDate');
  });

  it('rejects reversed dates with an actionable JSON 400', async () => {
    const response = await getResponse(endpoint, {
      ...filters, startDate: period.endDate, endDate: period.startDate,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'startDate must be on or before endDate' });
  });

  it.each([
    { startDate: '2026-01-22', endDate: '2026-01-22' },
    period,
    { startDate: '2024-02-29', endDate: '2024-02-29' },
    { startDate: '2028-02-29', endDate: '2028-02-29' },
  ])('accepts valid inclusive dates $startDate–$endDate', async (selected) => {
    const response = await getResponse(endpoint, { ...filters, ...selected });
    expect(response.status).toBe(200);
    const body = await response.json();
    if (endpoint === 'events') {
      expect(Array.isArray(body)).toBe(true);
    } else {
      expect(body.period.startDate.slice(0, 10)).toBe(selected.startDate);
      expect(body.period.endDate.slice(0, 10)).toBe(selected.endDate);
      expect(body.dailyTrend.map((row: { date: string }) => row.date.slice(0, 10)))
        .toEqual(coveredDates(selected.startDate, selected.endDate));
      expect(body.period.dataStatus).toBe(coveredDates(selected.startDate, selected.endDate).length ? 'available' : 'empty');
    }
  });
});

describe('non-date filter validation through the read-only HTTP API', () => {
  const countries = ['Sri Lanka', 'Nepal', 'Bangladesh'];
  const severities = ['critical', 'warning', 'info'];
  // This fixed seeded window contains events, so limit checks cannot pass on an empty array.
  const eventPeriod = { startDate: '2026-01-25', endDate: '2026-01-29' };

  async function expectFilterError(
    response: Response,
    field: string,
    explanation: RegExp,
  ): Promise<void> {
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json();
    expect(typeof body.error).toBe('string');
    expect(body.error).toContain(field);
    expect(body.error).toMatch(explanation);
    expect(body.error).not.toMatch(/RangeError|TypeError|Internal Server Error|at parseDate/);
  }

  describe.each(['plants', 'dashboard', 'events'])('%s country filter', (endpoint) => {
    const params = endpoint === 'plants' ? {} : period;

    it.each(['Atlantis', 'sri lanka', ''])('rejects unsupported country "%s" with a clear JSON 400', async (country) => {
      await expectFilterError(
        await getResponse(endpoint, { ...params, country }),
        'country',
        /Sri Lanka.*Nepal.*Bangladesh/,
      );
    });

    it.each(countries)('accepts supported country %s', async (country) => {
      const response = await getResponse(endpoint, { ...params, country });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('application/json');
      const body = await response.json();
      if (endpoint === 'dashboard') {
        expect(Array.isArray(body.plants)).toBe(true);
        expect(body.plants.length).toBeGreaterThan(0);
      } else {
        expect(Array.isArray(body)).toBe(true);
        if (endpoint === 'plants') expect(body.length).toBeGreaterThan(0);
      }
    });
  });

  it.each(['urgent', 'Critical', ''])('rejects unsupported event severity "%s" with a clear JSON 400', async (severity) => {
    await expectFilterError(
      await getResponse('events', { ...eventPeriod, severity }),
      'severity',
      /critical.*warning.*info/,
    );
  });

  it.each(severities)('accepts supported event severity %s', async (severity) => {
    const response = await getResponse('events', { ...eventPeriod, severity });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const events: PlantEvent[] = await response.json();
    expect(Array.isArray(events)).toBe(true);
    for (const event of events) expect(event.severity).toBe(severity);
  });

  it.each([
    { field: 'severity', values: ['critical', 'warning'], explanation: /critical.*warning.*info/ },
    { field: 'country', values: ['Sri Lanka', 'Nepal'], explanation: /Sri Lanka.*Nepal.*Bangladesh/ },
    {
      field: 'plantId',
      values: [plantRequirements[0].id, plantRequirements[1].id],
      explanation: /string|scalar|single|repeat|duplicate|array/i,
    },
    { field: 'limit', values: ['1', '3'], explanation: /number/i },
  ])('rejects repeated event $field values with a clear JSON 400', async ({ field, values, explanation }) => {
    const params = new URLSearchParams(eventPeriod);
    for (const value of values) params.append(field, value);
    // Guard against accidentally collapsing duplicates in the request helper.
    expect(params.getAll(field)).toEqual(values);
    await expectFilterError(await getResponse('events', params), field, explanation);
  });

  it.each([
    { limit: 'not-a-number', explanation: /number/i },
    { limit: 'NaN', explanation: /number/i },
    { limit: 'Infinity', explanation: /number/i },
    { limit: '1.5', explanation: /int/i },
    { limit: '', explanation: /(?:>=|greater than or equal to)\s*1/ },
    { limit: '-1', explanation: /(?:>=|greater than or equal to)\s*1/ },
    { limit: '0', explanation: /(?:>=|greater than or equal to)\s*1/ },
    { limit: '501', explanation: /(?:<=|less than or equal to)\s*500/ },
  ])('rejects invalid event limit "$limit" with a clear JSON 400', async ({ limit, explanation }) => {
    await expectFilterError(
      await getResponse('events', { ...eventPeriod, limit }),
      'limit',
      explanation,
    );
  });

  it.each(['1', '500'])('accepts inclusive event limit boundary %s', async (limit) => {
    const response = await getResponse('events', { ...eventPeriod, limit });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const events: PlantEvent[] = await response.json();
    expect(Array.isArray(events)).toBe(true);
    expect(events.length).toBeGreaterThan(0);
    expect(events.length).toBeLessThanOrEqual(Number(limit));
    if (limit === '1') expect(events).toHaveLength(1);
  });
});

describe('event filter isolation through the read-only HTTP API', () => {
  // Fixed seeded history, with room below the cap so the baseline is not truncated.
  const query = { startDate: '2026-01-21', endDate: '2026-06-30', limit: '500' };
  const countries = ['Sri Lanka', 'Nepal', 'Bangladesh'];
  let baseline: PlantEvent[];
  const eventIds = (events: PlantEvent[]) => events.map((event) => event.id).sort();

  beforeAll(async () => {
    baseline = await getJson<PlantEvent[]>('events', query);
    expect(Array.isArray(baseline)).toBe(true);
    expect(baseline.length, 'seeded events are required for meaningful isolation checks').toBeGreaterThan(0);
    expect(baseline.length, 'baseline must fit below the result limit').toBeLessThan(Number(query.limit));
    expect(new Set(baseline.map((event) => event.id)).size).toBe(baseline.length);
    expect(new Set(baseline.map((event) => event.plantId)).size).toBeGreaterThan(1);
    expect(new Set(baseline.map((event) => event.country)).size).toBeGreaterThan(1);
    // Same-country siblings make plant-only leakage observable as well.
    expect(countries.some((country) =>
      new Set(baseline.filter((event) => event.country === country).map((event) => event.plantId)).size > 1,
    )).toBe(true);
    for (const event of baseline) {
      const plant = plantRequirements.find((plant) => plant.id === event.plantId);
      expect(plant, `unknown seeded event plant ${event.plantId}`).toBeDefined();
      expect(event.country).toBe(plant!.country);
      expect(event.occurredAt.slice(0, 10) >= query.startDate).toBe(true);
      expect(event.occurredAt.slice(0, 10) <= query.endDate).toBe(true);
    }
  });

  it.each(plantRequirements)('$name: plant-only and matching country filters return exactly its events', async (plant) => {
    const expected = baseline.filter((event) => event.plantId === plant.id);
    const [byPlant, combined] = await Promise.all([
      getJson<PlantEvent[]>('events', { ...query, plantId: plant.id }),
      getJson<PlantEvent[]>('events', { ...query, plantId: plant.id, country: plant.country }),
    ]);
    for (const events of [byPlant, combined]) {
      expect(eventIds(events)).toEqual(eventIds(expected));
      for (const event of events) {
        expect(event.plantId).toBe(plant.id);
        expect(event.country).toBe(plant.country);
      }
    }
  });

  it.each(countries)('%s: country-only filtering returns exactly its plants’ events', async (country) => {
    const plantIds = plantRequirements.filter((plant) => plant.country === country).map((plant) => plant.id);
    // Derive membership from the independent plant checklist, not the response's country label.
    const expected = baseline.filter((event) => plantIds.includes(event.plantId));
    const events = await getJson<PlantEvent[]>('events', { ...query, country });
    expect(eventIds(events)).toEqual(eventIds(expected));
    for (const event of events) {
      expect(event.country).toBe(country);
      expect(plantIds).toContain(event.plantId);
    }
  });

  it.each(plantRequirements.flatMap((plant) =>
    countries.filter((country) => country !== plant.country).map((country) => ({
      plantId: plant.id, country,
    })),
  ))('$plantId with nonmatching country $country returns no events', async (filters) => {
    expect(await getJson<PlantEvent[]>('events', { ...query, ...filters })).toEqual([]);
  });

  it.each([{}, ...countries.map((country) => ({ country }))])(
    'an unknown plant never falls back to other sites (%j)',
    async (filters) => {
      const plantId = 'nonexistent-event-filter-site';
      expect(plantRequirements.some((plant) => plant.id === plantId)).toBe(false);
      expect(await getJson<PlantEvent[]>('events', { ...query, ...filters, plantId })).toEqual([]);
    },
  );

  describe.each(['critical', 'warning', 'info'])('%s severity combined with site filters', (severity) => {
    type Scope = { plantId?: string; country?: string };
    const plantScopes = plantRequirements.map((plant) => ({ plantId: plant.id }));
    const countryScopes = countries.map((country) => ({ country }));
    const scopes: Scope[] = [
      {},
      ...plantScopes,
      ...countryScopes,
      ...plantRequirements.map((plant) => ({ plantId: plant.id, country: plant.country })),
      ...plantRequirements.flatMap((plant) =>
        countries.filter((country) => country !== plant.country).map((country) => ({
          plantId: plant.id, country,
        })),
      ),
      { plantId: 'nonexistent-event-filter-site' },
      ...countries.map((country) => ({ plantId: 'nonexistent-event-filter-site', country })),
    ];

    function scopedEvents(filters: Scope): PlantEvent[] {
      // Country membership comes from the independent plant checklist, not an API label.
      const siteIds = plantRequirements.filter((plant) =>
        (!filters.plantId || plant.id === filters.plantId) &&
        (!filters.country || plant.country === filters.country),
      ).map((plant) => plant.id);
      return baseline.filter((event) => siteIds.includes(event.plantId));
    }

    it('has nonempty matches and fixtures that distinguish filtering before limiting', () => {
      expect(baseline.some((event) => event.severity === severity)).toBe(true);
      for (const family of [plantScopes, countryScopes]) {
        expect(family.some((filters) =>
          scopedEvents(filters).some((event) => event.severity === severity),
        ), 'each site-filter family must exercise matching events').toBe(true);
        expect(family.some((filters) =>
          !scopedEvents(filters).some((event) => event.severity === severity),
        ), 'each site-filter family must exercise no-match combinations').toBe(true);
        expect(family.some((filters) => {
          const scoped = scopedEvents(filters).sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
          const matches = scoped.filter((event) => event.severity === severity);
          // At least one requested match must be strictly older than the
          // unfiltered cutoff, so limiting before severity demonstrably loses it.
          return matches.length > 0 && [1, 3].some((limit) =>
            Date.parse(matches[Math.min(limit, matches.length) - 1].occurredAt) <
            Date.parse(scoped[Math.min(limit, scoped.length) - 1].occurredAt),
          );
        }), 'seeded history must expose severity filtering after the limit').toBe(true);
      }
    });

    it.each(scopes)('returns exactly the independently filtered IDs for %j', async (filters) => {
      const expected = scopedEvents(filters).filter((event) => event.severity === severity);
      const events = await getJson<PlantEvent[]>('events', { ...query, ...filters, severity });
      expect(eventIds(events)).toEqual(eventIds(expected));
    });

    it.each(scopes)('small limits return the newest matching events for %j', async (filters) => {
      const expected = scopedEvents(filters).filter((event) => event.severity === severity);
      const byId = new Map(expected.map((event) => [event.id, event]));
      const timestamps = expected.map((event) => Date.parse(event.occurredAt)).sort((a, b) => b - a);
      for (const limit of [1, 3]) {
        const events = await getJson<PlantEvent[]>('events', {
          ...query, ...filters, severity, limit: String(limit),
        });
        expect(events).toHaveLength(Math.min(limit, expected.length));
        expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
        for (const event of events) {
          expect(byId.get(event.id), 'limited results must belong to the independently filtered baseline')
            .toEqual(event);
        }
        // Compare timestamp ranks, not ID order: SQL promises newest-first but
        // may choose any IDs tied at the cutoff (or reorder equal timestamps).
        expect(events.map((event) => Date.parse(event.occurredAt))).toEqual(timestamps.slice(0, limit));
        if (events.length) {
          const cutoff = timestamps[events.length - 1];
          const returnedIds = new Set(events.map((event) => event.id));
          for (const event of expected.filter((event) => Date.parse(event.occurredAt) > cutoff)) {
            expect(returnedIds.has(event.id), 'all events strictly newer than the cutoff are required').toBe(true);
          }
        }
      }
    });
  });
});

describe('embedded dashboard event isolation through the read-only HTTP API', () => {
  const selected = { startDate: '2026-01-21', endDate: '2026-06-30' };
  const countries = ['Sri Lanka', 'Nepal', 'Bangladesh'];
  // These are separate endpoint contracts, not the /events default limit (100).
  const portfolioLimit = 12;
  const plantLimit = 50;
  let baseline: PlantEvent[];

  beforeAll(async () => {
    baseline = await getJson<PlantEvent[]>('events', { ...selected, limit: '500' });
    expect(baseline.length, 'seeded history must exercise the portfolio cap').toBeGreaterThan(portfolioLimit);
    expect(baseline.length, 'the independent scope baseline must not be truncated').toBeLessThan(500);
    expect(new Set(baseline.map((event) => event.id)).size).toBe(baseline.length);
    expect(new Set(baseline.map((event) => event.country)).size).toBeGreaterThan(1);
    expect(countries.some((country) =>
      new Set(baseline.filter((event) => event.country === country).map((event) => event.plantId)).size > 1,
    ), 'same-country sites are required to expose plant-filter leakage').toBe(true);
    for (const event of baseline) {
      const plant = plantRequirements.find((plant) => plant.id === event.plantId);
      expect(plant, `unknown event site ${event.plantId}`).toBeDefined();
      expect(event.country).toBe(plant!.country);
    }
  });

  function expectScopedEvents(
    embedded: PlantEvent[],
    listed: PlantEvent[],
    filters: { plantId?: string; country?: string },
    limit: number,
    range = selected,
  ) {
    const sites = plantRequirements.filter((plant) =>
      (!filters.plantId || plant.id === filters.plantId) &&
      (!filters.country || plant.country === filters.country),
    );
    const siteIds = sites.map((plant) => plant.id);
    const scopedBaseline = baseline.filter((event) =>
      siteIds.includes(event.plantId) &&
      event.occurredAt.slice(0, 10) >= range.startDate &&
      event.occurredAt.slice(0, 10) <= range.endDate,
    );
    expect(embedded).toEqual(listed);
    expect(embedded).toHaveLength(Math.min(scopedBaseline.length, limit));
    expect(embedded.length).toBeLessThanOrEqual(limit);
    expect(new Set(embedded.map((event) => event.id)).size).toBe(embedded.length);
    expect(embedded.map((event) => Date.parse(event.occurredAt))).toEqual(
      scopedBaseline.map((event) => Date.parse(event.occurredAt)).sort((a, b) => b - a).slice(0, limit),
    );
    if (scopedBaseline.length <= limit) {
      expect(embedded.map((event) => event.id).sort()).toEqual(scopedBaseline.map((event) => event.id).sort());
    }
    for (const [index, event] of embedded.entries()) {
      expect(siteIds).toContain(event.plantId);
      expect(event.country).toBe(sites.find((plant) => plant.id === event.plantId)!.country);
      expect(event).toEqual(scopedBaseline.find((candidate) => candidate.id === event.id));
      expect(event.occurredAt.slice(0, 10) >= range.startDate).toBe(true);
      expect(event.occurredAt.slice(0, 10) <= range.endDate).toBe(true);
      if (index > 0) {
        expect(Date.parse(embedded[index - 1].occurredAt)).toBeGreaterThanOrEqual(Date.parse(event.occurredAt));
      }
    }
  }

  async function expectPortfolioEvents(filters: { plantId?: string; country?: string }, range = selected) {
    const [dashboard, events] = await Promise.all([
      getJson<PortfolioDashboard>('dashboard', { ...range, ...filters }),
      getJson<PlantEvent[]>('events', { ...range, ...filters, limit: String(portfolioLimit) }),
    ]);
    expectScopedEvents(dashboard.recentEvents, events, filters, portfolioLimit, range);
    return dashboard.recentEvents;
  }

  it('all plants: recentEvents matches /events with the portfolio cap of 12', async () => {
    expect(await expectPortfolioEvents({})).toHaveLength(portfolioLimit);
  });

  it.each(plantRequirements)('$name: plant-only recentEvents and detail events stay on the selected site', async (plant) => {
    const filters = { plantId: plant.id };
    const [detail, events] = await Promise.all([
      getJson<PlantDashboard>('plant-dashboard', { ...selected, ...filters }),
      getJson<PlantEvent[]>('events', { ...selected, ...filters, limit: String(plantLimit) }),
      expectPortfolioEvents(filters),
    ]);
    // Plant details require plantId and do not support a country query filter.
    expect(detail.plant.id).toBe(plant.id);
    expectScopedEvents(detail.events, events, filters, plantLimit);
  });

  it.each(countries)('%s: country-only recentEvents contains only that country’s sites', async (country) => {
    await expectPortfolioEvents({ country });
  });

  it.each(plantRequirements)('$name: matching plant and country recentEvents stays on the selected site', async (plant) => {
    await expectPortfolioEvents({ plantId: plant.id, country: plant.country });
  });

  it.each(plantRequirements.flatMap((plant) =>
    countries.filter((country) => country !== plant.country).map((country) => ({
      plantId: plant.id, country,
    })),
  ))('$plantId with conflicting country $country has no recentEvents', async (filters) => {
    expect(await expectPortfolioEvents(filters)).toEqual([]);
  });

  describe.each([
    { name: 'single seeded day', startDate: '2026-01-25', endDate: '2026-01-25', eventDays: ['2026-01-25'] },
    { name: 'inclusive boundary days', startDate: '2026-01-25', endDate: '2026-01-29', eventDays: ['2026-01-25', '2026-01-29'] },
    { name: 'partial at history start', startDate: '2026-01-01', endDate: '2026-01-29', eventDays: ['2026-01-25', '2026-01-29'] },
    { name: 'empty before history', startDate: '2026-01-01', endDate: '2026-01-20', eventDays: [] },
    { name: 'empty future', startDate: '2099-01-01', endDate: '2099-01-03', eventDays: [] },
  ])('$name embedded event dates', ({ startDate, endDate, eventDays }) => {
    const range = { startDate, endDate };

    it('portfolio events match /events and retain seeded inclusive boundaries or are explicitly empty', async () => {
      const events = await expectPortfolioEvents({}, range);
      if (!eventDays.length) {
        expect(events).toEqual([]);
      } else {
        for (const day of eventDays) {
          expect(events.some((event) => event.occurredAt.slice(0, 10) === day), `missing seeded boundary ${day}`).toBe(true);
        }
        expect(events.some((event) =>
          event.occurredAt.slice(0, 10) === endDate && event.occurredAt.slice(11, 19) > '00:00:00',
        ), 'the end date includes events after midnight').toBe(true);
      }
    });

    it.each(countries)('%s: country-only portfolio events match the selected dates', async (country) => {
      await expectPortfolioEvents({ country }, range);
    });

    it.each(plantRequirements)('$name: both dashboards match /events for the selected dates and plant', async (plant) => {
      const filters = { plantId: plant.id };
      const [detail, events] = await Promise.all([
        getJson<PlantDashboard>('plant-dashboard', { ...range, ...filters }),
        getJson<PlantEvent[]>('events', { ...range, ...filters, limit: String(plantLimit) }),
        expectPortfolioEvents(filters, range),
        expectPortfolioEvents({ ...filters, country: plant.country }, range),
      ]);
      // Country filters apply to the portfolio only; plant details require plantId.
      expect(detail.plant.id).toBe(plant.id);
      expectScopedEvents(detail.events, events, filters, plantLimit, range);
      if (!eventDays.length) expect(detail.events).toEqual([]);
    });
  });
});

describe('documented plant readings through the real HTTP API', () => {
  it('lists all nine documented plants and their complete unit inventories', async () => {
    const plants = await getJson<Plant[]>('plants');
    expect(plants.map((plant) => plant.id).sort()).toEqual(plantRequirements.map((plant) => plant.id).sort());
    for (const required of plantRequirements) {
      const plant = plants.find((item) => item.id === required.id)!;
      expect(plant.technology, required.id).toBe(required.technology);
      expect(plant.units, required.id).toEqual(required.units);
    }
  });

  it.each(plantRequirements)('section $section: $name exposes required site and unit readings', async (required) => {
    const data = await getJson<PlantDashboard>('plant-dashboard', { ...period, plantId: required.id });
    expect(data.plant.id).toBe(required.id);
    expect(data.plant.technology).toBe(required.technology);
    expect(data.demoData).toBe(true);
    expect(data.period.dataStatus, 'seed history must be present, not an empty zero-filled response').toBe('available');
    expect(data.dailyTrend).toHaveLength(3);
    expect(data.plant.generationMWh).toBeGreaterThan(0);
    expect(Number.isFinite(new Date(data.plant.lastUpdated).getTime())).toBe(true);
    expect(Number.isFinite(data.plant.dataAgeMinutes)).toBe(true);

    const allMetrics = data.metricGroups.flatMap((group) => group.metrics);
    const metrics = new Map(allMetrics.map((metric) => [metric.key, metric]));
    expect(metrics.size, 'metric keys must be unique').toBe(allMetrics.length);
    const checkMetric = (key: string, unit: string) => {
      const metric = metrics.get(key);
      expect(metric, `${required.id}: missing documented metric ${key}`).toBeDefined();
      expect(metric!.unit, `${required.id}/${key}: wrong unit`).toBe(unit);
      expect(typeof metric!.value, `${required.id}/${key}: reading must not be null or text`).toBe('number');
      expect(Number.isFinite(metric!.value), `${required.id}/${key}: non-finite reading`).toBe(true);
      expect(metric!.dataMode).toBe('simulated');
      expect(Number.isFinite(new Date(metric!.updatedAt).getTime())).toBe(true);
    };
    for (const [key, unit] of Object.entries({ ...commonMetrics, ...required.site })) checkMetric(key, unit);
    expect(data.units.map((unit) => unit.name)).toEqual(required.units);
    expect(new Set(data.units.map((unit) => unit.id)).size).toBe(required.units.length);
    for (const unit of data.units) {
      expect(unit.id).toBe(`${required.id}-${unit.name}`);
      expect(['running', 'standby', 'maintenance', 'offline']).toContain(unit.status);
      for (const field of ['activePowerMW', 'reactivePowerMvar', 'generationMWh', 'operatingHours', 'synchronizedHours', 'availabilityPct', 'temperatureC', 'vibration', 'lubePressureBar'] as const) {
        expect(Number.isFinite(unit[field]), `${required.id}/${unit.name}: missing ${field}`).toBe(true);
      }
      for (const [suffix, metricUnit] of Object.entries(required.unit)) checkMetric(`${unit.id}-${suffix}`, metricUnit);
      // A unit can legitimately be stopped for this entire historical window.
      expect(metrics.get(`${unit.id}-generation`)!.value, `${unit.name}: negative selected-period energy`).toBeGreaterThanOrEqual(0);
      const scale = /wind|hydro/i.test(required.technology) ? 1000 : 1;
      expect(metrics.get(`${unit.id}-power`)!.value).toBeCloseTo(unit.activePowerMW * scale, 1);
      expect(metrics.get(`${unit.id}-reactive`)!.value).toBeCloseTo(unit.reactivePowerMvar * scale, 1);
    }
    expect(
      data.units.reduce((sum, unit) => sum + metrics.get(`${unit.id}-generation`)!.value!, 0),
      `${required.id}: unit energy must not silently disappear for the whole site`,
    ).toBeGreaterThan(0);
  });
});

// Independent arithmetic, not imports from the server's aggregation or seed generator.
// Daily observations are the read-only baseline; period totals must be additive.
const historyStart = '2026-01-21';
// Used only for the API's current coverage boundary, not to require newly seeded
// rows every day. Historical aggregation requests below end in a fixed window.
const today = new Date().toISOString().slice(0, 10);
function dates(start: string, end: string) {
  const result: string[] = [];
  for (let day = new Date(`${start}T00:00:00Z`); day.toISOString().slice(0, 10) <= end; day.setUTCDate(day.getUTCDate() + 1)) {
    result.push(day.toISOString().slice(0, 10));
  }
  return result;
}
function coveredDates(start: string, end: string) {
  return dates(start, end).filter((day) => day >= historyStart && day <= today);
}
function targetForDays(monthlyTarget: number, days: string[]) {
  return days.reduce((sum, day) => {
    const date = new Date(`${day}T00:00:00Z`);
    const daysInMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    return sum + monthlyTarget / daysInMonth;
  }, 0);
}
function metricValue(data: PlantDashboard, key: string): number {
  const metric = data.metricGroups.flatMap((group) => group.metrics).find((item) => item.key === key);
  expect(metric, `${data.plant.id}: missing ${key}`).toBeDefined();
  expect(typeof metric!.value, `${data.plant.id}/${key}`).toBe('number');
  return metric!.value!;
}
const windows = [
  { name: 'daily', startDate: '2026-01-22', endDate: '2026-01-22' },
  { name: 'full February', startDate: '2026-02-01', endDate: '2026-02-28' },
  { name: 'fixed year-to-date', startDate: '2026-01-01', endDate: '2026-06-30' },
  { name: 'custom across month boundary', startDate: '2026-01-30', endDate: '2026-02-02' },
  { name: 'partial at history start', startDate: '2026-01-01', endDate: '2026-01-23' },
  { name: 'empty before history', startDate: '2026-01-01', endDate: '2026-01-20' },
  // Moving end-boundary behavior is tested with a frozen clock and isolated
  // rows in demo-hours.test.ts, rather than requiring writes to shared history.
  { name: 'fixed late historical month', startDate: '2026-06-01', endDate: '2026-06-30' },
  { name: 'empty after history', startDate: '2099-01-01', endDate: '2099-01-03' },
];

describe('event date ranges through the read-only HTTP API', () => {
  it.each(windows)('$name: returns only events on covered inclusive days', async ({ startDate, endDate }) => {
    const events = await getJson<PlantEvent[]>('events', { startDate, endDate, limit: '500' });
    const days = coveredDates(startDate, endDate);
    if (!days.length) expect(events).toEqual([]);
    for (const event of events) {
      expect(days).toContain(event.occurredAt.slice(0, 10));
    }
  });

  it('includes both endpoint days, including events after midnight on the end date', async () => {
    // Deterministic seeded events occur on these endpoints, unlike the energy fixture.
    const eventPeriod = { startDate: '2026-01-25', endDate: '2026-01-29' };
    const byDay = await Promise.all(dates(eventPeriod.startDate, eventPeriod.endDate)
      .map((day) => getJson<PlantEvent[]>('events', { startDate: day, endDate: day, limit: '500' })));
    expect(byDay[0].length).toBeGreaterThan(0);
    const lastDay = byDay[byDay.length - 1];
    expect(lastDay.some((event) => event.occurredAt.slice(11, 19) > '00:00:00')).toBe(true);
    const together = await getJson<PlantEvent[]>('events', { ...eventPeriod, limit: '500' });
    expect(together.length).toBeLessThan(500);
    expect(together.map((event) => event.id).sort()).toEqual(byDay.flat().map((event) => event.id).sort());
  });
});

describe('simulated energy for today through the read-only HTTP API', () => {
  it('keeps live plant power, selected-day energy, and chart totals on the same simulated timeline', async () => {
    const selected = { startDate: today, endDate: today };
    const plantId = 'yugadhanavi';
    const [detail, portfolio] = await Promise.all([
      getJson<PlantDashboard>('plant-dashboard', { ...selected, plantId }),
      getJson<PortfolioDashboard>('dashboard', { ...selected, plantId }),
    ]);
    const daily = detail.dailyTrend.find((row) => row.date.slice(0, 10) === today);
    const portfolioPlant = portfolio.plants.find((plant) => plant.id === plantId);
    const elapsedHours = Math.max(
      0,
      (Date.now() - Date.parse(`${today}T00:00:00.000Z`)) / 3_600_000,
    );
    const expectedPlantFactor = (detail.plant.generationMWh / (detail.plant.capacityMW * elapsedHours)) * 100;

    expect(daily, 'today should include the simulated energy row').toBeDefined();
    expect(portfolioPlant).toBeDefined();
    expect(detail.plant.generationMWh).toBeCloseTo(daily!.generationMWh, 2);
    expect(detail.plant.exportMWh).toBeCloseTo(daily!.exportMWh, 2);
    expect(metricValue(detail, 'generation-period')).toBeCloseTo(detail.plant.generationMWh, 2);
    expect(metricValue(detail, 'export-period')).toBeCloseTo(detail.plant.exportMWh, 2);
    expect(metricValue(detail, 'generation-today')).toBeCloseTo(detail.plant.generationMWh, 2);
    expect(detail.plant.exportMWh).toBeLessThanOrEqual(detail.plant.generationMWh);
    expect(detail.plant.plantFactorPct).toBeCloseTo(expectedPlantFactor, 1);
    expect(metricValue(detail, 'plant-factor')).toBeCloseTo(expectedPlantFactor, 1);
    const unitAvailability = detail.units.reduce((sum, unit) => sum + unit.availabilityPct, 0) / detail.units.length;
    expect(detail.plant.availabilityPct).toBeGreaterThan(0);
    expect(detail.plant.availabilityPct).toBeCloseTo(unitAvailability, 1);
    expect(metricValue(detail, 'availability')).toBeCloseTo(unitAvailability, 1);

    expect(portfolio.summary.generationMWh).toBeCloseTo(portfolioPlant!.generationMWh, 2);
    expect(portfolio.summary.exportMWh).toBeCloseTo(portfolioPlant!.exportMWh, 2);
    expect(portfolioPlant!.plantFactorPct).toBeCloseTo(expectedPlantFactor, 1);
    expect(portfolio.summary.plantFactorPct).toBeCloseTo(expectedPlantFactor, 1);
    expect(portfolioPlant!.availabilityPct).toBeCloseTo(unitAvailability, 1);
    expect(portfolio.summary.availabilityPct).toBeCloseTo(unitAvailability, 1);
    expect(portfolio.dailyTrend.find((row) => row.date.slice(0, 10) === today)?.generationMWh)
      .toBeCloseTo(portfolio.summary.generationMWh, 2);
    expect(portfolio.dailyTrend.find((row) => row.date.slice(0, 10) === today)?.exportMWh)
      .toBeCloseTo(portfolio.summary.exportMWh, 2);
  });
});

describe('selected-period aggregation through the read-only HTTP API', () => {
  it.each(windows)('$name: portfolio totals, monthly buckets, cumulative totals and coverage', async ({ startDate, endDate }) => {
    const [data, plants] = await Promise.all([
      getJson<PortfolioDashboard>('dashboard', { startDate, endDate }),
      getJson<Plant[]>('plants'),
    ]);
    const days = coveredDates(startDate, endDate);
    const status = days.length === 0 ? 'empty' : days.length === dates(startDate, endDate).length ? 'available' : 'partial';
    expect(data.period.dataStartDate.slice(0, 10)).toBe(historyStart);
    expect(data.period.startDate.slice(0, 10)).toBe(startDate);
    expect(data.period.endDate.slice(0, 10)).toBe(endDate);
    expect(data.period.dataStatus).toBe(status);
    if (status !== 'available') expect(data.period.message).toBeTruthy();
    expect(data.dailyTrend.map((row) => row.date.slice(0, 10))).toEqual(days);
    const sum = (field: 'generationMWh' | 'exportMWh' | 'auxiliaryConsumptionMWh' | 'gridImportMWh') =>
      data.dailyTrend.reduce((total, row) => total + row[field], 0);
    for (const field of ['generationMWh', 'exportMWh', 'auxiliaryConsumptionMWh', 'gridImportMWh'] as const) {
      expect(data.summary[field], field).toBeCloseTo(sum(field), 2);
    }
    const capacity = plants.reduce((sum, plant) => sum + plant.capacityMW, 0);
    const monthlyTarget = plants.reduce((sum, plant) => sum + plant.monthlyTargetMWh, 0);
    for (const row of data.dailyTrend) {
      expect(row.targetMWh).toBeCloseTo(targetForDays(monthlyTarget, [row.date.slice(0, 10)]), 2);
    }
    expect(data.summary.monthlyTargetMWh).toBeCloseTo(targetForDays(monthlyTarget, days), 2);
    expect(data.summary.plantFactorPct).toBeCloseTo(days.length ? sum('generationMWh') / (capacity * days.length * 24) * 100 : 0, 2);
    const months = [...new Set(days.map((day) => day.slice(0, 7)))];
    expect(data.monthlyTrend.map((row) => row.month)).toEqual(months);
    for (const monthly of data.monthlyTrend) {
      const daily = data.dailyTrend.filter((row) => row.date.startsWith(monthly.month));
      const generation = daily.reduce((sum, row) => sum + row.generationMWh, 0);
      expect(monthly.generationMWh).toBeCloseTo(generation, 2);
      expect(monthly.exportMWh).toBeCloseTo(daily.reduce((sum, row) => sum + row.exportMWh, 0), 2);
      expect(monthly.targetMWh).toBeCloseTo(targetForDays(monthlyTarget, days.filter((day) => day.startsWith(monthly.month))), 2);
      expect(monthly.plantFactorPct).toBeCloseTo(generation / (capacity * daily.length * 24) * 100, 2);
    }
    expect(data.cumulativeTrend.map((row) => row.date)).toEqual(data.dailyTrend.map((row) => row.date));
    let generation = 0;
    let exported = 0;
    data.cumulativeTrend.forEach((row, index) => {
      generation += data.dailyTrend[index].generationMWh;
      exported += data.dailyTrend[index].exportMWh;
      expect(row.generationMWh).toBeCloseTo(generation, 2);
      expect(row.exportMWh).toBeCloseTo(exported, 2);
    });
    for (const field of ['generationMWh', 'exportMWh'] as const) {
      expect(data.plants.reduce((sum, plant) => sum + plant[field], 0)).toBeCloseTo(data.summary[field], 2);
      expect(data.countries.reduce((sum, country) => sum + country[field], 0)).toBeCloseTo(data.summary[field], 2);
    }
    const achieved = data.plants.reduce((sum, plant) => sum + (plant.id === 'makari-gad' ? plant.generationMWh : plant.exportMWh), 0);
    const target = targetForDays(monthlyTarget, days);
    expect(data.summary.targetAchievementPct).toBeCloseTo(target ? achieved / target * 100 : 0, 1);
    for (const country of data.countries) {
      const sites = plants.filter((plant) => plant.country === country.country);
      const countryTarget = targetForDays(sites.reduce((sum, plant) => sum + plant.monthlyTargetMWh, 0), days);
      const countryAchieved = data.plants.filter((plant) => plant.country === country.country)
        .reduce((sum, plant) => sum + (plant.id === 'makari-gad' ? plant.generationMWh : plant.exportMWh), 0);
      expect(country.targetAchievementPct).toBeCloseTo(countryTarget ? countryAchieved / countryTarget * 100 : 0, 1);
    }
    if (days.length) expect(data.summary.generationMWh, 'history must be seeded').toBeGreaterThan(0);
  });

  it.each(plantRequirements.flatMap((required) => [
    { ...required, startDate: period.startDate, endDate: period.endDate },
    { ...required, startDate: '2026-01-31', endDate: '2026-02-02' },
  ]))('$name ($startDate–$endDate): period energy, unit hours, factor and the documented target basis', async (required) => {
    const query = { plantId: required.id };
    const selected = { startDate: required.startDate, endDate: required.endDate };
    const days = dates(selected.startDate, selected.endDate);
    const [data, portfolio, plants, ...daily] = await Promise.all([
      getJson<PlantDashboard>('plant-dashboard', { ...query, ...selected }),
      getJson<PortfolioDashboard>('dashboard', { ...query, ...selected }),
      getJson<Plant[]>('plants'),
      ...days.map((day) => getJson<PlantDashboard>('plant-dashboard', { ...query, startDate: day, endDate: day })),
    ]);
    const plant = plants.find((plant) => plant.id === required.id)!;
    const target = targetForDays(plant.monthlyTargetMWh, days);
    const generation = daily.reduce((sum, day) => sum + day.plant.generationMWh, 0);
    const exported = daily.reduce((sum, day) => sum + day.plant.exportMWh, 0);
    const factor = generation / (plant.capacityMW * days.length * 24) * 100;
    const achievement = (required.id === 'makari-gad' ? generation : exported) / target * 100;
    expect(data.plant.generationMWh).toBeCloseTo(generation, 2);
    expect(data.plant.exportMWh).toBeCloseTo(exported, 2);
    expect(metricValue(data, 'generation-period')).toBeCloseTo(generation, 2);
    expect(metricValue(data, 'export-period')).toBeCloseTo(exported, 2);
    for (const [key, field] of [['auxiliary-energy', 'auxiliaryConsumptionMWh'], ['grid-import', 'gridImportMWh']] as const) {
      const total = daily.reduce((sum, day) => sum + day.current[field], 0);
      expect(data.current[field]).toBeCloseTo(total, 2);
      expect(metricValue(data, key)).toBeCloseTo(total, 2);
    }
    expect(data.plant.plantFactorPct).toBeCloseTo(factor, 2);
    expect(metricValue(data, 'plant-factor')).toBeCloseTo(factor, 2);
    expect(data.plant.monthlyTargetMWh).toBeCloseTo(target, 2);
    expect(data.current.monthlyTargetMWh).toBeCloseTo(target, 2);
    expect(metricValue(data, 'monthly-target')).toBeCloseTo(target, 2);
    expect(metricValue(data, 'target-achievement')).toBeCloseTo(achievement, 2);
    expect(data.plant.targetAchievementPct).toBeCloseTo(achievement, 1);
    expect(data.current.targetAchievementPct).toBeCloseTo(achievement, 1);
    for (const field of ['generationMWh', 'exportMWh', 'plantFactorPct', 'monthlyTargetMWh', 'targetAchievementPct'] as const) {
      expect(portfolio.plants[0][field], field).toBe(data.plant[field]);
    }
    expect(portfolio.summary.plantFactorPct).toBeCloseTo(factor, 2);
    expect(portfolio.summary.targetAchievementPct).toBeCloseTo(achievement, 1);
    expect(portfolio.countries[0].targetAchievementPct).toBeCloseTo(achievement, 1);
    // The fixture must distinguish generation/export and selected-period/live values.
    expect(generation).toBeGreaterThan(exported);
    for (const name of required.units) {
      const id = `${required.id}-${name}`;
      for (const suffix of ['generation', required.technology === 'Thermal' ? 'status' : 'hours', 'stopped']) {
        const key = `${id}-${suffix}`;
        const total = daily.reduce((sum, day) => sum + metricValue(day, key), 0);
        expect(metricValue(data, key), key).toBeCloseTo(total, 2);
      }
    }
  });

  it.each(plantRequirements)('$name: daily, monthly, year-to-date and custom selections reconcile to covered daily history', async (required) => {
    const plants = await getJson<Plant[]>('plants');
    const plant = plants.find((plant) => plant.id === required.id)!;
    for (const { startDate, endDate } of windows) {
      const data = await getJson<PlantDashboard>('plant-dashboard', { plantId: required.id, startDate, endDate });
      const days = coveredDates(startDate, endDate);
      expect(data.dailyTrend.map((row) => row.date.slice(0, 10))).toEqual(days);
      const generation = data.dailyTrend.reduce((sum, row) => sum + row.generationMWh, 0);
      const exported = data.dailyTrend.reduce((sum, row) => sum + row.exportMWh, 0);
      const target = targetForDays(plant.monthlyTargetMWh, days);
      const factor = days.length ? generation / (plant.capacityMW * days.length * 24) * 100 : 0;
      const achievement = target ? (required.id === 'makari-gad' ? generation : exported) / target * 100 : 0;
      expect(data.plant.generationMWh).toBeCloseTo(generation, 2);
      expect(data.plant.exportMWh).toBeCloseTo(exported, 2);
      expect(data.plant.monthlyTargetMWh).toBeCloseTo(target, 2);
      expect(data.plant.plantFactorPct).toBeCloseTo(factor, 2);
      expect(metricValue(data, 'plant-factor')).toBeCloseTo(factor, 2);
      expect(data.plant.targetAchievementPct).toBeCloseTo(achievement, 1);
      expect(data.current.targetAchievementPct).toBeCloseTo(achievement, 1);
      expect(metricValue(data, 'target-achievement')).toBeCloseTo(achievement, 2);
      if (days.length) expect(generation, `${required.id}: missing seeded history`).toBeGreaterThan(0);
    }
  });

  it.each(plantRequirements)('$name: partial and empty history never invent period energy or hours', async (required) => {
    const query = { plantId: required.id };
    const [partial, available, empty, future] = await Promise.all([
      getJson<PlantDashboard>('plant-dashboard', { ...query, startDate: '2026-01-01', endDate: period.endDate }),
      getJson<PlantDashboard>('plant-dashboard', { ...query, ...period }),
      getJson<PlantDashboard>('plant-dashboard', { ...query, startDate: '2026-01-01', endDate: '2026-01-20' }),
      getJson<PlantDashboard>('plant-dashboard', { ...query, startDate: '2099-01-01', endDate: '2099-01-03' }),
    ]);
    expect(partial.period.dataStatus).toBe('partial');
    expect(partial.dailyTrend).toEqual(available.dailyTrend);
    for (const field of ['generationMWh', 'exportMWh', 'plantFactorPct', 'monthlyTargetMWh', 'targetAchievementPct'] as const) {
      expect(partial.plant[field]).toBe(available.plant[field]);
      expect(empty.plant[field]).toBe(0);
      expect(future.plant[field]).toBe(0);
    }
    const keys = [
      'generation-period', 'export-period', 'auxiliary-energy', 'grid-import', 'plant-factor', 'monthly-target', 'target-achievement',
      ...required.units.flatMap((name) => ['generation', required.technology === 'Thermal' ? 'status' : 'hours', 'stopped'].map((suffix) => `${required.id}-${name}-${suffix}`)),
    ];
    for (const key of keys) {
      expect(metricValue(partial, key), key).toBe(metricValue(available, key));
      expect(metricValue(empty, key), key).toBe(0);
      expect(metricValue(future, key), key).toBe(0);
    }
    for (const data of [empty, future]) {
      expect(data.period.dataStatus).toBe('empty');
      expect(data.period.dataStartDate.slice(0, 10)).toBe(historyStart);
      expect(data.period.message).toBeTruthy();
      expect(data.dailyTrend).toEqual([]);
      expect(data.current.targetAchievementPct).toBe(0);
    }
  });
});
