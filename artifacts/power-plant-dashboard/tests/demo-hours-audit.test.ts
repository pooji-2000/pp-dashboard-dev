// @vitest-environment node
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/db/src/index.ts", async () => ({
  ...await import("../../../lib/db/src/schema/index.ts"),
  db: {},
}));
import { buildDailyRow, DEMO_DATA_START, DEMO_PLANTS } from "../../api-server/src/lib/power-demo-data";
import {
  getVerifiedUnitRating, VERIFIED_UNIT_RATINGS_MW,
} from "../../api-server/src/lib/verified-unit-ratings";
import {
  auditDemoHours, parseDemoScope, readScopedDemoRows,
  type AuditRow, type DemoScope,
} from "../../api-server/src/scripts/demoHoursAudit";

const today = "2026-10-19";
const plant = DEMO_PLANTS[0];
const row = (day = DEMO_DATA_START) => buildDailyRow(plant, day);
const scopeFor = (rows: AuditRow[]): DemoScope => ({
  provenance: "operator-confirmed-demo-only",
  records: rows.map(({ plantId, day }) => ({ plantId, day })),
});
const audit = (rows: AuditRow[], scope = scopeFor(rows)) =>
  auditDemoHours(rows, scope, DEMO_PLANTS, DEMO_DATA_START, today);

describe("read-only demo hours audit", () => {
  it("accepts corrected rows across every plant, including floating-point residuals", () => {
    const rows = DEMO_PLANTS.flatMap((plant) => ["2026-01-21", "2026-02-28", "2026-06-30"]
      .map((day) => buildDailyRow(plant, day)));
    const report = audit(rows);
    expect(report.counts.auditedRecords).toBe(rows.length);
    expect(report.counts.affectedRecords).toBe(0);
    expect(report.counts.violations).toBe(0);
    expect(report.ratingComparisons.verified).toBe(0);
    expect(report.ratingComparisons.illustrative).toBeGreaterThan(0);
    expect(report.ratingAssessment).toContain("No verified unit nameplate ratings are on file");
    expect(report.counts.recordsByRule).toMatchObject({
      unit_power_rating: 0,
      unit_energy_rating: 0,
    });
    expect(report.proposedRefresh).toBeNull();
  });

  it("reports legacy per-unit MW and rating-times-hours MWh overruns as illustrative findings", () => {
    const legacy = row();
    const running = legacy.units.find((unit) => unit.status === "running")!;
    const unitName = plant.unitNames.find((name) => `${plant.id}-${name}` === running.id)!;
    const ratingMW = plant.unitRatingsMW[unitName];
    running.activePowerMW = ratingMW + 0.5;
    running.generationMWh = ratingMW * running.operatingHours + 1;
    const beforeAudit = structuredClone(legacy);

    const report = audit([legacy]);
    expect(report.counts.recordsByRule).toMatchObject({
      unit_power_rating: 1,
      unit_energy_rating: 1,
    });
    expect(report.findings[0].violations).toContainEqual(expect.objectContaining({
      code: "unit_power_rating",
      field: "activePowerMW",
      unitId: running.id,
      actual: ratingMW + 0.5,
      expected: expect.objectContaining({
        illustrativeRatingMW: ratingMW,
        ratingBasis: "illustrative-simulator-assumption",
      }),
    }));
    expect(report.findings[0].violations).toContainEqual(expect.objectContaining({
      code: "unit_energy_rating",
      field: "generationMWh",
      unitId: running.id,
      expected: expect.objectContaining({
        illustrativeRatingMW: ratingMW,
        ratingBasis: "illustrative-simulator-assumption",
        operatingHours: running.operatingHours,
      }),
    }));
    expect(report.ratingComparisons).toEqual({
      verified: 0,
      illustrative: plant.unitNames.length,
    });
    expect(report.ratingAssessment).toContain("No verified unit nameplate ratings are on file");
    expect(report.warnings.join(" ")).toContain("not evidence of an equipment fault");
    expect(legacy).toEqual(beforeAudit);
  });

  it("floors fractional illustrative ratings to hundredths for both power and energy limits", () => {
    const windPlant = DEMO_PLANTS.find((candidate) => candidate.id === "pawandanavi")!;
    const fixture = buildDailyRow(windPlant, DEMO_DATA_START);
    const unit = fixture.units[0];
    unit.status = "running";
    unit.operatingHours = 1.01;
    unit.stoppedHours = 22.99;
    unit.activePowerMW = 0.83;
    unit.generationMWh = 0.84;
    const scope = scopeFor([fixture]);
    const allowed = auditDemoHours([fixture], scope, DEMO_PLANTS, DEMO_DATA_START, today);
    expect(allowed.counts.recordsByRule.unit_power_rating).toBe(0);
    expect(allowed.counts.recordsByRule.unit_energy_rating).toBe(0);

    unit.activePowerMW = 0.84;
    unit.generationMWh = 0.85;
    const over = auditDemoHours([fixture], scope, DEMO_PLANTS, DEMO_DATA_START, today);
    expect(over.counts.recordsByRule.unit_power_rating).toBe(1);
    expect(over.counts.recordsByRule.unit_energy_rating).toBe(1);
    expect(over.findings[0].violations).toContainEqual(expect.objectContaining({
      code: "unit_power_rating",
      expected: expect.objectContaining({ maximumMW: 0.83 }),
    }));
    expect(over.findings[0].violations).toContainEqual(expect.objectContaining({
      code: "unit_energy_rating",
      expected: expect.objectContaining({ maximumMWh: 0.84 }),
    }));
  });

  it("reports verified and illustrative comparisons separately when documented ratings exist", () => {
    const fixture = row();
    const unitName = plant.unitNames[0];
    const unit = fixture.units.find((item) => item.id === `${plant.id}-${unitName}`)!;
    const verifiedRating = plant.unitRatingsMW[unitName];
    const evidence = { document: "operator nameplate fixture", pageOrSection: "Unit rating" };
    VERIFIED_UNIT_RATINGS_MW[plant.id] = {
      ...VERIFIED_UNIT_RATINGS_MW[plant.id],
      [unitName]: { ratingMW: verifiedRating, evidence },
    };
    unit.activePowerMW = verifiedRating + 1;

    try {
      const report = audit([fixture]);
      expect(report.ratingComparisons).toEqual({
        verified: 1,
        illustrative: plant.unitNames.length - 1,
      });
      expect(report.ratingAssessment).toContain("1 unit comparisons use evidence-backed nameplate ratings");
      expect(report.findings[0].violations).toContainEqual(expect.objectContaining({
        code: "unit_power_rating",
        expected: expect.objectContaining({
          ratingMW: verifiedRating,
          ratingBasis: "verified-nameplate",
          nameplateEvidence: evidence,
        }),
      }));
    } finally {
      delete VERIFIED_UNIT_RATINGS_MW[plant.id];
    }
  });

  it("rejects verified ratings without a usable document citation", () => {
    VERIFIED_UNIT_RATINGS_MW[plant.id] = {
      [plant.unitNames[0]]: {
        ratingMW: plant.unitRatingsMW[plant.unitNames[0]],
        evidence: { document: " ", pageOrSection: "Unit rating" },
      },
    };
    try {
      expect(() => getVerifiedUnitRating(plant.id, plant.unitNames[0]))
        .toThrow("requires a positive MW rating and a nameplate document citation");
    } finally {
      delete VERIFIED_UNIT_RATINGS_MW[plant.id];
    }
  });

  it("detects legacy clocks, sync overruns and coarse site totals with field evidence", () => {
    const legacy = row();
    Object.assign(legacy.units[0], { status: "running", operatingHours: 23.75, stoppedHours: 1, synchronizedHours: 24 });
    legacy.metrics.unitOperatingHours = 23.8;
    legacy.metrics.unitStoppedHours = 1;
    legacy.synchronizedHours = 25;
    const before = structuredClone(legacy);
    const report = audit([legacy]);
    expect(report.counts.affectedRecords).toBe(1);
    expect(report.counts.recordsByRule).toMatchObject({
      unit_clock: 1, synchronized_bounds: 1, site_unit_totals: 1,
    });
    expect(report.findings[0]).toMatchObject({ plantId: plant.id, day: DEMO_DATA_START, plantName: plant.name });
    expect(report.findings[0].violations).toContainEqual(expect.objectContaining({
      code: "synchronized_bounds", unitId: legacy.units[0].id, actual: 24,
    }));
    expect(legacy).toEqual(before);
  });

  it("proposes exact bad records and per-plant bounds without including corrected gaps or missing days", () => {
    const old = row("2026-01-21");
    old.units[0].operatingHours = 25;
    const corrected = row("2026-01-22");
    const laterOld = buildDailyRow(DEMO_PLANTS[1], "2026-01-25");
    laterOld.metrics.unitStoppedHours += 0.01;
    const missing = { plantId: plant.id, day: "2026-01-23" };
    const scope = scopeFor([old, corrected, laterOld]);
    scope.records.push(missing);
    const report = audit([laterOld, corrected, old], scope);
    expect(report.counts).toMatchObject({
      requestedRecords: 4, auditedRecords: 3, affectedRecords: 2,
      consistentRecords: 1, affectedPlants: 2, affectedDates: 2, missingRecords: 1,
    });
    expect(report.missingRecords).toEqual([missing]);
    expect(report.proposedRefresh).toMatchObject({
      from: "2026-01-21", to: "2026-01-25",
      exactRecords: expect.arrayContaining([
        { plantId: plant.id, day: "2026-01-21" },
        { plantId: DEMO_PLANTS[1].id, day: "2026-01-25" },
      ]),
      perPlant: expect.arrayContaining([
        { plantId: plant.id, from: "2026-01-21", to: "2026-01-21", affectedRecords: 1 },
      ]),
    });
    expect(report.proposedRefresh!.exactRecords).toHaveLength(2);
    expect(report.warnings.join(" ")).toContain("not only hours");
  });

  it("never reports real/unknown-source rows outside the explicit manifest, even under a demo plant ID", () => {
    const demo = row();
    const real = row("2026-01-22");
    real.units[0].activePowerMW = 100_000;
    real.units[0].generationMWh = 100_000;
    const unknown = { ...real, plantId: "real-site" };
    const report = audit([demo, real, unknown], scopeFor([demo]));
    expect(report.counts.auditedRecords).toBe(1);
    expect(report.counts.affectedRecords).toBe(0);
    expect(report.counts.recordsByRule.unit_power_rating).toBe(0);
    expect(report.counts.recordsByRule.unit_energy_rating).toBe(0);
    expect(JSON.stringify(report)).not.toContain("real-site");
    expect(report.findings).toEqual([]);
  });

  it.each([
    { operatingHours: -1, stoppedHours: 25 },
    { operatingHours: NaN, stoppedHours: 24 },
    { operatingHours: 24, stoppedHours: Infinity },
    { status: "maintenance", operatingHours: 1, stoppedHours: 23 },
    { status: "standby", operatingHours: 1, stoppedHours: 23 },
    { status: "offline", operatingHours: 1, stoppedHours: 23 },
  ])("flags invalid clocks: %j", (values) => {
    const fixture = row();
    Object.assign(fixture.units[0], values);
    expect(audit([fixture]).counts.recordsByRule.unit_clock).toBe(1);
  });

  it.each([-0.01, 24.01, NaN, Infinity])("flags invalid synchronization: %s", (hours) => {
    const fixture = row();
    fixture.units[0].synchronizedHours = hours;
    expect(audit([fixture]).counts.recordsByRule.synchronized_bounds).toBe(1);
  });

  it("requires stopped units and renewable units to have zero synchronized hours", () => {
    const fixture = row();
    Object.assign(fixture.units[0], { status: "standby", operatingHours: 0, stoppedHours: 24, synchronizedHours: 1 });
    const wind = buildDailyRow(DEMO_PLANTS.find((p) => p.technology === "Wind")!, DEMO_DATA_START);
    Object.assign(wind.units[0], { status: "running", operatingHours: 24, stoppedHours: 0, synchronizedHours: 1 });
    expect(audit([fixture, wind]).counts.recordsByRule.synchronized_bounds).toBe(2);
  });

  it("does not invent units or hours when unit inventory or site metrics are missing", () => {
    const fixture = row();
    fixture.units = [];
    delete fixture.metrics.unitOperatingHours;
    const report = audit([fixture]);
    expect(report.counts.recordsByRule.unit_inventory).toBe(1);
    expect(report.counts.recordsByRule.site_unit_totals).toBe(1);
    expect(fixture.units).toEqual([]);
    expect(report.findings[0].violations).toContainEqual(expect.objectContaining({
      field: "metrics.unitOperatingHours", actual: undefined,
    }));
  });

  it("returns no refresh for missing-only history and never generates missing readings", () => {
    const report = audit([], scopeFor([row()]));
    expect(report.counts).toMatchObject({ auditedRecords: 0, missingRecords: 1, affectedRecords: 0 });
    expect(report.proposedRefresh).toBeNull();
  });

  it.each([
    null, {}, { provenance: "real", records: [row()] },
    { provenance: "operator-confirmed-demo-only", records: [] },
    scopeFor([{ ...row(), plantId: "real-site" }]),
    scopeFor([{ ...row(), day: "2026-01-20" }]),
    scopeFor([{ ...row(), day: "2026-02-30" }]),
    scopeFor([{ ...row(), day: "2026-10-20" }]),
    scopeFor([row(), row()]),
  ])("fails closed for unsafe or invalid scope: %j", (input) => {
    expect(() => parseDemoScope(input, DEMO_PLANTS, DEMO_DATA_START, today)).toThrow();
  });

  it("uses a parameterized exact-record SELECT in a read-only snapshot and rolls back", async () => {
    const fixture = row();
    const query = vi.fn().mockResolvedValue({ rows: [] });
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [fixture] });
    const scope = scopeFor([fixture]);
    expect(await readScopedDemoRows({ query }, scope)).toEqual([fixture]);
    expect(query.mock.calls[0][0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(query.mock.calls[1][0]).toContain("jsonb_to_recordset($1::jsonb)");
    expect(query.mock.calls[1][0]).toContain('r.day = scope.day');
    expect(query.mock.calls[1][1]).toEqual([JSON.stringify(scope.records)]);
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("rolls back when the SELECT fails rather than attempting a write or a seed", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error("unavailable"));
    await expect(readScopedDemoRows({ query }, scopeFor([row()]))).rejects.toThrow("unavailable");
    expect(query.mock.calls.map(([sql]) => sql)).toHaveLength(3);
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
  });

  it("offers help and rejects malformed arguments without a database environment", () => {
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const cwd = new URL("../../api-server/", import.meta.url);
    const help = spawnSync("pnpm", ["exec", "tsx", "src/scripts/auditPowerDashboardHours.ts", "--help"], { cwd, env, encoding: "utf8" });
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("Never writes or reseeds");
    const invalid = spawnSync("pnpm", ["exec", "tsx", "src/scripts/auditPowerDashboardHours.ts", "--scope"], { cwd, env, encoding: "utf8" });
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("Usage:");
  });
});
