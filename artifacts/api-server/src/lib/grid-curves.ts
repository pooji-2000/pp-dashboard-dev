import type { GridCurveDataset, GridCurvesDashboard } from "@workspace/api-zod";
import { logger } from "./logger";
import {
  decodeGridJson,
  normalizeCosts,
  normalizeProfile,
  reportBounds,
  unavailableDataset,
  type GridInterval,
} from "./grid-curves-data";

const PUCSL_ORIGIN = "https://gendata.pucsl.gov.lk";
const MAX_CACHE_ENTRIES = 24;
const MAX_BODY_BYTES = 8_000_000;
const cache = new Map<string, { expires: number; result: GridCurvesDashboard }>();
const inFlight = new Map<string, Promise<GridCurvesDashboard>>();

async function publicJson(url: URL): Promise<unknown> {
  if (url.origin !== PUCSL_ORIGIN || !url.pathname.startsWith("/api/")) {
    throw new Error("Refusing an unexpected public source URL");
  }
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`PUCSL HTTP ${response.status}`);
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) throw new Error("PUCSL response is too large");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("PUCSL returned no response body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new Error("PUCSL response is too large");
    }
    chunks.push(value);
  }
  return decodeGridJson(Buffer.concat(chunks).toString("utf8"), response.headers.get("content-type"), url.origin);
}

function urlWithPeriod(path: string, start: number, end: number, interval?: string): URL {
  const url = new URL(path, PUCSL_ORIGIN);
  if (interval) url.searchParams.set("dateAggregation", interval);
  url.searchParams.set("from", new Date(start).toISOString());
  url.searchParams.set("to", new Date(end - 1).toISOString());
  return url;
}

function monthTariffBounds(startDate: string, endDate: string): { start: number; end: number } {
  const start = Date.parse(`${startDate.slice(0, 7)}-01T00:00:00+05:30`);
  const [year, month] = endDate.slice(0, 7).split("-").map(Number);
  const nextMonthDate = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const end = Date.parse(`${nextMonthDate}T00:00:00+05:30`);
  return { start, end };
}

async function loadProfileRows(
  startDate: string,
  endDate: string,
  interval: GridInterval,
): Promise<unknown> {
  const bounds = reportBounds(startDate, endDate);
  if (interval === "15min") {
    return publicJson(urlWithPeriod("/api/actual-system-dispatch", bounds.start, bounds.end, "15min"));
  }
  if (interval === "day") {
    return publicJson(urlWithPeriod("/api/daily-generation-statistics", bounds.start, bounds.end, "day"));
  }
  return publicJson(urlWithPeriod("/api/monthly-review-report/generation-data", bounds.start, bounds.end, "month"));
}

async function loadGridCurves(
  startDate: string,
  endDate: string,
  interval: GridInterval,
): Promise<GridCurvesDashboard> {
  const now = Date.now();

  try {
    const [plantRaw, complexRaw, profileRaw] = await Promise.all([
      publicJson(new URL("/api/metadata/power-plants", PUCSL_ORIGIN)),
      interval === "month"
        ? publicJson(new URL("/api/metadata/power-plant-complexes", PUCSL_ORIGIN))
        : Promise.resolve([]),
      loadProfileRows(startDate, endDate, interval),
    ]);
    const normalized = normalizeProfile(profileRaw, plantRaw, complexRaw, startDate, endDate, interval, now);
    const profile = normalized.dataset;
    let costs: GridCurveDataset;
    try {
      const bounds = monthTariffBounds(startDate, endDate);
      const [energyRaw, capacityRaw] = await Promise.all([
        publicJson(urlWithPeriod("/api/bulk-supply-tariff/energy", bounds.start, bounds.end, "month")),
        publicJson(urlWithPeriod("/api/bulk-supply-tariff/capacity", bounds.start, bounds.end, "month")),
      ]);
      costs = normalizeCosts(normalized, energyRaw, capacityRaw, startDate, endDate, interval, now);
    } catch (error) {
      logger.warn({ startDate, endDate, interval, err: error }, "PUCSL estimated-cost request failed");
      costs = unavailableDataset("costs", "LKR Mn", now);
    }
    return {
      startDate,
      endDate,
      interval,
      timezone: "Asia/Colombo",
      profile,
      costs,
    };
  } catch (error) {
    logger.warn({ startDate, endDate, interval, err: error }, "PUCSL generation-profile request failed");
    return {
      startDate,
      endDate,
      interval,
      timezone: "Asia/Colombo",
      profile: unavailableDataset("profile", interval === "15min" ? "MW" : "GWh", now),
      costs: unavailableDataset("costs", "LKR Mn", now),
    };
  }
}

export async function getGridCurves(
  startDate: string,
  endDate: string,
  interval: GridInterval,
): Promise<GridCurvesDashboard> {
  const key = `${startDate}:${endDate}:${interval}`;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.result;
  const pending = inFlight.get(key);
  if (pending) return pending;
  if (inFlight.size >= 8) {
    const now = Date.now();
    return {
      startDate,
      endDate,
      interval,
      timezone: "Asia/Colombo",
      profile: unavailableDataset("profile", interval === "15min" ? "MW" : "GWh", now),
      costs: unavailableDataset("costs", "LKR Mn", now),
    };
  }

  const job = loadGridCurves(startDate, endDate, interval);
  inFlight.set(key, job);
  try {
    const result = await job;
    cache.delete(key);
    cache.set(key, {
      result,
      expires: Date.now() + (
        result.profile.status === "unavailable" && result.costs.status === "unavailable"
          ? 60_000
          : 300_000
      ),
    });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    return result;
  } finally {
    inFlight.delete(key);
  }
}

