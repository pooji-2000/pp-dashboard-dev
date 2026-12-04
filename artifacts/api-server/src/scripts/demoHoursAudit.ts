import type { PlantDailyRecord } from "@workspace/db/schema";
import type { PlantSeed } from "../lib/power-demo-data";
import { getIllustrativeUnitRatingsMW } from "../lib/power-unit-ratings";
import { getVerifiedUnitRating } from "../lib/verified-unit-ratings";

export type RecordKey = { plantId: string; day: string };
export type AuditRow = Pick<PlantDailyRecord, "plantId" | "day" | "units" | "metrics" | "synchronizedHours" | "source">;
export type DemoScope = {
  provenance: "operator-confirmed-demo-only" | "stored-simulated";
  records: RecordKey[];
};

// A manifest can confirm legacy unknown lineage, but cannot override real or
// unrecognized source markers. Automatic scopes always require positive lineage.
export function isConfirmedDemoRow(row: { source?: unknown }, scope: DemoScope): boolean {
  return row.source === "simulated" ||
    (scope.provenance === "operator-confirmed-demo-only" &&
      (row.source === "unknown" || row.source === null || row.source === undefined));
}

export function storedDemoScope(rows: readonly RecordKey[]): DemoScope {
  return { provenance: "stored-simulated", records: rows.map(({ plantId, day }) => ({ plantId, day })) };
}

// Only floating-point arithmetic noise is tolerated, not hundredth-hour errors.
const EPSILON = 1e-8;
const same = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= EPSILON;
const inRange = (n: number, max: number) =>
  Number.isFinite(n) && n >= 0 && n <= max + EPSILON;
const key = (row: RecordKey) => `${row.plantId}/${row.day}`;

export function parseDemoScope(
  input: unknown,
  plants: readonly PlantSeed[],
  historyStart: string,
  today: string,
): DemoScope {
  const scope = input as Partial<DemoScope> | null;
  if ((scope?.provenance !== "operator-confirmed-demo-only" && scope?.provenance !== "stored-simulated") ||
      !Array.isArray(scope.records) ||
      (scope.provenance === "operator-confirmed-demo-only" && scope.records.length === 0)) {
    throw new Error("Scope requires stored-simulated provenance or operator-confirmed-demo-only with a nonempty records list. Never include real or unconfirmed unknown-source telemetry.");
  }
  const ids = new Set(plants.map((plant) => plant.id));
  const seen = new Set<string>();
  for (const row of scope.records) {
    if (!row || !ids.has(row.plantId) || typeof row.day !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
        !Number.isFinite(Date.parse(`${row.day}T00:00:00Z`)) ||
        new Date(`${row.day}T00:00:00Z`).toISOString().slice(0, 10) !== row.day ||
        row.day < historyStart || row.day > today) {
      throw new Error("Scope contains an unknown demo plant or an invalid/out-of-history date.");
    }
    if (seen.has(key(row))) throw new Error(`Duplicate scope record: ${key(row)}`);
    seen.add(key(row));
  }
  return {
    provenance: scope.provenance,
    records: scope.records.map(({ plantId, day }) => ({ plantId, day }))
      .sort((a, b) => key(a).localeCompare(key(b))),
  };
}

export type HourViolation = {
  code:
    | "unit_clock"
    | "synchronized_bounds"
    | "site_unit_totals"
    | "unit_inventory"
    | "unit_power_rating"
    | "unit_energy_rating";
  field: string;
  unitId?: string;
  actual: unknown;
  expected: unknown;
};

export function auditDemoHours(
  rows: readonly AuditRow[],
  scope: DemoScope,
  plants: readonly PlantSeed[],
  historyStart: string,
  today: string,
) {
  // Revalidate at the pure boundary as well as at the CLI boundary.
  const validated = parseDemoScope(scope, plants, historyStart, today);
  const allowed = new Set(validated.records.map(key));
  const definitions = new Map(plants.map((plant) => [plant.id, plant]));
  const found = new Set<string>();
  const excludedRecords: RecordKey[] = [];
  const findings: Array<RecordKey & { plantName: string; violations: HourViolation[] }> = [];
  let illustrativeComparisons = 0;
  let verifiedComparisons = 0;
  for (const row of [...rows].sort((a, b) => key(a).localeCompare(key(b)))) {
    if (!allowed.has(key(row))) continue; // Never report out-of-scope telemetry.
    if (!isConfirmedDemoRow(row, validated)) {
      excludedRecords.push({ plantId: row.plantId, day: row.day });
      continue;
    }
    if (found.has(key(row))) throw new Error(`Duplicate stored record: ${key(row)}`);
    found.add(key(row));
    const plant = definitions.get(row.plantId)!;
    const violations: HourViolation[] = [];
    const add = (code: HourViolation["code"], field: string, actual: unknown, expected: unknown, unitId?: string) =>
      violations.push({ code, field, ...(unitId ? { unitId } : {}), actual, expected });
    const units = Array.isArray(row.units) ? row.units : [];
    const expectedIds = plant.unitNames.map((name) => `${plant.id}-${name}`);
    const ratings = getIllustrativeUnitRatingsMW(plant.id, plant.unitNames, plant.capacityMW);
    const unitNamesById = new Map(expectedIds.map((id, index) => [id, plant.unitNames[index]]));
    const ratingsByName = new Map(plant.unitNames.map((name, index) => [name, ratings[index]]));
    const actualIds = units.map((unit) => unit.id);
    if (actualIds.length !== expectedIds.length ||
        new Set(actualIds).size !== expectedIds.length ||
        expectedIds.some((id) => !actualIds.includes(id))) {
      add("unit_inventory", "units", actualIds, expectedIds);
    }
    for (const unit of units) {
      const { operatingHours: op, stoppedHours: stop, synchronizedHours: sync } = unit;
      const unitName = unitNamesById.get(unit.id);
      const ratingMW = unitName === undefined ? undefined : ratingsByName.get(unitName);
      if (!inRange(op, 24) || !inRange(stop, 24) || !same(op + stop, 24)) {
        add("unit_clock", "operatingHours + stoppedHours", { operatingHours: op, stoppedHours: stop }, "Each in [0,24]; sum = 24", unit.id);
      }
      if (unit.status !== "running" && (!same(op, 0) || !same(stop, 24))) {
        add("unit_clock", "non-running hours", { operatingHours: op, stoppedHours: stop }, { operatingHours: 0, stoppedHours: 24 }, unit.id);
      }
      const unmodeled = plant.technology === "Wind" || plant.technology === "Mini hydro";
      if (!inRange(sync, 24) || !Number.isFinite(op) || sync > op + EPSILON ||
          ((unmodeled || unit.status !== "running") && !same(sync, 0))) {
        add("synchronized_bounds", "synchronizedHours", sync, unmodeled || unit.status !== "running" ? "0" : "0 <= synchronizedHours <= operatingHours <= 24", unit.id);
      }
      // Unknown unit IDs are already reported by unit_inventory. Do not guess
      // which illustrative rating applies to an unexpected unit.
      if (ratingMW !== undefined) {
        const verifiedRating = getVerifiedUnitRating(plant.id, unitName!);
        const comparisonRating = verifiedRating?.ratingMW ?? ratingMW;
        if (verifiedRating) verifiedComparisons++;
        else illustrativeComparisons++;
        const running = unit.status === "running";
        // Match the generator's conservative hundredth-unit budget, so a
        // fractional rating cannot be rounded up in the audit.
        const maxPowerMW = running ? Math.floor(comparisonRating * 100 + 1e-8) / 100 : 0;
        const energyBudgetMWh = comparisonRating * (running && Number.isFinite(op) ? op : 0);
        const maxGenerationMWh = Math.floor(energyBudgetMWh * 100 + 1e-8) / 100;
        const ratingBasis = verifiedRating
          ? "verified-nameplate"
          : "illustrative-simulator-assumption";
        if (!Number.isFinite(unit.activePowerMW) || unit.activePowerMW < -EPSILON ||
            unit.activePowerMW > maxPowerMW + EPSILON) {
          add(
            "unit_power_rating",
            "activePowerMW",
            unit.activePowerMW,
            {
              maximumMW: maxPowerMW,
              ratingMW: comparisonRating,
              ratingBasis,
              ...(verifiedRating ? { nameplateEvidence: verifiedRating.evidence } : {}),
              ...(verifiedRating ? {} : { illustrativeRatingMW: ratingMW }),
              status: unit.status,
            },
            unit.id,
          );
        }
        if (!Number.isFinite(unit.generationMWh) || unit.generationMWh < -EPSILON ||
            unit.generationMWh > maxGenerationMWh + EPSILON) {
          add(
            "unit_energy_rating",
            "generationMWh",
            unit.generationMWh,
            {
              maximumMWh: maxGenerationMWh,
              ratingMW: comparisonRating,
              ratingBasis,
              ...(verifiedRating ? { nameplateEvidence: verifiedRating.evidence } : {}),
              ...(verifiedRating ? {} : { illustrativeRatingMW: ratingMW }),
              operatingHours: running ? op : 0,
              basis: `${ratingBasis} × operating hours, floored to 0.01 MWh`,
            },
            unit.id,
          );
        }
      }
    }
    const op = units.reduce((sum, unit) => sum + unit.operatingHours, 0);
    const stop = units.reduce((sum, unit) => sum + unit.stoppedHours, 0);
    const sync = units.reduce((sum, unit) => sum + unit.synchronizedHours, 0);
    for (const [field, actual, expected] of [
      ["metrics.unitOperatingHours", row.metrics?.unitOperatingHours, op],
      ["metrics.unitStoppedHours", row.metrics?.unitStoppedHours, stop],
      ["synchronizedHours", row.synchronizedHours, sync],
      ["site daily unit-hours", (row.metrics?.unitOperatingHours ?? NaN) + (row.metrics?.unitStoppedHours ?? NaN), plant.unitNames.length * 24],
    ] as const) {
      if (!same(actual, expected)) add("site_unit_totals", field, actual, expected);
    }
    if (violations.length) findings.push({ plantId: row.plantId, plantName: plant.name, day: row.day, violations });
  }
  const excluded = new Set(excludedRecords.map(key));
  const missingRecords = validated.records.filter((row) => !found.has(key(row)) && !excluded.has(key(row)));
  const countsByRule = Object.fromEntries(
    ([
      "unit_clock",
      "synchronized_bounds",
      "site_unit_totals",
      "unit_inventory",
      "unit_power_rating",
      "unit_energy_rating",
    ] as const)
      .map((code) => [code, findings.filter((row) => row.violations.some((v) => v.code === code)).length]),
  );
  const dates = [...new Set(findings.map((row) => row.day))].sort();
  const affectedPlants = [...new Set(findings.map((row) => row.plantId))].sort();
  return {
    mode: "read-only",
    policySource: "artifacts/api-server/DEMO_DATA.md",
    ratingAssessment: verifiedComparisons > 0
      ? `${verifiedComparisons} unit comparisons use evidence-backed nameplate ratings; ${illustrativeComparisons} use illustrative simulator assumptions. Findings are not equipment fault diagnoses.`
      : `No verified unit nameplate ratings are on file. All ${illustrativeComparisons} unit comparisons use illustrative simulator assumptions, not verified equipment specifications or equipment fault diagnoses.`,
    ratingComparisons: {
      verified: verifiedComparisons,
      illustrative: illustrativeComparisons,
    },
    provenance: validated.provenance,
    historyBoundary: historyStart,
    counts: {
      requestedRecords: validated.records.length,
      auditedRecords: found.size,
      consistentRecords: found.size - findings.length,
      affectedRecords: findings.length,
      affectedPlants: affectedPlants.length,
      affectedDates: dates.length,
      missingRecords: missingRecords.length,
      excludedRecords: excludedRecords.length,
      violations: findings.reduce((sum, row) => sum + row.violations.length, 0),
      // These are plant/day counts; one record may violate several rules.
      recordsByRule: countsByRule,
    },
    findings,
    missingRecords,
    excludedRecords,
    proposedRefresh: findings.length ? {
      from: dates[0],
      to: dates[dates.length - 1],
      plantIds: affectedPlants,
      exactRecords: findings.map(({ plantId, day }) => ({ plantId, day })),
      perPlant: affectedPlants.map((plantId) => {
        const days = findings.filter((row) => row.plantId === plantId).map((row) => row.day).sort();
        return { plantId, from: days[0], to: days[days.length - 1], affectedRecords: days.length };
      }),
    } : null,
    warnings: [
      "Only source-marked simulated rows or exact operator-confirmed legacy unknown rows were audited; real and unrecognized sources are excluded even with a manifest.",
      "An empty automatic scope means no eligible marked simulated history, not proof that legacy history is consistent.",
      verifiedComparisons > 0
        ? `${verifiedComparisons} unit MW/MWh comparisons use nameplate documentation; ${illustrativeComparisons} remain illustrative simulator limits. A rating finding is not evidence of an equipment fault.`
        : "No verified unit nameplate ratings are on file. Unit MW/MWh comparisons use illustrative simulator ratings only; a rating finding is not evidence of an equipment fault.",
      "Proposed bounds are not approval to refresh intervening, missing, corrected, or real records. Only exactRecords are candidates.",
      "Before any refresh: separately approve the exact window, back up those rows, and reconfirm no real telemetry is included.",
      "Retain the original coverage boundary and simulation provenance; verify unit/site reconciliation and selected-period sums afterward.",
      "Regeneration may alter other telemetry, not only hours. No writes, reseeding, or missing-day generation were performed.",
    ],
  };
}

type ReadOnlyClient = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: AuditRow[] }>;
};

export async function readScopedDemoRows(client: ReadOnlyClient, scope?: DemoScope): Promise<AuditRow[]> {
  await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const result = await client.query(`
      SELECT r.plant_id AS "plantId", r.day::text AS day, r.source, r.units, r.metrics,
             r.synchronized_hours AS "synchronizedHours"
      FROM plant_daily_records r
      ${scope ? `INNER JOIN jsonb_to_recordset($1::jsonb) AS scope("plantId" text, day date)
        ON r.plant_id = scope."plantId" AND r.day = scope.day` : "WHERE r.source = 'simulated'"}
      ORDER BY r.plant_id, r.day
    `, scope ? [JSON.stringify(scope.records)] : []);
    return result.rows;
  } finally {
    await client.query("ROLLBACK");
  }
}
