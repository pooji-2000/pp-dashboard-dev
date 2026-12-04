import { pool } from "@workspace/db";
import { logger } from "../lib/logger";
import { seedPowerPlantDemoData } from "../lib/power-demo-data";

try {
  const result = await seedPowerPlantDemoData();
  logger.info(result, "Power plant dashboard demo history is ready");
} catch (error) {
  logger.error({ err: error }, "Failed to seed power plant dashboard demo history");
  process.exitCode = 1;
} finally {
  await pool.end();
}
