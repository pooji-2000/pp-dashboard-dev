import { and, asc, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { Router, type IRouter, type Request } from "express";
import type {} from "pino-http";
import {
  db,
  plantDailyRecordsTable,
  plantEventsTable,
  powerPlantsTable,
  type PlantDailyRecord,
  type PowerPlant,
  type StoredUnit,
} from "@workspace/db";
import {
  GetPlantDashboardQueryParams,
  GetPlantDashboardResponse,
  GetPlantEventsQueryParams,
  GetPlantEventsResponse,
  GetPlantsQueryParams,
  GetPlantsResponse,
  GetPortfolioDashboardQueryParams,
  GetPortfolioDashboardResponse,
} from "@workspace/api-zod";
import { DEMO_DATA_START, findPlant, listSeededPlants } from "../lib/power-demo-data";
import {
  getHourlyPowerTrend,
  getUnitPowerTrend,
  getLivePlantState,
  getSimulatedDailyEnergy,
  type SimulatedDailyEnergy,
} from "../lib/power-simulation";

const router: IRouter = Router();

type SelectedDailyRow = {
  plantId: string;
  day: string;
  generationMWh: number;
  exportMWh: number;
  activePowerMW: number;
  reactivePowerMvar: number;
  auxiliaryConsumptionMWh: number;
  gridImportMWh: number;
  plantFactorPct: number;
  availabilityPct: number;
  runningUnits: number;
  fuelConsumption: number;
  fuelStockM3: number;
  dmWaterStockM3: number;
  dmWaterConsumptionM3: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  waterLevelM: number;
  waterFlowM3s: number;
  netHeadM: number;
  synchronizedHours: number;
  trips: number;
  outageHours: number;
  lostEnergyMWh: number;
  specificFuelConsumption: number;
  heatRateKjKwh: number;
  estimatedRevenueUsd: number;
  estimatedOperatingCostUsd: number;
  units: StoredUnit[];
  metrics: Record<string, number>;
};

function parseDate(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(Number.NaN);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date
    : new Date(Number.NaN);
}

function withParsedDates(query: Request["query"]) {
  return {
    ...query,
    startDate: parseDate(query.startDate),
    endDate: parseDate(query.endDate),
  };
}

function toDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

function endOfDay(day: string): Date {
  return new Date(`${day}T23:59:59.999Z`);
}

function dayCountInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function daysBetweenInclusive(start: string, end: string): number {
  if (end < start) return 0;
  return Math.floor((dayDate(end).getTime() - dayDate(start).getTime()) / 86_400_000) + 1;
}

function monthTargetForRange(monthlyTarget: number, start: string, end: string): number {
  if (end < start) return 0;
  let target = 0;
  let cursor = dayDate(start);
  const finish = dayDate(end);
  while (cursor <= finish) {
    const year = cursor.getUTCFullYear();
    const monthIndex = cursor.getUTCMonth();
    const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 0));
    const lastDay = monthEnd < finish ? monthEnd : finish;
    const overlapDays = daysBetweenInclusive(toDay(cursor), toDay(lastDay));
    target += (monthlyTarget * overlapDays) / dayCountInMonth(year, monthIndex + 1);
    cursor = new Date(Date.UTC(year, monthIndex + 1, 1));
  }
  return target;
}

function intersectingDataRange(startDate: Date, endDate: Date) {
  const requestedStart = toDay(startDate);
  const requestedEnd = toDay(endDate);
  const today = toDay(new Date());
  const effectiveStart = requestedStart < DEMO_DATA_START ? DEMO_DATA_START : requestedStart;
  const effectiveEnd = requestedEnd > today ? today : requestedEnd;
  const hasAnyData = effectiveStart <= effectiveEnd && requestedEnd >= DEMO_DATA_START && requestedStart <= today;
  const dataStatus = !hasAnyData
    ? "empty"
    : requestedStart < DEMO_DATA_START || requestedEnd > today
      ? "partial"
      : "available";
  const message =
    dataStatus === "empty"
      ? requestedEnd < DEMO_DATA_START
        ? `No simulated history is available before ${DEMO_DATA_START}.`
        : `No simulated history is available after ${today}.`
      : dataStatus === "partial"
        ? `Demo history covers ${DEMO_DATA_START} through ${today}; dates outside that window have no data.`
        : null;

  return {
    requestedStart,
    requestedEnd,
    effectiveStart,
    effectiveEnd,
    hasAnyData,
    dataStatus,
    message,
  };
}

async function getSelectedRows(
  plantIds: string[],
  start: string,
  end: string,
): Promise<SelectedDailyRow[]> {
  if (plantIds.length === 0 || end < start) return [];
  return db
    .select({
      plantId: plantDailyRecordsTable.plantId,
      day: plantDailyRecordsTable.day,
      generationMWh: plantDailyRecordsTable.generationMWh,
      exportMWh: plantDailyRecordsTable.exportMWh,
      activePowerMW: plantDailyRecordsTable.activePowerMW,
      reactivePowerMvar: plantDailyRecordsTable.reactivePowerMvar,
      auxiliaryConsumptionMWh: plantDailyRecordsTable.auxiliaryConsumptionMWh,
      gridImportMWh: plantDailyRecordsTable.gridImportMWh,
      plantFactorPct: plantDailyRecordsTable.plantFactorPct,
      availabilityPct: plantDailyRecordsTable.availabilityPct,
      runningUnits: plantDailyRecordsTable.runningUnits,
      fuelConsumption: plantDailyRecordsTable.fuelConsumption,
      fuelStockM3: plantDailyRecordsTable.fuelStockM3,
      dmWaterStockM3: plantDailyRecordsTable.dmWaterStockM3,
      dmWaterConsumptionM3: plantDailyRecordsTable.dmWaterConsumptionM3,
      windSpeedMps: plantDailyRecordsTable.windSpeedMps,
      windDirectionDeg: plantDailyRecordsTable.windDirectionDeg,
      waterLevelM: plantDailyRecordsTable.waterLevelM,
      waterFlowM3s: plantDailyRecordsTable.waterFlowM3s,
      netHeadM: plantDailyRecordsTable.netHeadM,
      synchronizedHours: plantDailyRecordsTable.synchronizedHours,
      trips: plantDailyRecordsTable.trips,
      outageHours: plantDailyRecordsTable.outageHours,
      lostEnergyMWh: plantDailyRecordsTable.lostEnergyMWh,
      specificFuelConsumption: plantDailyRecordsTable.specificFuelConsumption,
      heatRateKjKwh: plantDailyRecordsTable.heatRateKjKwh,
      estimatedRevenueUsd: plantDailyRecordsTable.estimatedRevenueUsd,
      estimatedOperatingCostUsd: plantDailyRecordsTable.estimatedOperatingCostUsd,
      units: plantDailyRecordsTable.units,
      metrics: plantDailyRecordsTable.metrics,
    })
    .from(plantDailyRecordsTable)
    .where(
      and(
        inArray(plantDailyRecordsTable.plantId, plantIds),
        gte(plantDailyRecordsTable.day, start),
        lte(plantDailyRecordsTable.day, end),
      ),
    )
    .orderBy(asc(plantDailyRecordsTable.day), asc(plantDailyRecordsTable.plantId));
}

function groupRowsByPlant(rows: SelectedDailyRow[]): Map<string, SelectedDailyRow[]> {
  const grouped = new Map<string, SelectedDailyRow[]>();
  for (const row of rows) {
    const current = grouped.get(row.plantId) ?? [];
    current.push(row);
    grouped.set(row.plantId, current);
  }
  return grouped;
}

function total<T extends keyof SelectedDailyRow>(rows: SelectedDailyRow[], field: T): number {
  return rows.reduce((sum, row) => sum + Number(row[field] ?? 0), 0);
}

function mean<T extends keyof SelectedDailyRow>(rows: SelectedDailyRow[], field: T): number {
  if (!rows.length) return 0;
  return total(rows, field) / rows.length;
}

function sumUnitValue(
  rows: SelectedDailyRow[],
  unitName: string,
  field: "generationMWh" | "synchronizedHours" | "operatingHours" | "stoppedHours",
): number {
  return rows.reduce(
    (sum, row) => sum + (row.units.find((unit) => unit.name === unitName)?.[field] ?? 0),
    0,
  );
}

function selectedUnitGeneration(
  rows: SelectedDailyRow[],
  unitName: string,
  todayEnergy?: SimulatedDailyEnergy,
): number {
  const historicalRows = todayEnergy ? rows.filter((row) => row.day !== todayEnergy.day) : rows;
  return sumUnitValue(historicalRows, unitName, "generationMWh") + (todayEnergy?.unitGenerationMWh[unitName] ?? 0);
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function fuelToM3Equivalent(plant: PowerPlant, quantity: number): number {
  if (plant.fuelUnit === "L") return quantity / 1000;
  if (plant.fuelUnit === "kg") return quantity / 850;
  return plant.fuelUnit === "m³" ? quantity : 0;
}

async function latestStoredRecord(plantId: string): Promise<PlantDailyRecord | null> {
  const [record] = await db
    .select()
    .from(plantDailyRecordsTable)
    .where(eq(plantDailyRecordsTable.plantId, plantId))
    .orderBy(desc(plantDailyRecordsTable.day))
    .limit(1);
  return record ?? null;
}

function plantTarget(plant: PowerPlant, range: ReturnType<typeof intersectingDataRange>): number {
  return range.hasAnyData
    ? monthTargetForRange(plant.monthlyTargetMWh, range.effectiveStart, range.effectiveEnd)
    : 0;
}

function plantFactor(
  plant: PowerPlant,
  rows: SelectedDailyRow[],
  todayEnergy?: SimulatedDailyEnergy,
): number {
  if (plant.capacityMW <= 0) return 0;
  const historicalRows = todayEnergy
    ? rows.filter((row) => row.day !== todayEnergy.day)
    : rows;
  const historicalDays = new Set(historicalRows.map((row) => row.day)).size;
  const coveredHours = historicalDays * 24 + (todayEnergy?.elapsedHours ?? 0);
  if (coveredHours <= 0) return 0;
  const generationMWh = total(historicalRows, "generationMWh") + (todayEnergy?.generationMWh ?? 0);
  return round((generationMWh / (plant.capacityMW * coveredHours)) * 100, 2);
}

function periodAvailabilityPct(
  rows: SelectedDailyRow[],
  live: ReturnType<typeof getLivePlantState>,
  todayEnergy?: SimulatedDailyEnergy,
): number {
  const historicalRows = todayEnergy
    ? rows.filter((row) => row.day !== todayEnergy.day)
    : rows;
  const samples = historicalRows.map((row) => row.availabilityPct);
  if (todayEnergy) {
    const storedToday = rows.find((row) => row.day === todayEnergy.day);
    const simulatedAvailability = live.units.length
      ? live.units.reduce((sum, unit) => sum + unit.availabilityPct, 0) / live.units.length
      : storedToday?.availabilityPct;
    if (simulatedAvailability !== undefined && Number.isFinite(simulatedAvailability)) {
      samples.push(simulatedAvailability);
    }
  }
  return samples.length
    ? round(samples.reduce((sum, value) => sum + value, 0) / samples.length, 1)
    : 0;
}

function simulatedDailyRow(
  plant: PowerPlant,
  energy: SimulatedDailyEnergy,
  live: ReturnType<typeof getLivePlantState>,
  stored?: SelectedDailyRow,
): SelectedDailyRow {
  const availabilityPct = live.units.length
    ? live.units.reduce((sum, unit) => sum + unit.availabilityPct, 0) / live.units.length
    : stored?.availabilityPct ?? 0;
  const row: SelectedDailyRow = {
    plantId: plant.id,
    day: energy.day,
    generationMWh: energy.generationMWh,
    exportMWh: energy.exportMWh,
    activePowerMW: live.activePowerMW,
    reactivePowerMvar: live.reactivePowerMvar,
    auxiliaryConsumptionMWh: energy.auxiliaryConsumptionMWh,
    gridImportMWh: energy.gridImportMWh,
    plantFactorPct: energy.elapsedHours > 0
      ? round((energy.generationMWh / (plant.capacityMW * energy.elapsedHours)) * 100, 2)
      : 0,
    availabilityPct: round(availabilityPct, 1),
    runningUnits: live.runningUnits ?? 0,
    fuelConsumption: 0,
    fuelStockM3: 0,
    dmWaterStockM3: 0,
    dmWaterConsumptionM3: 0,
    windSpeedMps: live.windSpeedMps,
    windDirectionDeg: live.windDirectionDeg,
    waterLevelM: live.waterLevelM,
    waterFlowM3s: live.waterFlowM3s,
    netHeadM: live.netHeadM,
    synchronizedHours: 0,
    trips: 0,
    outageHours: 0,
    lostEnergyMWh: 0,
    specificFuelConsumption: 0,
    heatRateKjKwh: 0,
    estimatedRevenueUsd: 0,
    estimatedOperatingCostUsd: 0,
    units: live.units,
    metrics: {},
  };
  return {
    ...row,
    ...stored,
    generationMWh: energy.generationMWh,
    exportMWh: energy.exportMWh,
    auxiliaryConsumptionMWh: energy.auxiliaryConsumptionMWh,
    gridImportMWh: energy.gridImportMWh,
    availabilityPct: round(availabilityPct, 1),
    plantFactorPct: energy.elapsedHours > 0
      ? round((energy.generationMWh / (plant.capacityMW * energy.elapsedHours)) * 100, 2)
      : 0,
    units: (stored?.units ?? live.units).map((unit) => ({
      ...unit,
      generationMWh: energy.unitGenerationMWh[unit.name] ?? 0,
    })),
  };
}

function rowsWithSimulatedToday(
  rows: SelectedDailyRow[],
  plants: PowerPlant[],
  energyByPlant: Map<string, SimulatedDailyEnergy>,
  liveByPlant: Map<string, ReturnType<typeof getLivePlantState>>,
): SelectedDailyRow[] {
  if (!energyByPlant.size) return rows;
  const today = energyByPlant.values().next().value?.day;
  if (!today) return rows;
  const historicalRows = rows.filter((row) => row.day !== today);
  const todayRows = plants.flatMap((plant) => {
    const energy = energyByPlant.get(plant.id);
    const live = liveByPlant.get(plant.id);
    return energy && live
      ? [simulatedDailyRow(plant, energy, live, rows.find((row) => row.plantId === plant.id && row.day === today))]
      : [];
  });
  return [...historicalRows, ...todayRows].sort(
    (left, right) => left.day.localeCompare(right.day) || left.plantId.localeCompare(right.plantId),
  );
}

// Makari Gad is measured against expected generation; the other sites use export.
function targetEnergy(plantId: string, generationMWh: number, exportMWh: number): number {
  return plantId === "makari-gad" ? generationMWh : exportMWh;
}

function eventFilter(
  plantIds: string[],
  startDate: Date,
  endDate: Date,
  severity?: string,
) {
  const filters = [
    inArray(plantEventsTable.plantId, plantIds),
    gte(plantEventsTable.occurredAt, startDate),
    lte(plantEventsTable.occurredAt, endDate),
  ];
  if (severity) filters.push(eq(plantEventsTable.severity, severity));
  return and(...filters);
}

async function getEvents(
  plants: PowerPlant[],
  startDate: Date,
  endDate: Date,
  limit: number,
  severity?: string,
) {
  if (!plants.length) return [];
  const plantIds = plants.map((plant) => plant.id);
  const rows = await db
    .select({
      id: plantEventsTable.id,
      plantId: plantEventsTable.plantId,
      plantName: powerPlantsTable.name,
      country: powerPlantsTable.country,
      occurredAt: plantEventsTable.occurredAt,
      severity: plantEventsTable.severity,
      category: plantEventsTable.category,
      message: plantEventsTable.message,
      durationHours: plantEventsTable.durationHours,
      lostEnergyMWh: plantEventsTable.lostEnergyMWh,
      status: plantEventsTable.status,
    })
    .from(plantEventsTable)
    .innerJoin(powerPlantsTable, eq(plantEventsTable.plantId, powerPlantsTable.id))
    .where(eventFilter(plantIds, startDate, endDate, severity))
    .orderBy(desc(plantEventsTable.occurredAt))
    .limit(limit);
  return rows.map((row) => ({ ...row }));
}

async function countEvents(plants: PowerPlant[], startDate: Date, endDate: Date): Promise<number> {
  if (!plants.length) return 0;
  const [result] = await db
    .select({ value: count() })
    .from(plantEventsTable)
    .where(eventFilter(plants.map((plant) => plant.id), startDate, endDate));
  return Number(result?.value ?? 0);
}

function dailyTrend(rows: SelectedDailyRow[], plants: PowerPlant[]) {
  const grouped = new Map<string, SelectedDailyRow[]>();
  for (const row of rows) {
    const current = grouped.get(row.day) ?? [];
    current.push(row);
    grouped.set(row.day, current);
  }
  const singlePlant = plants.length === 1 ? plants[0] : null;
  return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, dayRows]) => {
    const generationMWh = total(dayRows, "generationMWh");
    const auxiliaryConsumptionMWh = total(dayRows, "auxiliaryConsumptionMWh");
    const metrics = (key: string) => dayRows.reduce((sum, row) => sum + (row.metrics[key] ?? 0), 0);
    const averageMetric = (key: string) => {
      const values = dayRows.map((row) => row.metrics[key]).filter(Number.isFinite);
      return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    };
    const onePlantValue = (value: number) => (singlePlant ? round(value) : null);
    return {
      date,
      generationMWh: round(generationMWh),
      exportMWh: round(total(dayRows, "exportMWh")),
      activePowerMW: round(total(dayRows, "activePowerMW")),
      reactivePowerMvar: round(total(dayRows, "reactivePowerMvar")),
      targetMWh: round(
        plants.reduce((sum, plant) => {
          const days = dayCountInMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7)));
          return sum + plant.monthlyTargetMWh / days;
        }, 0),
      ),
      auxiliaryConsumptionMWh: round(auxiliaryConsumptionMWh),
      auxiliaryConsumptionRatioPct: generationMWh > 0 ? round((auxiliaryConsumptionMWh / generationMWh) * 100) : 0,
      gridImportMWh: round(total(dayRows, "gridImportMWh")),
      fuelConsumption: singlePlant ? round(total(dayRows, "fuelConsumption")) : null,
      fuelStockM3: round(total(dayRows, "fuelStockM3")),
      windSpeedMps: singlePlant?.technology === "Wind" ? round(mean(dayRows, "windSpeedMps")) : null,
      windDirectionDeg: singlePlant?.technology === "Wind" ? round(mean(dayRows, "windDirectionDeg")) : null,
      waterLevelM: singlePlant?.technology === "Mini hydro" ? round(mean(dayRows, "waterLevelM")) : null,
      waterFlowM3s: singlePlant?.technology === "Mini hydro" ? round(mean(dayRows, "waterFlowM3s")) : null,
      netHeadM: singlePlant?.technology === "Mini hydro" ? round(mean(dayRows, "netHeadM")) : null,
      dmWaterStockM3: round(total(dayRows, "dmWaterStockM3")),
      dmWaterConsumptionM3: round(total(dayRows, "dmWaterConsumptionM3")),
      unitOperatingHours: round(metrics("unitOperatingHours")),
      unitStoppedHours: round(metrics("unitStoppedHours")),
      trips: total(dayRows, "trips"),
      outageHours: round(total(dayRows, "outageHours")),
      lostEnergyMWh: round(total(dayRows, "lostEnergyMWh")),
      specificFuelConsumption: singlePlant && singlePlant.fuelUnit !== "—" ? round(mean(dayRows, "specificFuelConsumption")) : null,
      heatRateKjKwh: singlePlant && singlePlant.fuelUnit !== "—" ? round(mean(dayRows, "heatRateKjKwh")) : null,
      bearingTemperatureC: singlePlant ? onePlantValue(averageMetric("bearingTemperatureC")) : null,
      gearboxTemperatureC: singlePlant?.technology === "Wind" ? onePlantValue(averageMetric("gearboxTemperatureC")) : null,
      exhaustTemperatureC: singlePlant && ["Thermal", "Engine"].includes(singlePlant.technology) ? onePlantValue(averageMetric("exhaustTemperatureC")) : null,
      lubePressureBar: singlePlant?.technology === "Engine" ? onePlantValue(averageMetric("lubePressureBar")) : null,
      contractualOutageEnergyMWh: round(metrics("contractualOutageEnergyMWh")),
    };
  });
}

function monthlyTrend(
  rows: SelectedDailyRow[],
  plants: PowerPlant[],
  range: ReturnType<typeof intersectingDataRange>,
  simulatedToday?: Pick<SimulatedDailyEnergy, "day" | "elapsedHours">,
) {
  const grouped = new Map<string, SelectedDailyRow[]>();
  for (const row of rows) {
    const key = row.day.slice(0, 7);
    const current = grouped.get(key) ?? [];
    current.push(row);
    grouped.set(key, current);
  }

  return [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([month, monthRows]) => {
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));
    const monthStart = `${month}-01`;
    const monthEnd = `${month}-${String(dayCountInMonth(year, monthNumber)).padStart(2, "0")}`;
    const rangeStart = range.effectiveStart > monthStart ? range.effectiveStart : monthStart;
    const rangeEnd = range.effectiveEnd < monthEnd ? range.effectiveEnd : monthEnd;
    const targetMWh = plants.reduce(
      (sum, plant) => sum + monthTargetForRange(plant.monthlyTargetMWh, rangeStart, rangeEnd),
      0,
    );
    let coveredHours = daysBetweenInclusive(rangeStart, rangeEnd) * 24;
    if (simulatedToday && rangeStart <= simulatedToday.day && rangeEnd >= simulatedToday.day) {
      coveredHours -= 24 - simulatedToday.elapsedHours;
    }
    const capacityHours = plants.reduce((sum, plant) => sum + plant.capacityMW, 0) * coveredHours;

    return {
      month,
      generationMWh: round(total(monthRows, "generationMWh")),
      exportMWh: round(total(monthRows, "exportMWh")),
      targetMWh: round(targetMWh),
      plantFactorPct: capacityHours > 0 ? round((total(monthRows, "generationMWh") / capacityHours) * 100, 2) : 0,
    };
  });
}

function cumulativeTrend(rows: ReturnType<typeof dailyTrend>) {
  let generationMWh = 0;
  let exportMWh = 0;
  return rows.map((row) => {
    generationMWh += row.generationMWh;
    exportMWh += row.exportMWh;
    return { date: row.date, generationMWh: round(generationMWh), exportMWh: round(exportMWh) };
  });
}

function plantOption(plant: PowerPlant) {
  const live = getLivePlantState(plant);
  return {
    id: plant.id,
    name: plant.name,
    country: plant.country,
    technology: plant.technology,
    capacityMW: plant.capacityMW,
    unitCount: plant.unitNames.length,
    units: plant.unitNames,
    timezone: plant.timezone,
    monthlyTargetMWh: plant.monthlyTargetMWh,
    fuelType: plant.fuelType,
    fuelUnit: plant.fuelUnit,
    dataMode: "simulated" as const,
    status: live.status,
  };
}

function plantPeriodSummary(
  plant: PowerPlant,
  rows: SelectedDailyRow[],
  live: ReturnType<typeof getLivePlantState>,
  latest: PlantDailyRecord | null,
  targetMWh: number,
  todayEnergy?: SimulatedDailyEnergy,
) {
  const historicalRows = todayEnergy
    ? rows.filter((row) => row.day !== todayEnergy.day)
    : rows;
  const generationMWh = total(historicalRows, "generationMWh") + (todayEnergy?.generationMWh ?? 0);
  const exportMWh = total(historicalRows, "exportMWh") + (todayEnergy?.exportMWh ?? 0);
  return {
    id: plant.id,
    name: plant.name,
    country: plant.country,
    technology: plant.technology,
    capacityMW: plant.capacityMW,
    fuelType: plant.fuelType,
    fuelUnit: plant.fuelUnit,
    activePowerMW: live.activePowerMW,
    reactivePowerMvar: live.reactivePowerMvar,
    generationMWh: round(generationMWh),
    exportMWh: round(exportMWh),
    plantFactorPct: plantFactor(plant, rows, todayEnergy),
    availabilityPct: periodAvailabilityPct(rows, live, todayEnergy),
    runningUnits: live.runningUnits,
    totalUnits: live.totalUnits,
    unitOutputAvailable: live.unitOutputAvailable,
    status: live.status,
    lastUpdated: live.lastUpdated,
    dataAgeMinutes: live.dataAgeMinutes,
    monthlyTargetMWh: round(targetMWh),
    targetAchievementPct: targetMWh > 0
      ? round((targetEnergy(plant.id, generationMWh, exportMWh) / targetMWh) * 100, 1)
      : 0,
    fuelConsumption: round(total(rows, "fuelConsumption")),
    fuelStockM3: round(latest?.fuelStockM3 ?? 0),
  };
}

function metricGroups(
  plant: PowerPlant,
  rows: SelectedDailyRow[],
  live: ReturnType<typeof getLivePlantState>,
  latest: PlantDailyRecord | null,
  targetMWh: number,
  todayEnergy: SimulatedDailyEnergy,
  selectedTodayEnergy?: SimulatedDailyEnergy,
) {
  const selectedRows = selectedTodayEnergy
    ? rows.filter((row) => row.day !== selectedTodayEnergy.day)
    : rows;
  const selectedGeneration = total(selectedRows, "generationMWh") + (selectedTodayEnergy?.generationMWh ?? 0);
  const selectedExport = total(selectedRows, "exportMWh") + (selectedTodayEnergy?.exportMWh ?? 0);
  const selectedAux = total(selectedRows, "auxiliaryConsumptionMWh") + (selectedTodayEnergy?.auxiliaryConsumptionMWh ?? 0);
  const selectedGridImport = total(selectedRows, "gridImportMWh") + (selectedTodayEnergy?.gridImportMWh ?? 0);
  const selectedFuel = total(rows, "fuelConsumption");
  const selectedDays = new Set(rows.map((row) => row.day)).size;
  const average = (field: keyof SelectedDailyRow) => mean(rows, field);
  const averageMetric = (key: string) => {
    const values = rows.map((row) => row.metrics[key]).filter(Number.isFinite);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  };
  const targetResult = targetEnergy(plant.id, selectedGeneration, selectedExport);
  const targetLabel = plant.id === "makari-gad" ? "Expected generation" : "Expected export";
  const targetAchievement = targetMWh > 0 ? (targetResult / targetMWh) * 100 : 0;
  const liveAverageUnitTemperature = live.unitOutputAvailable && live.units.length
    ? live.units.reduce((sum, unit) => sum + unit.temperatureC, 0) / live.units.length
    : null;
  const availableUnits = live.unitOutputAvailable
    ? live.units.filter((unit) => unit.status === "running" || unit.status === "standby").length
    : null;
  const updatedAt = live.lastUpdated;
  const metric = (key: string, label: string, value: number | null, unit: string, category: string) => ({
    key,
    label,
    value: value == null || !Number.isFinite(value) ? null : round(value, 2),
    unit,
    category,
    updatedAt,
    dataMode: "simulated" as const,
  });
  const groups = [
    {
      name: "Power & energy",
      metrics: [
        metric("active-power", "Plant active power", live.activePowerMW, "MW", "power"),
        metric("reactive-power", "Plant reactive power", live.reactivePowerMvar, "MVar", "power"),
        metric("generation-today", "Generation today", todayEnergy.generationMWh, "MWh", "energy"),
        metric("generation-period", "Plant generation · selected period", selectedGeneration, "MWh", "energy"),
        metric("export-period", "Grid export · selected period", selectedExport, "MWh", "energy"),
        metric("auxiliary-power", "Auxiliary consumption power · live", live.auxiliaryPowerMW, "MW", "power"),
        metric("auxiliary-energy", "Auxiliary consumption · period", selectedAux, "MWh", "energy"),
        metric("auxiliary-ratio", "Auxiliary consumption ratio", selectedGeneration > 0 ? (selectedAux / selectedGeneration) * 100 : 0, "%", "performance"),
        metric("grid-import-power", "Grid import power · live", live.gridImportPowerMW, "MW", "power"),
        metric("grid-import", "Grid import · period", selectedGridImport, "MWh", "energy"),
        metric("units-running-now", "Units running now", live.runningUnits, "units", "status"),
        metric("units-available", "Units available", availableUnits, "units", "status"),
        metric("plant-factor", "Plant factor · selected period", plantFactor(plant, rows, selectedTodayEnergy), "%", "performance"),
        metric("availability", "Machine availability", periodAvailabilityPct(rows, live, selectedTodayEnergy), "%", "performance"),
        metric("monthly-target", `${targetLabel} target · selected period`, targetMWh, "MWh", "target"),
        metric("target-achievement", "Target achievement", targetAchievement, "%", "target"),
      ],
    },
  ];

  if (plant.technology === "Thermal") {
    const unitMetrics = live.units.flatMap((unit) => [
      metric(`${unit.id}-power`, `${unit.name} power output`, unit.activePowerMW, "MW", "unit power"),
      metric(`${unit.id}-reactive`, `${unit.name} reactive power`, unit.reactivePowerMvar, "MVar", "unit power"),
      metric(`${unit.id}-generation`, `${unit.name} generation · selected period`, selectedUnitGeneration(rows, unit.name, selectedTodayEnergy), "MWh", "unit energy"),
      metric(`${unit.id}-status`, `${unit.name} synchronized hours · selected period`, sumUnitValue(rows, unit.name, "synchronizedHours"), "h", "unit status"),
      metric(`${unit.id}-stopped`, `${unit.name} stopped hours · selected period`, sumUnitValue(rows, unit.name, "stoppedHours"), "h", "unit status"),
    ]);
    const stock = latest?.fuelStockM3 ?? 0;
    const fuelRows = plant.id === "yugadhanavi"
      ? [
          metric("hfo-use", "HFO consumption", selectedFuel * 0.68, plant.fuelUnit, "fuel"),
          metric("lfo-use", "LFO consumption", selectedFuel * 0.32, plant.fuelUnit, "fuel"),
          metric("hfo-stock", "Usable HFO stock", stock * 0.68, "m³", "fuel"),
          metric("lfo-stock", "Usable LFO stock", stock * 0.32, "m³", "fuel"),
        ]
      : [
          metric("gt-lfo-use", "GT LFO consumption", selectedFuel * 0.94, plant.fuelUnit, "fuel"),
          metric("boiler-lfo-use", "Auxiliary boiler LFO consumption", selectedFuel * 0.06, plant.fuelUnit, "fuel"),
          metric("lfo-stock", "Usable LFO stock", stock, "m³", "fuel"),
        ];
    fuelRows.push(
      metric("fuel-cover", "Fuel cover · modelled at 72% nameplate load", estimatedFuelCover(plant, latest), "h", "fuel"),
      metric("specific-fuel", "Specific fuel consumption", average("specificFuelConsumption"), "kg/MWh", "efficiency"),
      metric("heat-rate", "Heat rate", average("heatRateKjKwh"), "kJ/kWh", "efficiency"),
      metric("dm-water-stock", "DM water stock", latest?.dmWaterStockM3 ?? 0, "m³", "water"),
      metric("dm-water-use", "DM water consumption", total(rows, "dmWaterConsumptionM3"), "m³", "water"),
      metric("synchronized-hours", "Synchronized hours", total(rows, "synchronizedHours"), "h", "operations"),
    );
    groups.push({ name: "Units, fuel & utilities", metrics: [...unitMetrics, ...fuelRows] });
  } else if (plant.technology === "Wind") {
    const unitMetrics = live.units.flatMap((unit) => [
      metric(`${unit.id}-power`, `${unit.name} active power`, unit.activePowerMW * 1000, "kW", "turbine power"),
      metric(`${unit.id}-reactive`, `${unit.name} reactive power`, unit.reactivePowerMvar * 1000, "kVar", "turbine power"),
      metric(`${unit.id}-generation`, `${unit.name} generation · selected period`, selectedUnitGeneration(rows, unit.name, selectedTodayEnergy), "MWh", "turbine energy"),
      metric(`${unit.id}-bearing`, `${unit.name} bearing temperature`, unit.temperatureC, "°C", "condition"),
      metric(`${unit.id}-vibration`, `${unit.name} vibration`, unit.vibration, "sensor", "condition"),
      metric(`${unit.id}-hours`, `${unit.name} operating hours · selected period`, sumUnitValue(rows, unit.name, "operatingHours"), "h", "operations"),
      metric(`${unit.id}-stopped`, `${unit.name} stopped hours · selected period`, sumUnitValue(rows, unit.name, "stoppedHours"), "h", "operations"),
    ]);
    const runningHours = rows.reduce((sum, row) => sum + (row.metrics.unitOperatingHours ?? 0), 0);
    const stoppedHours = rows.reduce((sum, row) => sum + (row.metrics.unitStoppedHours ?? 0), 0);
    groups.push({
      name: "Wind resource & condition",
      metrics: [
        ...unitMetrics,
        metric("wind-speed", "Wind speed", live.windSpeedMps, "m/s", "weather"),
        metric("wind-direction", "Wind direction", live.windDirectionDeg, "°", "weather"),
        metric("wind-speed-period", "Average wind speed · selected period", average("windSpeedMps"), "m/s", "weather"),
        metric("turbines-running", "Turbines running", live.runningUnits, "units", "availability"),
        metric("turbines-available", "Turbines available", availableUnits, "units", "availability"),
        metric("operating-hours", "Operating hours · selected period", runningHours, "h", "operations"),
        metric("stopped-hours", "Stopped hours · selected period", stoppedHours || Math.max(0, selectedDays * 24 * plant.unitNames.length - runningHours), "h", "operations"),
        metric("bearing-temperature-live", "Average bearing temperature · live", liveAverageUnitTemperature, "°C", "condition"),
        metric("gearbox-temperature-live", "Gearbox temperature · live", live.gearboxTemperatureC, "°C", "condition"),
        metric("bearing-temperature-period", "Average bearing temperature · selected period", averageMetric("bearingTemperatureC"), "°C", "condition"),
        metric("gearbox-temperature-period", "Average gearbox temperature · selected period", averageMetric("gearboxTemperatureC"), "°C", "condition"),
        metric("vibration-period", "Average vibration · selected period", averageMetric("vibration"), "sensor", "condition"),
        metric("faults", "Turbine faults", total(rows, "trips"), "count", "events"),
        metric("feeder-trips", "Feeder trips", rows.reduce((sum, row) => sum + (row.metrics.feederTrips ?? 0), 0), "count", "events"),
      ],
    });
  } else if (plant.technology === "Mini hydro") {
    const unitMetrics = live.units.flatMap((unit) => [
      metric(`${unit.id}-power`, `${unit.name} active power`, unit.activePowerMW * 1000, "kW", "unit power"),
      metric(`${unit.id}-reactive`, `${unit.name} reactive power`, unit.reactivePowerMvar * 1000, "kVar", "unit power"),
      metric(`${unit.id}-generation`, `${unit.name} generation · selected period`, selectedUnitGeneration(rows, unit.name, selectedTodayEnergy), "MWh", "unit energy"),
      metric(`${unit.id}-temperature`, `${unit.name} bearing / generator temperature`, unit.temperatureC, "°C", "condition"),
      metric(`${unit.id}-hours`, `${unit.name} operating hours · selected period`, sumUnitValue(rows, unit.name, "operatingHours"), "h", "operations"),
      metric(`${unit.id}-stopped`, `${unit.name} stopped hours · selected period`, sumUnitValue(rows, unit.name, "stoppedHours"), "h", "operations"),
    ]);
    groups.push({
      name: "Water, units & outages",
      metrics: [
        ...unitMetrics,
        metric("water-level", "Water level", live.waterLevelM, "m", "water"),
        metric("water-flow", "Water flow", live.waterFlowM3s, "m³/s", "water"),
        metric("net-head", "Net head", live.netHeadM, "m", "water"),
        metric("water-level-period", "Average water level · selected period", average("waterLevelM"), "m", "water"),
        metric("water-flow-period", "Average water flow · selected period", average("waterFlowM3s"), "m³/s", "water"),
        metric("net-head-period", "Average net head · selected period", average("netHeadM"), "m", "water"),
        metric("unit-operating-hours", "Unit operating hours · selected period", live.units.reduce((sum, unit) => sum + sumUnitValue(rows, unit.name, "operatingHours"), 0), "h", "operations"),
        metric("trips", "Trips · selected period", total(rows, "trips"), "count", "events"),
        metric("outage-duration", "Outage duration · selected period", total(rows, "outageHours"), "h", "events"),
        metric("lost-energy", "Lost energy · selected period", total(rows, "lostEnergyMWh"), "MWh", "events"),
      ],
    });
  } else {
    const engineMetrics = live.units.flatMap((unit) => [
      metric(`${unit.id}-power`, `${unit.name} active power`, unit.activePowerMW, "MW", "engine power"),
      metric(`${unit.id}-reactive`, `${unit.name} reactive power`, unit.reactivePowerMvar, "MVar", "engine power"),
      metric(`${unit.id}-generation`, `${unit.name} generation · selected period`, selectedUnitGeneration(rows, unit.name, selectedTodayEnergy), "MWh", "engine energy"),
      metric(`${unit.id}-hours`, `${unit.name} operating hours · selected period`, sumUnitValue(rows, unit.name, "operatingHours"), "h", "engine status"),
      metric(`${unit.id}-stopped`, `${unit.name} stopped hours · selected period`, sumUnitValue(rows, unit.name, "stoppedHours"), "h", "engine status"),
        metric(`${unit.id}-temperature`, `${unit.name} bearing temperature`, unit.temperatureC, "°C", "condition"),
      metric(`${unit.id}-exhaust`, `${unit.name} exhaust temperature`, averageMetric("exhaustTemperatureC"), "°C", "condition"),
      metric(`${unit.id}-lube`, `${unit.name} lube pressure`, unit.lubePressureBar, "bar", "condition"),
    ]);
    const fuelRows = plant.id === "feni-lanka"
      ? [
          metric("engine-fuel-use", "DG fuel consumption", selectedFuel * 0.9, plant.fuelUnit, "fuel"),
          metric("boiler-fuel-use", "Auxiliary boiler fuel consumption", selectedFuel * 0.1, plant.fuelUnit, "fuel"),
          metric("hfo-stock", "Usable HFO / LFO stock", (latest?.fuelStockM3 ?? 0) * 0.7, "m³", "fuel"),
          metric("boiler-fuel-stock", "Auxiliary fuel stock", (latest?.fuelStockM3 ?? 0) * 0.3, "m³", "fuel"),
          metric("contractual-outage-energy", "Contractual outage energy · selected period", rows.reduce((sum, row) => sum + (row.metrics.contractualOutageEnergyMWh ?? 0), 0), "MWh", "events"),
        ]
      : [
          metric("fuel-use", `${plant.fuelType} consumption`, selectedFuel, plant.fuelUnit, "fuel"),
          metric("fuel-stock", `Usable ${plant.fuelType} stock`, latest?.fuelStockM3 ?? 0, "m³", "fuel"),
        ];
    groups.push({
      name: "Engines, fuel & efficiency",
      metrics: [
        ...engineMetrics,
        ...fuelRows,
        metric("fuel-cover", "Fuel cover at stated load", estimatedFuelCover(plant, latest), "h", "fuel"),
        metric("specific-fuel", "Specific fuel consumption", average("specificFuelConsumption"), "kg/MWh", "efficiency"),
        metric("heat-rate", "Heat rate", average("heatRateKjKwh"), "kJ/kWh", "efficiency"),
        metric("engine-operating-hours", "Engine operating hours · selected period", rows.reduce((sum, row) => sum + (row.metrics.unitOperatingHours ?? 0), 0), "h", "operations"),
        metric("engine-stopped-hours", "Engine stopped hours · selected period", rows.reduce((sum, row) => sum + (row.metrics.unitStoppedHours ?? 0), 0), "h", "operations"),
        metric("trips", "Engine trips", total(rows, "trips"), "count", "events"),
        metric("outage-duration", "Outage duration", total(rows, "outageHours"), "h", "events"),
      ],
    });
  }

  return groups;
}

function estimatedFuelCover(plant: PowerPlant, latest: PlantDailyRecord | null): number {
  if (!latest || plant.fuelUnit === "—") return 0;
  const specificFuelM3PerMWh = plant.fuelUnit === "L" ? 0.21 : plant.fuelUnit === "kg" ? 194 / 850 : 0.22;
  const hourlyUseM3 = plant.capacityMW * 0.72 * specificFuelM3PerMWh;
  return hourlyUseM3 > 0 ? round(latest.fuelStockM3 / hourlyUseM3, 1) : 0;
}

function selectedPlantList(
  plants: PowerPlant[],
  country?: string,
  plantId?: string,
): PowerPlant[] {
  return plants.filter(
    (plant) => (!country || plant.country === country) && (!plantId || plant.id === plantId),
  );
}

router.get("/plants", async (req, res): Promise<void> => {
  const params = GetPlantsQueryParams.safeParse(req.query);
  if (!params.success) {
    req.log.warn({ errors: params.error.message }, "Invalid plant list filters");
    res.status(400).json({ error: params.error.message });
    return;
  }
  const plants = await listSeededPlants();
  const filtered = params.data.country
    ? plants.filter((plant) => plant.country === params.data.country)
    : plants;
  res.json(GetPlantsResponse.parse(filtered.map(plantOption)));
});

router.get("/dashboard", async (req, res): Promise<void> => {
  const params = GetPortfolioDashboardQueryParams.safeParse(withParsedDates(req.query));
  if (!params.success) {
    req.log.warn({ errors: params.error.message }, "Invalid portfolio dashboard period");
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (params.data.startDate > params.data.endDate) {
    res.status(400).json({ error: "startDate must be on or before endDate" });
    return;
  }

  const range = intersectingDataRange(params.data.startDate, params.data.endDate);
  const allPlants = await listSeededPlants();
  const plants = selectedPlantList(allPlants, params.data.country, params.data.plantId);
  const now = new Date();
  const today = toDay(now);
  const rows = range.hasAnyData
    ? await getSelectedRows(plants.map((plant) => plant.id), range.effectiveStart, range.effectiveEnd)
    : [];
  const rowsByPlant = groupRowsByPlant(rows);
  const latestRecords = await Promise.all(plants.map((plant) => latestStoredRecord(plant.id)));
  const latestByPlant = new Map(plants.map((plant, index) => [plant.id, latestRecords[index] ?? null]));
  const liveByPlant = new Map(plants.map((plant) => [plant.id, getLivePlantState(plant, now)]));
  const includesToday = range.hasAnyData && range.effectiveStart <= today && range.effectiveEnd >= today;
  const todayEnergyByPlant = new Map(
    includesToday ? plants.map((plant) => [plant.id, getSimulatedDailyEnergy(plant, now)]) : [],
  );
  const energyRows = rowsWithSimulatedToday(rows, plants, todayEnergyByPlant, liveByPlant);
  const periodTarget = plants.reduce((sum, plant) => sum + plantTarget(plant, range), 0);
  const generationMWh = total(energyRows, "generationMWh");
  const exportMWh = total(energyRows, "exportMWh");
  const periodHours = daysBetweenInclusive(range.effectiveStart, range.effectiveEnd) * 24 -
    (includesToday ? 24 - (todayEnergyByPlant.values().next().value?.elapsedHours ?? 0) : 0);
  const factorHours = plants.reduce(
    (sum, plant) => sum + plant.capacityMW * periodHours,
    0,
  );
  const weightedAvailability = energyRows.reduce((sum, row) => {
    const plant = plants.find((item) => item.id === row.plantId);
    return sum + row.availabilityPct * (plant?.capacityMW ?? 0);
  }, 0);
  const availabilityWeight = energyRows.reduce((sum, row) => {
    const plant = plants.find((item) => item.id === row.plantId);
    return sum + (plant?.capacityMW ?? 0);
  }, 0);
  const recentEvents = range.hasAnyData
    ? await getEvents(plants, dayDate(range.effectiveStart), endOfDay(range.effectiveEnd), 12)
    : [];
  const eventCount = range.hasAnyData
    ? await countEvents(plants, dayDate(range.effectiveStart), endOfDay(range.effectiveEnd))
    : 0;
  const daily = dailyTrend(energyRows, plants);
  const monthlies = monthlyTrend(
    energyRows,
    plants,
    range,
    includesToday
      ? { day: today, elapsedHours: todayEnergyByPlant.values().next().value?.elapsedHours ?? 0 }
      : undefined,
  );
  const cumulative = cumulativeTrend(daily);
  const plantSummaries = plants.map((plant) =>
    plantPeriodSummary(
      plant,
      rowsByPlant.get(plant.id) ?? [],
      liveByPlant.get(plant.id)!,
      latestByPlant.get(plant.id) ?? null,
      plantTarget(plant, range),
      todayEnergyByPlant.get(plant.id),
    ),
  );
  const countries = (["Sri Lanka", "Nepal", "Bangladesh"] as const)
    .map((country) => {
      const countryPlants = plants.filter((plant) => plant.country === country);
      if (!countryPlants.length) return null;
      const summaries = plantSummaries.filter((plant) => plant.country === country);
      const target = summaries.reduce((sum, plant) => sum + plant.monthlyTargetMWh, 0);
      return {
        country,
        plantCount: countryPlants.length,
        runningPlants: summaries.filter((plant) => plant.runningUnits != null && plant.runningUnits > 0).length,
        generationMWh: round(summaries.reduce((sum, plant) => sum + plant.generationMWh, 0)),
        exportMWh: round(summaries.reduce((sum, plant) => sum + plant.exportMWh, 0)),
        activePowerMW: round(summaries.reduce((sum, plant) => sum + plant.activePowerMW, 0)),
        capacityMW: round(countryPlants.reduce((sum, plant) => sum + plant.capacityMW, 0)),
        targetAchievementPct: target > 0
          ? round((summaries.reduce((sum, plant) => sum + targetEnergy(plant.id, plant.generationMWh, plant.exportMWh), 0) / target) * 100, 1)
          : 0,
      };
    })
    .filter((country): country is NonNullable<typeof country> => country !== null);
  const activePowerMW = [...liveByPlant.values()].reduce((sum, live) => sum + live.activePowerMW, 0);
  const reactivePowerMvar = [...liveByPlant.values()].reduce((sum, live) => sum + live.reactivePowerMvar, 0);
  const runningUnits = [...liveByPlant.values()].reduce((sum, live) => sum + (live.runningUnits ?? 0), 0);
  const unitOutputUnavailablePlantCount = [...liveByPlant.values()].filter(
    (live) => !live.unitOutputAvailable,
  ).length;
  const totalUnits = plants.reduce((sum, plant) => sum + plant.unitNames.length, 0);
  const latestStock = latestRecords.reduce((sum, record) => sum + (record?.fuelStockM3 ?? 0), 0);
  const fuelM3Equivalent = rows.reduce((sum, row) => {
    const plant = plants.find((item) => item.id === row.plantId);
    return sum + (plant ? fuelToM3Equivalent(plant, row.fuelConsumption) : 0);
  }, 0);
  const estimatedRevenueUsd = total(rows, "estimatedRevenueUsd");
  const estimatedOperatingCostUsd = total(rows, "estimatedOperatingCostUsd");
  const output = {
    demoData: true,
    period: {
      startDate: params.data.startDate,
      endDate: params.data.endDate,
      dataStartDate: DEMO_DATA_START,
      dataStatus: range.dataStatus,
      message: range.message,
    },
    summary: {
      generationMWh: round(generationMWh),
      exportMWh: round(exportMWh),
      activePowerMW: round(activePowerMW),
      reactivePowerMvar: round(reactivePowerMvar),
      plantFactorPct: factorHours > 0 ? round((generationMWh / factorHours) * 100, 2) : 0,
      auxiliaryConsumptionMWh: round(total(energyRows, "auxiliaryConsumptionMWh")),
      gridImportMWh: round(total(energyRows, "gridImportMWh")),
      availabilityPct: availabilityWeight > 0 ? round(weightedAvailability / availabilityWeight, 1) : 0,
      runningUnits,
      totalUnits,
      unitOutputUnavailablePlantCount,
      fuelConsumptionM3Equivalent: round(fuelM3Equivalent),
      fuelStockM3: round(latestStock),
      eventCount,
      monthlyTargetMWh: round(periodTarget),
      targetAchievementPct: periodTarget > 0
        ? round((plantSummaries.reduce((sum, plant) => sum + targetEnergy(plant.id, plant.generationMWh, plant.exportMWh), 0) / periodTarget) * 100, 1)
        : 0,
    },
    countries,
    plants: plantSummaries,
    dailyTrend: daily,
    monthlyTrend: monthlies,
    cumulativeTrend: cumulative,
    recentEvents,
    finance: {
      estimatedRevenueUsd: round(estimatedRevenueUsd),
      estimatedOperatingCostUsd: round(estimatedOperatingCostUsd),
      outstandingPaymentsUsd: round(estimatedRevenueUsd * 0.08),
      assumptions: "Simulated only: revenue assumes US$52–68/MWh and operating costs use illustrative rates. No tariff, billing or accounts data is connected.",
      demoData: true,
    },
  };

  res.json(GetPortfolioDashboardResponse.parse(output));
});

router.get("/plant-dashboard", async (req, res): Promise<void> => {
  const params = GetPlantDashboardQueryParams.safeParse(withParsedDates(req.query));
  if (!params.success) {
    req.log.warn({ errors: params.error.message }, "Invalid plant dashboard filters");
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (params.data.startDate > params.data.endDate) {
    res.status(400).json({ error: "startDate must be on or before endDate" });
    return;
  }

  const plant = await findPlant(params.data.plantId);
  if (!plant) {
    res.status(404).json({ error: "Plant not found" });
    return;
  }
  const range = intersectingDataRange(params.data.startDate, params.data.endDate);
  const rows = range.hasAnyData
    ? await getSelectedRows([plant.id], range.effectiveStart, range.effectiveEnd)
    : [];
  const targetMWh = plantTarget(plant, range);
  const now = new Date();
  const today = toDay(now);
  const live = getLivePlantState(plant, now);
  const todayEnergy = getSimulatedDailyEnergy(plant, now);
  const includesToday = range.hasAnyData && range.effectiveStart <= today && range.effectiveEnd >= today;
  const selectedTodayEnergy = includesToday ? todayEnergy : undefined;
  const energyRows = rowsWithSimulatedToday(
    rows,
    [plant],
    selectedTodayEnergy ? new Map([[plant.id, selectedTodayEnergy]]) : new Map(),
    new Map([[plant.id, live]]),
  );
  const latest = await latestStoredRecord(plant.id);
  const summary = plantPeriodSummary(plant, rows, live, latest, targetMWh, selectedTodayEnergy);
  const events = range.hasAnyData
    ? await getEvents([plant], dayDate(range.effectiveStart), endOfDay(range.effectiveEnd), 50)
    : [];
  const averageMetric = (key: string) => {
    const samples = rows.map((row) => row.metrics[key]).filter((value): value is number => Number.isFinite(value));
    return samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : 0;
  };
  const selectedFuel = total(rows, "fuelConsumption");
  const current = {
    auxiliaryPowerMW: live.auxiliaryPowerMW,
    auxiliaryConsumptionMWh: round(total(energyRows, "auxiliaryConsumptionMWh")),
    gridImportMWh: round(total(energyRows, "gridImportMWh")),
    fuelCoverHours: estimatedFuelCover(plant, latest),
    fuelConsumption: round(selectedFuel),
    fuelStockM3: round(latest?.fuelStockM3 ?? 0),
    dmWaterStockM3: round(latest?.dmWaterStockM3 ?? 0),
    dmWaterConsumptionM3: round(total(rows, "dmWaterConsumptionM3")),
    windSpeedMps: live.windSpeedMps,
    windDirectionDeg: live.windDirectionDeg,
    waterLevelM: rows.length ? round(mean(rows, "waterLevelM")) : live.waterLevelM,
    waterFlowM3s: live.waterFlowM3s || (rows.length ? round(mean(rows, "waterFlowM3s")) : 0),
    netHeadM: live.netHeadM || (rows.length ? round(mean(rows, "netHeadM")) : 0),
    specificFuelConsumption: round(averageMetric("specificFuelConsumption") || mean(rows, "specificFuelConsumption")),
    heatRateKjKwh: round(averageMetric("heatRateKjKwh") || mean(rows, "heatRateKjKwh")),
    trips: total(rows, "trips"),
    outageHours: round(total(rows, "outageHours")),
    lostEnergyMWh: round(total(rows, "lostEnergyMWh")),
    monthlyTargetMWh: round(targetMWh),
    targetAchievementPct: summary.targetAchievementPct,
    lastUpdated: live.lastUpdated,
    dataAgeMinutes: live.dataAgeMinutes,
  };
  const output = {
    demoData: true,
    period: {
      startDate: params.data.startDate,
      endDate: params.data.endDate,
      dataStartDate: DEMO_DATA_START,
      dataStatus: range.dataStatus,
      message: range.message,
    },
    plant: summary,
    current,
    metricGroups: metricGroups(plant, rows, live, latest, targetMWh, todayEnergy, selectedTodayEnergy),
    units: live.units,
    dailyTrend: dailyTrend(energyRows, [plant]),
    hourlyTrend: getHourlyPowerTrend(plant),
    unitPowerTrend: ["yugadhanavi", "sobadhanavi"].includes(plant.id)
      ? getUnitPowerTrend(plant)
      : [],
    events,
  };
  res.json(GetPlantDashboardResponse.parse(output));
});

router.get("/events", async (req, res): Promise<void> => {
  // The generated string schema coerces arrays into comma-separated IDs.
  // Reject repeated/non-scalar values before that coercion can hide them.
  if (req.query.plantId !== undefined && typeof req.query.plantId !== "string") {
    const error = "plantId must be a single string; repeated values are not allowed";
    req.log.warn({ error }, "Invalid plant event filters");
    res.status(400).json({ error });
    return;
  }
  const params = GetPlantEventsQueryParams.safeParse(withParsedDates(req.query));
  if (!params.success) {
    req.log.warn({ errors: params.error.message }, "Invalid plant event filters");
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (params.data.startDate > params.data.endDate) {
    res.status(400).json({ error: "startDate must be on or before endDate" });
    return;
  }
  const allPlants = await listSeededPlants();
  const plants = selectedPlantList(allPlants, params.data.country, params.data.plantId);
  const range = intersectingDataRange(params.data.startDate, params.data.endDate);
  const events = range.hasAnyData
    ? await getEvents(
        plants,
        dayDate(range.effectiveStart),
        endOfDay(range.effectiveEnd),
        params.data.limit ?? 100,
        params.data.severity,
      )
    : [];
  res.json(GetPlantEventsResponse.parse(events));
});

export default router;
