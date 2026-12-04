import {
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export type StoredUnit = {
  id: string;
  name: string;
  type: string;
  status: "running" | "standby" | "maintenance" | "offline";
  activePowerMW: number;
  reactivePowerMvar: number;
  generationMWh: number;
  operatingHours: number;
  stoppedHours: number;
  synchronizedHours: number;
  availabilityPct: number;
  temperatureC: number;
  vibration: number;
  lubePressureBar: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  waterFlowM3s: number;
  netHeadM: number;
  faultCode: string | null;
};

export type StoredMetrics = Record<string, number>;
export type DailyRecordSource = "simulated" | "real" | "unknown";

export const powerPlantsTable = pgTable("power_plants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  country: text("country").notNull(),
  technology: text("technology").notNull(),
  capacityMW: doublePrecision("capacity_mw").notNull(),
  unitNames: jsonb("unit_names").$type<string[]>().notNull(),
  timezone: text("timezone").notNull(),
  monthlyTargetMWh: doublePrecision("monthly_target_mwh").notNull(),
  fuelType: text("fuel_type").notNull(),
  fuelUnit: text("fuel_unit").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const plantDailyRecordsTable = pgTable(
  "plant_daily_records",
  {
    id: serial("id").primaryKey(),
    plantId: text("plant_id")
      .notNull()
      .references(() => powerPlantsTable.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    // Only trusted writers may assert lineage. Missing/legacy lineage is never demo.
    source: text("source").$type<DailyRecordSource>().notNull().default("unknown"),
    generationMWh: doublePrecision("generation_mwh").notNull(),
    exportMWh: doublePrecision("export_mwh").notNull(),
    activePowerMW: doublePrecision("active_power_mw").notNull(),
    reactivePowerMvar: doublePrecision("reactive_power_mvar").notNull(),
    auxiliaryPowerMW: doublePrecision("auxiliary_power_mw").notNull(),
    auxiliaryConsumptionMWh: doublePrecision("auxiliary_consumption_mwh").notNull(),
    gridImportMWh: doublePrecision("grid_import_mwh").notNull(),
    plantFactorPct: doublePrecision("plant_factor_pct").notNull(),
    availabilityPct: doublePrecision("availability_pct").notNull(),
    runningUnits: integer("running_units").notNull(),
    fuelConsumption: doublePrecision("fuel_consumption").notNull(),
    fuelStockM3: doublePrecision("fuel_stock_m3").notNull(),
    dmWaterStockM3: doublePrecision("dm_water_stock_m3").notNull(),
    dmWaterConsumptionM3: doublePrecision("dm_water_consumption_m3").notNull(),
    windSpeedMps: doublePrecision("wind_speed_mps").notNull(),
    windDirectionDeg: doublePrecision("wind_direction_deg").notNull(),
    waterLevelM: doublePrecision("water_level_m").notNull(),
    waterFlowM3s: doublePrecision("water_flow_m3s").notNull(),
    netHeadM: doublePrecision("net_head_m").notNull(),
    synchronizedHours: doublePrecision("synchronized_hours").notNull(),
    trips: integer("trips").notNull(),
    outageHours: doublePrecision("outage_hours").notNull(),
    lostEnergyMWh: doublePrecision("lost_energy_mwh").notNull(),
    specificFuelConsumption: doublePrecision("specific_fuel_consumption").notNull(),
    heatRateKjKwh: doublePrecision("heat_rate_kj_kwh").notNull(),
    estimatedRevenueUsd: doublePrecision("estimated_revenue_usd").notNull(),
    estimatedOperatingCostUsd: doublePrecision("estimated_operating_cost_usd").notNull(),
    units: jsonb("units").$type<StoredUnit[]>().notNull(),
    metrics: jsonb("metrics").$type<StoredMetrics>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("plant_daily_records_source_check", sql`${table.source} in ('simulated', 'real', 'unknown')`),
    uniqueIndex("plant_daily_records_plant_day_unique").on(table.plantId, table.day),
    index("plant_daily_records_day_idx").on(table.day),
  ],
);

export const plantEventsTable = pgTable(
  "power_plant_events",
  {
    id: text("id").primaryKey(),
    plantId: text("plant_id")
      .notNull()
      .references(() => powerPlantsTable.id, { onDelete: "cascade" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    severity: text("severity").notNull(),
    category: text("category").notNull(),
    message: text("message").notNull(),
    durationHours: doublePrecision("duration_hours").notNull(),
    lostEnergyMWh: doublePrecision("lost_energy_mwh").notNull(),
    status: text("status").notNull(),
  },
  (table) => [
    index("power_plant_events_plant_time_idx").on(table.plantId, table.occurredAt),
    index("power_plant_events_time_idx").on(table.occurredAt),
  ],
);

export type PowerPlant = typeof powerPlantsTable.$inferSelect;
export type PlantDailyRecord = typeof plantDailyRecordsTable.$inferSelect;
export type PlantEventRecord = typeof plantEventsTable.$inferSelect;
