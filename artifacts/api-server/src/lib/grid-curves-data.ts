import type {
  GridCurveDataset,
  GridCurvePoint,
  GridCurveSeries,
  GridCurvesDashboard,
} from "@workspace/api-zod";

const DAY_MS = 86_400_000;
const COLOMBO_OFFSET_MS = 19_800_000;
const PUCSL_ORIGIN = "https://gendata.pucsl.gov.lk";

export const GRID_SOURCES = {
  profile: {
    sourceUrl: `${PUCSL_ORIGIN}/generation-profile`,
  },
  costs: {
    sourceUrl: `${PUCSL_ORIGIN}/generation-costs`,
  },
} as const;

export type GridInterval = GridCurvesDashboard["interval"];
export type GridSeriesMeta = GridCurveSeries & {
  costPlantId: number | null;
};
export type GridProfileRows = {
  dataset: GridCurveDataset;
  seriesMeta: GridSeriesMeta[];
};
export type GridBounds = {
  start: number;
  end: number;
  monthStart: string;
  monthEnd: string;
};

export function decodeGridJson(body: string, contentType: string | null, origin: string): unknown {
  const jsonType = contentType?.toLowerCase().includes("application/json");
  // PUCSL's public Express endpoints currently mislabel JSON as text/html.
  // This exception is origin-specific and still requires JSON syntax and schema validation below.
  const pucslJson = origin === PUCSL_ORIGIN
    && contentType?.toLowerCase().includes("text/html")
    && /^\s*[\[{]/.test(body);
  if (!jsonType && !pucslJson) throw new Error("Public source did not return JSON");
  return JSON.parse(body);
}

function isDateString(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  const latestDate = new Date(now + COLOMBO_OFFSET_MS).toISOString().slice(0, 10);
  return Number.isFinite(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === value
    && value >= "2000-01-01"
    && value <= latestDate;
}

export function isValidGridRequest(
  startDate: unknown,
  endDate: unknown,
  interval: unknown,
  now = Date.now(),
): startDate is string {
  if (!isDateString(startDate, now) || !isDateString(endDate, now) || startDate > endDate) return false;
  if (interval !== "15min" && interval !== "day" && interval !== "month") return false;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const days = Math.floor((end - start) / DAY_MS) + 1;
  if (interval === "15min") return days <= 2;
  if (interval === "day") return days <= 366;
  const startMonth = Number(startDate.slice(0, 4)) * 12 + Number(startDate.slice(5, 7));
  const endMonth = Number(endDate.slice(0, 4)) * 12 + Number(endDate.slice(5, 7));
  return endMonth - startMonth + 1 <= 120;
}

export function reportBounds(startDate: string, endDate: string): GridBounds {
  const start = Date.parse(`${startDate}T00:00:00+05:30`);
  const end = Date.parse(`${endDate}T00:00:00+05:30`) + DAY_MS;
  return {
    start,
    end,
    monthStart: `${startDate.slice(0, 7)}-01`,
    monthEnd: `${endDate.slice(0, 7)}-01`,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected a PUCSL object");
  }
  return value as Record<string, unknown>;
}

function rows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const candidate = record(value).data;
  if (!Array.isArray(candidate)) throw new Error("Expected a PUCSL data array");
  return candidate;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Invalid PUCSL text");
  return value.trim();
}

function id(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error("Invalid PUCSL identifier");
  }
  return value;
}

function numberOrNull(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Invalid PUCSL numeric value");
  return value;
}

function timestamp(value: unknown): number {
  let raw = text(value).replace(" ", "T");
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(raw)) raw += "+05:30";
  const time = Date.parse(raw);
  if (!Number.isFinite(time)) throw new Error("Invalid PUCSL timestamp");
  return time;
}

function monthKey(time: number): string {
  return new Date(time + COLOMBO_OFFSET_MS).toISOString().slice(0, 7);
}

function monthDays(time: number): number {
  const local = new Date(time + COLOMBO_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
}

function color(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)
    ? value
    : fallback;
}

type PlantMeta = {
  id: number;
  name: string;
  source: string;
  category: string;
  color: string;
  sortOrder: number;
};

type ComplexMeta = {
  id: number;
  name: string;
  source: string;
  category: string;
  color: string;
  sortOrder: number;
};

function readPlantMetadata(raw: unknown): Map<number, PlantMeta> {
  const result = new Map<number, PlantMeta>();
  for (const item of rows(raw)) {
    const plant = record(item);
    const complex = record(plant.powerPlantComplex);
    const energyType = record(complex.energyType);
    const category = record(energyType.energyTypeCategory);
    const plantId = id(plant.id);
    result.set(plantId, {
      id: plantId,
      name: text(plant.name),
      source: text(energyType.name),
      category: text(category.name),
      color: color(plant.color, color(energyType.color, "#5577aa")),
      sortOrder: typeof energyType.sortOrder === "number" ? energyType.sortOrder : 0,
    });
  }
  return result;
}

function readComplexMetadata(raw: unknown): Map<number, ComplexMeta> {
  const result = new Map<number, ComplexMeta>();
  for (const item of rows(raw)) {
    const complex = record(item);
    const energyType = record(complex.energyType);
    const category = record(energyType.energyTypeCategory);
    const complexId = id(complex.id);
    result.set(complexId, {
      id: complexId,
      name: text(complex.name),
      source: text(energyType.name),
      category: text(category.name),
      color: color(energyType.color, "#5577aa"),
      sortOrder: typeof energyType.sortOrder === "number" ? energyType.sortOrder : 0,
    });
  }
  return result;
}

function bucketTimes(startDate: string, endDate: string, interval: GridInterval): number[] {
  const bounds = reportBounds(startDate, endDate);
  if (interval === "15min" || interval === "day") {
    const step = interval === "15min" ? 15 * 60_000 : DAY_MS;
    const result: number[] = [];
    for (let time = bounds.start; time < bounds.end; time += step) result.push(time);
    return result;
  }
  const result: number[] = [];
  let [year, month] = startDate.slice(0, 7).split("-").map(Number);
  const [lastYear, lastMonth] = endDate.slice(0, 7).split("-").map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    result.push(Date.parse(`${year}-${String(month).padStart(2, "0")}-01T00:00:00+05:30`));
    month += 1;
    if (month > 12) {
      year += 1;
      month = 1;
    }
  }
  return result;
}

function emptyDataset(sourceUrl: string, unit: string, checkedAt: string, status: GridCurveDataset["status"], message: string): GridCurveDataset {
  return {
    sourceUrl,
    status,
    message,
    checkedAt,
    latestReadingAt: null,
    unit,
    series: [],
    points: [],
  };
}

export function unavailableDataset(source: "profile" | "costs", unit: string, now = Date.now()): GridCurveDataset {
  return emptyDataset(
    GRID_SOURCES[source].sourceUrl,
    unit,
    new Date(now).toISOString(),
    "unavailable",
    "PUCSL is temporarily unavailable or returned an unexpected response. No simulated values are substituted.",
  );
}

function profileUnit(interval: GridInterval): string {
  return interval === "15min" ? "MW" : "GWh";
}

function getProfileValue(row: Record<string, unknown>, interval: GridInterval): number | null {
  if (interval === "15min") return numberOrNull(row.dispatchValueInMW);
  if (interval === "day") {
    const mwh = numberOrNull(row.dailyTotalEnergyInMwh);
    return mwh === null ? null : mwh / 1_000;
  }
  return numberOrNull(row.netGenerationInGwh);
}

export function normalizeProfile(
  raw: unknown,
  plantMetadataRaw: unknown,
  complexMetadataRaw: unknown,
  startDate: string,
  endDate: string,
  interval: GridInterval,
  now = Date.now(),
): GridProfileRows {
  const plantMetadata = readPlantMetadata(plantMetadataRaw);
  const complexMetadata = interval === "month"
    ? readComplexMetadata(complexMetadataRaw)
    : new Map<number, ComplexMeta>();
  const bounds = reportBounds(startDate, endDate);
  const seriesMap = new Map<string, GridSeriesMeta>();
  const readings = new Map<number, Map<string, number | null>>();
  const seen = new Set<string>();
  const timeField = interval === "15min" ? "reportTimestamp" : "reportDate";
  let rowsInRange = 0;

  for (const item of rows(raw)) {
    const row = record(item);
    const time = timestamp(row[timeField]);
    const inRange = interval === "month"
      ? monthKey(time) >= startDate.slice(0, 7) && monthKey(time) <= endDate.slice(0, 7)
      : time >= bounds.start && time < bounds.end;
    if (!inRange || time > now) continue;

    const plantId = row.powerPlantId === null || row.powerPlantId === undefined
      ? null
      : id(row.powerPlantId);
    const complexId = row.powerComplexId === null || row.powerComplexId === undefined
      ? null
      : id(row.powerComplexId);
    let key: string;
    let series: GridSeriesMeta;
    if (plantId !== null) {
      const plant = plantMetadata.get(plantId);
      if (!plant) throw new Error("PUCSL generation references unknown plant metadata");
      key = `plant_${plantId}`;
      series = {
        key,
        label: plant.name,
        source: plant.source,
        category: plant.category,
        color: plant.color,
        sortOrder: plant.sortOrder,
        costPlantId: plantId,
      };
    } else if (complexId !== null) {
      const complex = complexMetadata.get(complexId);
      if (!complex) throw new Error("PUCSL generation references unknown complex metadata");
      key = `complex_${complexId}`;
      series = {
        key,
        label: complex.name,
        source: complex.source,
        category: complex.category,
        color: complex.color,
        sortOrder: complex.sortOrder,
        costPlantId: null,
      };
    } else {
      throw new Error("PUCSL generation row has no plant or complex identifier");
    }
    if (interval === "month" && plantId === null && complexId === null) {
      throw new Error("PUCSL monthly generation row has no valid identifier");
    }
    const value = getProfileValue(row, interval);
    const unique = `${time}:${key}`;
    if (seen.has(unique)) throw new Error("Duplicate PUCSL generation reading");
    seen.add(unique);
    seriesMap.set(key, series);
    const bucket = readings.get(time) ?? new Map<string, number | null>();
    bucket.set(key, value);
    readings.set(time, bucket);
    rowsInRange += 1;
  }

  const seriesMeta = [...seriesMap.values()].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.source.localeCompare(b.source) || a.label.localeCompare(b.label),
  );
  const times = bucketTimes(startDate, endDate, interval);
  const points: GridCurvePoint[] = times.map((time) => {
    const bucket = readings.get(time);
    const values: Record<string, number | null> = {};
    for (const series of seriesMeta) values[series.key] = bucket?.get(series.key) ?? null;
    return { timestamp: new Date(time).toISOString(), values };
  });
  const numericReadings = points.flatMap((point) => Object.values(point.values))
    .filter((value): value is number => value !== null);
  const latestTime = [...readings.keys()].filter((time) =>
    [...(readings.get(time)?.values() ?? [])].some((value) => value !== null),
  ).sort((a, b) => b - a)[0];
  const hasGaps = points.some((point) => seriesMeta.some((series) => point.values[series.key] === null));
  const status: GridCurveDataset["status"] = numericReadings.length === 0
    ? "empty"
    : hasGaps ? "partial" : "available";
  const dataset: GridCurveDataset = {
    sourceUrl: GRID_SOURCES.profile.sourceUrl,
    status,
    message: status === "empty"
      ? "No generation data has been published for the selected period."
      : status === "partial"
        ? "Some plant readings are missing. Missing values remain blank and are not estimated."
        : null,
    checkedAt: new Date(now).toISOString(),
    latestReadingAt: latestTime === undefined ? null : new Date(latestTime).toISOString(),
    unit: profileUnit(interval),
    series: seriesMeta.map(({ costPlantId: _costPlantId, ...series }) => series),
    points: rowsInRange === 0 ? [] : points,
  };
  return { dataset, seriesMeta };
}

type Tariff = {
  plantId: number;
  month: string;
  value: number;
};

function readTariffs(raw: unknown, valueField: "energyCostInSlrPerKwh" | "capacityCostInMnSlr"): Tariff[] {
  return rows(raw).flatMap((item) => {
    const row = record(item);
    const plantId = row.powerPlantId === null || row.powerPlantId === undefined
      ? null
      : id(row.powerPlantId);
    // PUCSL also publishes complex-level tariff rows. The linked cost page
    // plots plant-level rates, so don't assign a complex rate to every plant.
    if (plantId === null) return [];
    const time = timestamp(row.reportDate);
    const value = numberOrNull(row[valueField]);
    if (value === null) throw new Error("PUCSL tariff row is missing its value");
    if (value < 0) throw new Error("PUCSL tariff value cannot be negative");
    return [{ plantId, month: monthKey(time), value }];
  });
}

function tariffMap(tariffs: Tariff[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const tariff of tariffs) {
    const key = `${tariff.month}:${tariff.plantId}`;
    if (result.has(key)) throw new Error("Duplicate PUCSL tariff row");
    result.set(key, tariff.value);
  }
  return result;
}

export function normalizeCosts(
  profile: GridProfileRows,
  energyRaw: unknown,
  capacityRaw: unknown,
  startDate: string,
  endDate: string,
  interval: GridInterval,
  now = Date.now(),
): GridCurveDataset {
  const energy = tariffMap(readTariffs(energyRaw, "energyCostInSlrPerKwh"));
  const capacity = tariffMap(readTariffs(capacityRaw, "capacityCostInMnSlr"));
  const seriesMeta = profile.seriesMeta;
  const missing = new Set<string>();
  const points = profile.dataset.points.map((point) => {
    const time = Date.parse(point.timestamp);
    const month = monthKey(time);
    const days = monthDays(time);
    const values: Record<string, number | null> = {};
    for (const series of seriesMeta) {
      const generation = point.values[series.key];
      if (series.costPlantId === null || generation === null || generation === undefined) {
        values[series.key] = null;
        if (series.costPlantId === null) missing.add(series.key);
        continue;
      }
      const tariffKey = `${month}:${series.costPlantId}`;
      const energyRate = energy.get(tariffKey);
      const monthlyCapacity = capacity.get(tariffKey);
      if (energyRate === undefined || monthlyCapacity === undefined) {
        values[series.key] = null;
        missing.add(series.key);
        continue;
      }
      const generationCostMn = interval === "15min"
        ? (generation * 0.25 * energyRate) / 1_000
        : generation * energyRate;
      const capacityShare = interval === "month"
        ? monthlyCapacity
        : monthlyCapacity / (days * (interval === "15min" ? 96 : 1));
      values[series.key] = generationCostMn + capacityShare;
    }
    return { timestamp: point.timestamp, values };
  });
  const numeric = points.flatMap((point) => Object.values(point.values))
    .filter((value): value is number => value !== null);
  const hasGaps = points.some((point) => seriesMeta.some((series) => point.values[series.key] === null));
  const status: GridCurveDataset["status"] = numeric.length === 0
    ? "empty"
    : missing.size > 0 || hasGaps ? "partial" : "available";
  const latestReadingAt = points.filter((point) =>
    Object.values(point.values).some((value) => value !== null),
  ).at(-1)?.timestamp ?? null;

  return {
    sourceUrl: GRID_SOURCES.costs.sourceUrl,
    status,
    message: status === "empty"
      ? "No estimated generation costs are available for the selected period."
      : status === "partial"
        ? "Some PUCSL tariff or generation inputs are missing. Those cost values remain blank."
        : null,
    checkedAt: new Date(now).toISOString(),
    latestReadingAt,
    unit: "LKR Mn",
    series: profile.dataset.series,
    points: profile.dataset.points.length ? points : [],
  };
}
