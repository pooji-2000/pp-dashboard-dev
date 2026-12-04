// @vitest-environment node
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/db/src/index.ts", async () => ({
  ...await import("../../../lib/db/src/schema/index.ts"),
  db: {},
}));
import { buildDailyRow, DEMO_DATA_START, DEMO_PLANTS } from "../../api-server/src/lib/power-demo-data";
import {
  auditDemoReactivePower,
  readScopedDemoReactiveRows,
  type ReactiveAuditRow,
} from "../../api-server/src/scripts/demoReactivePowerAudit";
import type { DemoScope } from "../../api-server/src/scripts/demoHoursAudit";

const today = "2026-10-19";
const plant = DEMO_PLANTS[0];
const row = (day = DEMO_DATA_START) => buildDailyRow(plant, day);
const scopeFor = (rows: ReactiveAuditRow[]): DemoScope => ({
  provenance: "operator-confirmed-demo-only",
  records: rows.map(({ plantId, day }) => ({ plantId, day })),
});
const audit = (rows: ReactiveAuditRow[], scope = scopeFor(rows)) =>
  auditDemoReactivePower(rows, scope, DEMO_PLANTS, DEMO_DATA_START, today);

describe("read-only demo reactive-power audit", () => {
  it("accepts corrected generated fixtures at unit-hundredth precision", () => {
    const rows = DEMO_PLANTS.flatMap((candidate) =>
      ["2026-01-21", "2026-02-28", "2026-06-30"].map((day) => buildDailyRow(candidate, day)),
    );
    const report = auditDemoReactivePower(rows, scopeFor(rows), DEMO_PLANTS, DEMO_DATA_START, today);
    expect(report.counts).toMatchObject({
      requestedRecords: rows.length,
      auditedRecords: rows.length,
      consistentRecords: rows.length,
      affectedRecords: 0,
      violations: 0,
      recordsByRule: { plant_unit_total: 0, all_stopped_nonzero: 0 },
    });
    expect(report.mode).toBe("read-only");
  });

  it("reports legacy independent plant totals and nonzero all-stopped generation", () => {
    const legacy = row();
    legacy.reactivePowerMvar += 0.37;
    const stopped = row("2026-01-22");
    for (const unit of stopped.units) {
      unit.status = "standby";
      unit.activePowerMW = 0;
      unit.reactivePowerMvar = 0;
    }
    stopped.reactivePowerMvar = 0.25;

    const report = audit([legacy, stopped]);
    expect(report.counts).toMatchObject({
      affectedRecords: 2,
      violations: 3,
      recordsByRule: { plant_unit_total: 2, all_stopped_nonzero: 1 },
    });
    expect(report.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        day: DEMO_DATA_START,
        violations: expect.arrayContaining([
          expect.objectContaining({ code: "plant_unit_total", actual: legacy.reactivePowerMvar }),
        ]),
      }),
      expect.objectContaining({
        day: "2026-01-22",
        violations: expect.arrayContaining([
          expect.objectContaining({ code: "all_stopped_nonzero" }),
        ]),
      }),
    ]));
    expect(legacy.reactivePowerMvar).not.toBe(
      legacy.units.reduce((sum, unit) => sum + unit.reactivePowerMvar, 0),
    );
  });

  it("tolerates only floating-point noise, not hundredth-level mismatches", () => {
    const fixture = row();
    fixture.reactivePowerMvar += 5e-9;
    expect(audit([fixture]).counts.affectedRecords).toBe(0);
    fixture.reactivePowerMvar += 0.01;
    const report = audit([fixture]);
    expect(report.counts.recordsByRule.plant_unit_total).toBe(1);
    expect(report.findings[0].violations[0]).toMatchObject({
      code: "plant_unit_total",
      expected: expect.objectContaining({
        unitReactivePowerMvar: fixture.units.reduce((sum, unit) => sum + unit.reactivePowerMvar, 0),
      }),
    });
  });

  it("excludes rows outside the exact manifest even when they use a demo plant ID", () => {
    const inScope = row();
    const outOfScope = row("2026-01-22");
    outOfScope.reactivePowerMvar = 999;
    outOfScope.units[0].reactivePowerMvar = 999;
    const unknown = { ...outOfScope, plantId: "unconfirmed-site" };

    const report = audit([inScope, outOfScope, unknown], scopeFor([inScope]));
    expect(report.counts).toMatchObject({ requestedRecords: 1, auditedRecords: 1, affectedRecords: 0 });
    expect(JSON.stringify(report)).not.toContain("unconfirmed-site");
    expect(report.findings).toEqual([]);
  });

  it("reports missing scoped rows without fabricating data", () => {
    const requested = row();
    const report = audit([], scopeFor([requested]));
    expect(report.counts).toMatchObject({
      requestedRecords: 1,
      auditedRecords: 0,
      affectedRecords: 0,
      missingRecords: 1,
    });
    expect(report.missingRecords).toEqual([{ plantId: plant.id, day: DEMO_DATA_START }]);
    expect(report).not.toHaveProperty("proposedRefresh");
  });

  it("uses an exact parameterized read-only query and rolls back", async () => {
    const fixture = row();
    const scope = scopeFor([fixture]);
    const query = vi.fn().mockResolvedValue({ rows: [] });
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [fixture] });
    expect(await readScopedDemoReactiveRows({ query }, scope)).toEqual([fixture]);
    expect(query.mock.calls[0][0]).toBe("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    expect(query.mock.calls[1][0]).toContain("jsonb_to_recordset($1::jsonb)");
    expect(query.mock.calls[1][0]).toContain('r.day = scope.day');
    expect(query.mock.calls[1][0]).toContain('r.reactive_power_mvar AS "reactivePowerMvar"');
    expect(query.mock.calls[1][1]).toEqual([JSON.stringify(scope.records)]);
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("offers read-only command help and rejects malformed arguments without a database", () => {
    const cwd = new URL("../../api-server/", import.meta.url);
    const env = { ...process.env };
    delete env.DATABASE_URL;
    const help = spawnSync(
      "pnpm",
      ["exec", "tsx", "src/scripts/auditPowerDashboardReactive.ts", "--help"],
      { cwd, env, encoding: "utf8" },
    );
    expect(help.status, help.stderr).toBe(0);
    expect(help.stdout).toContain("Never writes, generates missing readings, or refreshes history.");

    const invalid = spawnSync(
      "pnpm",
      ["exec", "tsx", "src/scripts/auditPowerDashboardReactive.ts", "--scope"],
      { cwd, env, encoding: "utf8" },
    );
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain("Usage:");
  });

  it("rolls back when the SELECT fails", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    query.mockResolvedValueOnce({ rows: [] }).mockRejectedValueOnce(new Error("unavailable"));
    await expect(readScopedDemoReactiveRows({ query }, scopeFor([row()]))).rejects.toThrow("unavailable");
    expect(query.mock.calls.map(([sql]) => sql)).toHaveLength(3);
    expect(query.mock.calls[2][0]).toBe("ROLLBACK");
  });
});
