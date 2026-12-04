import { readFile } from "node:fs/promises";
import {
  auditDemoReactivePower,
  readScopedDemoReactiveRows,
} from "./demoReactivePowerAudit";
import { parseDemoScope, storedDemoScope } from "./demoHoursAudit";

const usage = `Read-only simulated daily reactive-power audit
Usage: pnpm --filter @workspace/api-server audit:demo-reactive [--scope /absolute/path/demo-scope.json]
Without a scope file, selects only rows explicitly marked source=simulated.
Scope: {"provenance":"operator-confirmed-demo-only","records":[{"plantId":"yugadhanavi","day":"2026-01-21"}]}
Confirm every listed record is simulated using seed/import ownership records.
Do not include real or unknown-source telemetry. See artifacts/api-server/DEMO_DATA.md.
Prints JSON to stdout. Exit 0 = eligible rows consistent; 1 = command failure; 2 = inconsistencies, missing, excluded or no eligible records.
Never writes, generates missing readings, or refreshes history.`;

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(usage);
    return;
  }
  if (args.length !== 0 && (args.length !== 2 || args[0] !== "--scope")) throw new Error(usage);
  // Validate the explicit manifest before opening a database connection.
  const input: unknown = args.length ? JSON.parse(await readFile(args[1], "utf8")) : undefined;
  const { DEMO_DATA_START, DEMO_PLANTS } = await import("../lib/power-demo-data");
  const today = new Date().toISOString().slice(0, 10);
  const scope = args.length ? parseDemoScope(input, DEMO_PLANTS, DEMO_DATA_START, today) : undefined;
  if (scope && scope.provenance !== "operator-confirmed-demo-only") throw new Error("Scope files require operator-confirmed-demo-only provenance.");
  const { pool } = await import("@workspace/db");
  try {
    const client = await pool.connect();
    try {
      const rows = await readScopedDemoReactiveRows(client, scope);
      const report = auditDemoReactivePower(rows, scope ?? storedDemoScope(rows), DEMO_PLANTS, DEMO_DATA_START, today);
      console.log(JSON.stringify(report, null, 2));
      if (report.counts.affectedRecords || report.counts.missingRecords || report.counts.excludedRecords || !report.counts.auditedRecords) process.exitCode = 2;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && (
    error.message.startsWith("Scope ") ||
    error.message.startsWith("Duplicate scope") ||
    error.message === usage
  )
    ? error.message
    : "Demo reactive-power audit failed. Check the scope file and database access; no history was changed.");
  process.exitCode = 1;
});
