import type { PlantDailyRecord } from "@workspace/db/schema";
import type { PlantSeed } from "../lib/power-demo-data";
import { isConfirmedDemoRow, parseDemoScope, type DemoScope, type RecordKey } from "./demoHoursAudit";

export type ReactiveAuditRow = Pick<
  PlantDailyRecord,
  "plantId" | "day" | "units" | "reactivePowerMvar" | "source"
>;

type ReactiveViolation = {
  code: "plant_unit_total" | "all_stopped_nonzero";
  field: string;
  actual: unknown;
  expected: unknown;
};

const EPSILON = 1e-8;
const key = (row: RecordKey) => `${row.plantId}/${row.day}`;
const same = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= EPSILON;

export function auditDemoReactivePower(
  rows: readonly ReactiveAuditRow[],
  scope: DemoScope,
  plants: readonly PlantSeed[],
  historyStart: string,
  today: string,
) {
  // Revalidate the operator-confirmed manifest at the pure audit boundary.
  const validated = parseDemoScope(scope, plants, historyStart, today);
  const allowed = new Set(validated.records.map(key));
  const definitions = new Map(plants.map((plant) => [plant.id, plant]));
  const found = new Set<string>();
  const excludedRecords: RecordKey[] = [];
  const findings: Array<RecordKey & { plantName: string; violations: ReactiveViolation[] }> = [];

  for (const row of [...rows].sort((a, b) => key(a).localeCompare(key(b)))) {
    if (!allowed.has(key(row))) continue; // Never inspect/report out-of-scope rows.
    if (!isConfirmedDemoRow(row, validated)) {
      excludedRecords.push({ plantId: row.plantId, day: row.day });
      continue;
    }
    if (found.has(key(row))) throw new Error(`Duplicate stored record: ${key(row)}`);
    found.add(key(row));

    const plant = definitions.get(row.plantId)!;
    const units = Array.isArray(row.units) ? row.units : [];
    const sumUnitsMvar = units.reduce((sum, unit) => sum + unit.reactivePowerMvar, 0);
    const violations: ReactiveViolation[] = [];

    if (!same(row.reactivePowerMvar, sumUnitsMvar)) {
      violations.push({
        code: "plant_unit_total",
        field: "reactivePowerMvar",
        actual: row.reactivePowerMvar,
        expected: {
          unitReactivePowerMvar: sumUnitsMvar,
          basis: "sum of stored unit hundredths",
        },
      });
    }

    // An empty/malformed unit list is not evidence that the whole plant stopped.
    if (units.length > 0 && units.every((unit) => unit.status !== "running")) {
      const nonzeroUnits = units
        .filter((unit) => !same(unit.reactivePowerMvar, 0))
        .map((unit) => ({ unitId: unit.id, reactivePowerMvar: unit.reactivePowerMvar }));
      if (!same(row.reactivePowerMvar, 0) || nonzeroUnits.length > 0) {
        violations.push({
          code: "all_stopped_nonzero",
          field: "reactivePowerMvar",
          actual: {
            plantMvar: row.reactivePowerMvar,
            nonzeroUnits,
          },
          expected: { plantMvar: 0, unitMvar: 0 },
        });
      }
    }

    if (violations.length) {
      findings.push({
        plantId: row.plantId,
        plantName: plant.name,
        day: row.day,
        violations,
      });
    }
  }

  const excluded = new Set(excludedRecords.map(key));
  const missingRecords = validated.records.filter((record) => !found.has(key(record)) && !excluded.has(key(record)));
  const recordsByRule = Object.fromEntries(
    (["plant_unit_total", "all_stopped_nonzero"] as const).map((code) => [
      code,
      findings.filter((row) => row.violations.some((violation) => violation.code === code)).length,
    ]),
  );

  return {
    mode: "read-only",
    policySource: "artifacts/api-server/DEMO_DATA.md",
    provenance: validated.provenance,
    historyBoundary: historyStart,
    counts: {
      requestedRecords: validated.records.length,
      auditedRecords: found.size,
      consistentRecords: found.size - findings.length,
      affectedRecords: findings.length,
      missingRecords: missingRecords.length,
      excludedRecords: excludedRecords.length,
      violations: findings.reduce((sum, row) => sum + row.violations.length, 0),
      recordsByRule,
    },
    findings,
    missingRecords,
    excludedRecords,
    warnings: [
      "Only source-marked simulated rows or exact operator-confirmed legacy unknown rows were audited; real and unrecognized sources are excluded even with a manifest.",
      "An empty automatic scope means no eligible marked simulated history, not proof that legacy history is consistent.",
      "Reactive values are compared at stored precision; only floating-point noise up to 1e-8 is tolerated.",
      "Missing requested rows are reported and are never generated or replaced. No writes, reseeding, or history refresh were performed.",
      "Plant reactive power is gross unit generation, not net grid exchange or auxiliary/grid reactive demand.",
    ],
  };
}

type ReadOnlyClient = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: ReactiveAuditRow[] }>;
};

export async function readScopedDemoReactiveRows(
  client: ReadOnlyClient,
  scope?: DemoScope,
): Promise<ReactiveAuditRow[]> {
  await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const result = await client.query(`
      SELECT r.plant_id AS "plantId", r.day::text AS day, r.source, r.units,
             r.reactive_power_mvar AS "reactivePowerMvar"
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
