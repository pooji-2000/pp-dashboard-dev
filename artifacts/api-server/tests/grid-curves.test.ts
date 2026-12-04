import test from "node:test";
import assert from "node:assert/strict";
import { createServer, get as httpGet, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  decodeGridJson,
  isValidGridRequest,
  normalizeCosts,
  normalizeProfile,
  reportBounds,
} from "../src/lib/grid-curves-data";
import { getGridCurves } from "../src/lib/grid-curves";
import app from "../src/app";

const now = Date.parse("2026-10-21T10:00:00Z");
const startDate = "2026-10-20";
const endDate = "2026-10-20";
const t0 = "2026-10-19T18:30:00.000Z";
const t1 = "2026-10-19T18:45:00.000Z";
const energyType = {
  id: 2,
  name: "Coal",
  color: "#884b23",
  sortOrder: 3,
  energyTypeCategory: { id: 2, name: "Fossil Fuels" },
};
const plantMetadata = [{
  id: 1,
  name: "Coal Unit 1",
  color: "#ad572e",
  powerPlantComplex: { energyType },
}];
const complexMetadata = [{
  id: 7,
  name: "Coal Complex",
  energyType,
}];
const dispatchRow = (dispatchValueInMW: number | null, reportTimestamp = t0) =>
  ({ powerPlantId: 1, dispatchValueInMW, reportTimestamp });

type FetchMock = (url: URL) => Response | Promise<Response>;

async function withPublicRuntime<T>(
  initialTime: number,
  fetchMock: FetchMock,
  run: (setTime: (time: number) => void) => Promise<T>,
): Promise<T> {
  const originalNow = Date.now;
  const originalFetch = globalThis.fetch;
  Date.now = () => initialTime;
  globalThis.fetch = (input) => {
    const url = input instanceof URL
      ? input
      : new URL(typeof input === "string" ? input : input.url);
    return Promise.resolve(fetchMock(url));
  };
  try {
    return await run((time) => { Date.now = () => time; });
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
}

function jsonResponse(value: unknown, contentType = "application/json"): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

function successfulFetch(url: URL): Response {
  if (url.pathname.endsWith("/metadata/power-plants")) return jsonResponse(plantMetadata, "text/html");
  if (url.pathname.endsWith("/metadata/power-plant-complexes")) return jsonResponse(complexMetadata, "text/html");
  if (url.pathname.endsWith("/actual-system-dispatch")) {
    return jsonResponse([dispatchRow(12), dispatchRow(10, t1)]);
  }
  if (url.pathname.endsWith("/daily-generation-statistics")) {
    return jsonResponse([{ powerPlantId: 1, dailyTotalEnergyInMwh: 1_200, reportDate: t0 }]);
  }
  if (url.pathname.endsWith("/monthly-review-report/generation-data")) {
    return jsonResponse([{ powerPlantId: 1, powerComplexId: null, netGenerationInGwh: 40, reportDate: "2026-09-30T18:30:00.000Z" }]);
  }
  if (url.pathname.endsWith("/bulk-supply-tariff/energy")) {
    return jsonResponse([{ powerPlantId: 1, powerPlantComplexId: null, energyCostInSlrPerKwh: 40, reportDate: "2026-09-30T18:30:00.000Z" }]);
  }
  if (url.pathname.endsWith("/bulk-supply-tariff/capacity")) {
    return jsonResponse([{ powerPlantId: 1, powerPlantComplexId: null, capacityCostInMnSlr: 96, reportDate: "2026-09-30T18:30:00.000Z" }]);
  }
  throw new Error(`Unexpected URL: ${url}`);
}

async function withApiServer<T>(run: (server: Server) => Promise<T>): Promise<T> {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await run(server);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function requestJson(server: Server, path: string): Promise<{ status: number; body: unknown }> {
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const request = httpGet({ host: "127.0.0.1", port, path }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        try {
          resolve({
            status: response.statusCode ?? 0,
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          });
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on("error", reject);
  });
}

test("only PUCSL's known mislabeled JSON is accepted", () => {
  assert.deepEqual(decodeGridJson('[{"id":1}]', "text/html; charset=utf-8", "https://gendata.pucsl.gov.lk"), [{ id: 1 }]);
  assert.throws(() => decodeGridJson("<html>Gateway error</html>", "text/html", "https://gendata.pucsl.gov.lk"));
  assert.throws(() => decodeGridJson('{"data":[]}', "text/html", "https://example.org"));
  assert.throws(() => decodeGridJson("<html>Fallback</html>", "application/json", "https://gendata.pucsl.gov.lk"));
});

test("range validation accepts supported intervals and rejects invalid or oversized ranges", () => {
  assert.equal(isValidGridRequest("2026-10-20", "2026-10-21", "15min", now), true);
  assert.equal(isValidGridRequest("2026-10-20", "2026-10-22", "15min", now), false);
  assert.equal(isValidGridRequest("2026-10-20", "2026-10-21", "day", now), true);
  assert.equal(isValidGridRequest("2025-01-01", "2025-12-31", "month", now), true);
  for (const [start, end, interval] of [
    ["2026-10-22", "2026-10-22", "day"],
    ["2026-10-21", "2026-10-20", "day"],
    ["2026-02-29", "2026-02-29", "month"],
    ["2026-10-20", "2026-10-20", "year"],
    ["2026-10-20", "2026-10-22", "15min"],
  ]) {
    assert.equal(isValidGridRequest(start, end, interval, now), false);
  }
  assert.equal(reportBounds(startDate, endDate).start, Date.parse(t0));
});

test("15-minute PUCSL values remain MW, preserve zero, group metadata, and leave missing readings blank", () => {
  const profile = normalizeProfile(
    [dispatchRow(12), dispatchRow(0, t1)],
    plantMetadata,
    [],
    startDate,
    endDate,
    "15min",
    now,
  ).dataset;
  assert.equal(profile.unit, "MW");
  assert.equal(profile.status, "partial");
  assert.deepEqual(profile.series, [{
    key: "plant_1",
    label: "Coal Unit 1",
    source: "Coal",
    category: "Fossil Fuels",
    color: "#ad572e",
    sortOrder: 3,
  }]);
  assert.equal(profile.points[0].values.plant_1, 12);
  assert.equal(profile.points[1].values.plant_1, 0);
  assert.equal(profile.latestReadingAt, t1);
  assert.equal(profile.points[2].values.plant_1, null);
});

test("daily and monthly data use PUCSL's GWh units and Colombo bucket starts", () => {
  const daily = normalizeProfile(
    [{ powerPlantId: 1, dailyTotalEnergyInMwh: 1_250, reportDate: t0 }],
    plantMetadata,
    [],
    startDate,
    endDate,
    "day",
    now,
  ).dataset;
  assert.equal(daily.unit, "GWh");
  assert.equal(daily.points[0].timestamp, t0);
  assert.equal(daily.points[0].values.plant_1, 1.25);

  const monthly = normalizeProfile(
    [{ powerPlantId: 1, powerComplexId: null, netGenerationInGwh: 40, reportDate: "2026-09-30T18:30:00.000Z" }],
    plantMetadata,
    complexMetadata,
    "2026-10-11",
    "2026-10-25",
    "month",
    now,
  ).dataset;
  assert.equal(monthly.points.length, 1);
  assert.equal(monthly.points[0].timestamp, "2026-09-30T18:30:00.000Z");
  assert.equal(monthly.points[0].values.plant_1, 40);
});

test("monthly profile can associate a published complex row with its metadata", () => {
  const monthly = normalizeProfile(
    [{ powerPlantId: null, powerComplexId: 7, netGenerationInGwh: 5, reportDate: "2026-09-30T18:30:00.000Z" }],
    plantMetadata,
    complexMetadata,
    "2026-10-01",
    "2026-10-31",
    "month",
    now,
  ).dataset;
  assert.equal(monthly.series[0].key, "complex_7");
  assert.equal(monthly.series[0].label, "Coal Complex");
  assert.equal(monthly.points[0].values.complex_7, 5);
});

test("unknown metadata, duplicate rows, and invalid source values fail explicitly", () => {
  assert.throws(() => normalizeProfile(
    [{ powerPlantId: 999, dispatchValueInMW: 12, reportTimestamp: t0 }],
    plantMetadata,
    [],
    startDate,
    endDate,
    "15min",
    now,
  ), /unknown plant metadata/);
  assert.throws(() => normalizeProfile(
    [dispatchRow(12), dispatchRow(20)],
    plantMetadata,
    [],
    startDate,
    endDate,
    "15min",
    now,
  ), /Duplicate/);
  assert.throws(() => normalizeProfile(
    [{ ...dispatchRow(12), dispatchValueInMW: "12" }],
    plantMetadata,
    [],
    startDate,
    endDate,
    "15min",
    now,
  ), /numeric value/);
});

test("estimated costs apply energy and monthly capacity tariffs in the requested interval", () => {
  const profileRows = normalizeProfile(
    [dispatchRow(12)],
    plantMetadata,
    [],
    startDate,
    endDate,
    "15min",
    now,
  );
  const costs = normalizeCosts(
    profileRows,
    [
      { powerPlantId: 1, energyCostInSlrPerKwh: 40, reportDate: "2026-09-30T18:30:00.000Z" },
      { powerPlantId: null, powerPlantComplexId: 7, energyCostInSlrPerKwh: 999, reportDate: "2026-09-30T18:30:00.000Z" },
    ],
    [
      { powerPlantId: 1, capacityCostInMnSlr: 96, reportDate: "2026-09-30T18:30:00.000Z" },
      { powerPlantId: null, powerPlantComplexId: 7, capacityCostInMnSlr: 999, reportDate: "2026-09-30T18:30:00.000Z" },
    ],
    startDate,
    endDate,
    "15min",
    now,
  );
  assert.equal(costs.unit, "LKR Mn");
  assert.equal(costs.status, "partial");
  assert.ok(Math.abs((costs.points[0].values.plant_1 ?? 0) - (12 * 0.25 * 40 / 1_000 + 96 / (31 * 96))) < 1e-9);
  assert.equal(costs.points[1].values.plant_1, null);
  assert.match(costs.message ?? "", /tariff or generation inputs are missing/);
});

test("API uses the requested PUCSL interval and keeps costs unavailable separately on tariff failure", async () => {
  const requestedUrls: URL[] = [];
  await withPublicRuntime(now, (url) => {
    requestedUrls.push(url);
    return successfulFetch(url);
  }, async () => {
    const result = await getGridCurves(startDate, endDate, "15min");
    assert.equal(result.profile.status, "partial");
    assert.equal(result.costs.status, "partial");
    const dispatch = requestedUrls.find((url) => url.pathname.endsWith("/actual-system-dispatch"))!;
    assert.equal(dispatch.searchParams.get("dateAggregation"), "15min");
    assert.equal(dispatch.searchParams.get("from"), new Date(reportBounds(startDate, endDate).start).toISOString());
    assert.ok(requestedUrls.some((url) => url.pathname.endsWith("/bulk-supply-tariff/energy")));
  });

  await withPublicRuntime(now, (url) => {
    if (url.pathname.endsWith("/bulk-supply-tariff/energy")) return new Response("upstream error", { status: 502 });
    if (url.pathname.endsWith("/actual-system-dispatch")) {
      return jsonResponse([dispatchRow(12, "2026-10-17T18:30:00.000Z")]);
    }
    return successfulFetch(url);
  }, async () => {
    const result = await getGridCurves("2026-10-18", "2026-10-18", "15min");
    assert.equal(result.profile.status, "partial");
    assert.equal(result.costs.status, "unavailable");
    assert.deepEqual(result.costs.points, []);
  });
});

test("daily and monthly API calls use the PUCSL aggregation modes", async () => {
  const urls: URL[] = [];
  await withPublicRuntime(now, (url) => {
    urls.push(url);
    return successfulFetch(url);
  }, async () => {
    const daily = await getGridCurves("2026-10-17", "2026-10-17", "day");
    const monthly = await getGridCurves("2026-09-01", "2026-09-30", "month");
    assert.equal(daily.profile.unit, "GWh");
    assert.equal(monthly.profile.unit, "GWh");
  });
  assert.equal(urls.find((url) => url.pathname.endsWith("/daily-generation-statistics"))?.searchParams.get("dateAggregation"), "day");
  assert.equal(urls.find((url) => url.pathname.endsWith("/monthly-review-report/generation-data"))?.searchParams.get("dateAggregation"), "month");
});

test("invalid or repeated query parameters return 400 without contacting PUCSL", async () => {
  let outboundRequests = 0;
  await withPublicRuntime(now, () => {
    outboundRequests += 1;
    return jsonResponse([]);
  }, async () => {
    await withApiServer(async (server) => {
      for (const path of [
        "/api/grid-curves?startDate=2026-10-22&endDate=2026-10-22&interval=day",
        "/api/grid-curves?startDate=2026-10-20&endDate=2026-10-20&interval=hour",
        "/api/grid-curves?startDate=2026-10-20&startDate=2026-10-20&endDate=2026-10-20&interval=day",
        "/api/grid-curves?startDate=2026-10-20&endDate=2026-10-22&interval=15min",
      ]) {
        const response = await requestJson(server, path);
        assert.equal(response.status, 400, path);
      }
    });
  });
  assert.equal(outboundRequests, 0);
});
