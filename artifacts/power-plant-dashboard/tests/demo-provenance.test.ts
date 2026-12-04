// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";

vi.mock("../../../lib/db/src/index.ts", async () => ({
  ...await import("../../../lib/db/src/schema/index.ts"),
  db: {},
}));
import { plantDailyRecordsTable } from "../../../lib/db/src/schema/powerPlants";
import { buildDailyRow, DEMO_DATA_START, DEMO_PLANTS } from "../../api-server/src/lib/power-demo-data";
import {
  auditDemoHours, readScopedDemoRows, storedDemoScope,
  type AuditRow, type DemoScope,
} from "../../api-server/src/scripts/demoHoursAudit";
import {
  auditDemoReactivePower, readScopedDemoReactiveRows,
  type ReactiveAuditRow,
} from "../../api-server/src/scripts/demoReactivePowerAudit";

const today = "2026-11-03";
const row = () => buildDailyRow(DEMO_PLANTS[0], DEMO_DATA_START);

describe("trusted daily lineage", () => {
  it("defaults absent/imported/legacy lineage to unknown, never simulated", () => {
    expect(plantDailyRecordsTable.source.default).toBe("unknown");
    expect(plantDailyRecordsTable.source.notNull).toBe(true);
    expect(getTableConfig(plantDailyRecordsTable).checks.map((check) => check.name))
      .toContain("plant_daily_records_source_check");
    expect(row().source).toBe("simulated");
  });

  for (const [name, audit] of [
    ["hours", auditDemoHours],
    ["reactive", auditDemoReactivePower],
  ] as const) {
    it(`${name}: automatic scopes exclude real, unknown, absent and unrecognized sources`, () => {
      const base = row();
      // Deliberately broken fixtures prove no violations or refresh candidates
      // can leak from an ineligible source, even at the pure audit boundary.
      base.units[0].operatingHours = 99;
      base.reactivePowerMvar = -99;
      const rows = ["simulated", "real", "unknown", undefined, null, "demo"]
        .map((source, index) => ({ ...base, source, day: `2026-01-${21 + index}` }));
      const before = structuredClone(rows);
      const report = audit(rows as (AuditRow & ReactiveAuditRow)[], storedDemoScope(rows), DEMO_PLANTS, DEMO_DATA_START, today);
      expect(report.counts).toMatchObject({ auditedRecords: 1, excludedRecords: 5, missingRecords: 0 });
      expect(report.findings.map((finding) => finding.day)).toEqual(["2026-01-21"]);
      if ("proposedRefresh" in report) {
        expect(report.proposedRefresh?.exactRecords).toEqual([{ plantId: base.plantId, day: base.day }]);
      }
      expect(rows).toEqual(before);
    });

    it(`${name}: explicit operator confirmation permits only exact legacy unknown rows, never real`, () => {
      const rows = [
        { ...row(), source: "unknown" as const },
        { ...row(), source: "real" as const, day: "2026-01-22" },
        { ...row(), source: "unknown" as const, day: "2026-01-23" },
      ];
      const scope: DemoScope = {
        provenance: "operator-confirmed-demo-only",
        records: rows.slice(0, 2).map(({ plantId, day }) => ({ plantId, day })),
      };
      const report = audit(rows, scope, DEMO_PLANTS, DEMO_DATA_START, today);
      expect(report.counts).toMatchObject({ requestedRecords: 2, auditedRecords: 1, excludedRecords: 1, missingRecords: 0 });
      expect(report.excludedRecords).toEqual([{ plantId: rows[1].plantId, day: rows[1].day }]);
    });

    it(`${name}: an empty automatic scope does not fabricate coverage`, () => {
      const report = audit([], storedDemoScope([]), DEMO_PLANTS, DEMO_DATA_START, today);
      expect(report.counts.auditedRecords).toBe(0);
      expect(report.warnings.join(" ")).toContain("no eligible marked simulated history");
    });
  }

  for (const [name, read] of [
    ["hours", readScopedDemoRows],
    ["reactive", readScopedDemoReactiveRows],
  ] as const) {
    it(`${name}: automatic SQL requires positive lineage within a read-only snapshot`, async () => {
      const fixture = row();
      const query = vi.fn().mockResolvedValue({ rows: [] })
        .mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [fixture] });
      expect(await read({ query })).toEqual([fixture]);
      expect(query.mock.calls[0][0]).toContain("REPEATABLE READ READ ONLY");
      expect(query.mock.calls[1][0]).toContain("WHERE r.source = 'simulated'");
      expect(query.mock.calls[1][0]).toContain("r.source");
      expect(query.mock.calls[1][0]).not.toContain("jsonb_to_recordset");
      expect(query.mock.calls[1][1]).toEqual([]);
      expect(query.mock.calls[2][0]).toBe("ROLLBACK");
      expect(query).toHaveBeenCalledTimes(3);
    });

    it(`${name}: automatic query failure fails closed and rolls back`, async () => {
      const query = vi.fn().mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error("source column unavailable"))
        .mockResolvedValueOnce({ rows: [] });
      await expect(read({ query })).rejects.toThrow("source column unavailable");
      expect(query.mock.calls[2][0]).toBe("ROLLBACK");
      expect(query).toHaveBeenCalledTimes(3);
    });
  }
});
