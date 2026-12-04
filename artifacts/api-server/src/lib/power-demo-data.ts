import { asc, count, eq, sql } from "drizzle-orm";
import { allocateWithinLimits } from "./power-allocation";
import { ILLUSTRATIVE_UNIT_RATINGS_MW } from "./power-unit-ratings";
import {
  db,
  plantDailyRecordsTable,
  plantEventsTable,
  powerPlantsTable,
  type StoredMetrics,
  type StoredUnit,
} from "@workspace/db";

export const DEMO_DATA_START = "2026-01-21";

export type PlantSeed = {
  id: string;
  name: string;
  country: "Sri Lanka" | "Nepal" | "Bangladesh";
  technology: "Thermal" | "Wind" | "Mini hydro" | "Engine";
  capacityMW: number;
  unitNames: string[];
  // Illustrative simulator ratings, not verified equipment specifications.
  unitRatingsMW: Record<string, number>;
  timezone: string;
  monthlyTargetMWh: number;
  fuelType: string;
  fuelUnit: string;
};

export const DEMO_PLANTS: PlantSeed[] = [
  {
    id: "yugadhanavi",
    name: "Yugadhanavi",
    country: "Sri Lanka",
    technology: "Thermal",
    capacityMW: 300,
    unitNames: ["GT01", "GT02", "ST"],
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW.yugadhanavi,
    timezone: "Asia/Colombo",
    monthlyTargetMWh: 52000,
    fuelType: "HFO / LFO",
    fuelUnit: "L",
  },
  {
    id: "sobadhanavi",
    name: "Sobadhanavi",
    country: "Sri Lanka",
    technology: "Thermal",
    capacityMW: 350,
    unitNames: ["GT01", "ST"],
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW.sobadhanavi,
    timezone: "Asia/Colombo",
    monthlyTargetMWh: 61000,
    fuelType: "LFO",
    fuelUnit: "m³",
  },
  {
    id: "pawandanavi",
    name: "Pawandanavi Wind",
    country: "Sri Lanka",
    technology: "Wind",
    capacityMW: 10,
    unitNames: Array.from({ length: 12 }, (_, index) => `PD${String(index + 1).padStart(2, "0")}`),
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW.pawandanavi,
    timezone: "Asia/Colombo",
    monthlyTargetMWh: 2300,
    fuelType: "No fuel",
    fuelUnit: "—",
  },
  {
    id: "assupiniella",
    name: "Assupiniella Mini Hydro",
    country: "Sri Lanka",
    technology: "Mini hydro",
    capacityMW: 4,
    unitNames: ["Unit01", "Unit02"],
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW.assupiniella,
    timezone: "Asia/Colombo",
    monthlyTargetMWh: 1313,
    fuelType: "No fuel",
    fuelUnit: "—",
  },
  {
    id: "belihuloya",
    name: "Belihuloya Mini Hydro",
    country: "Sri Lanka",
    technology: "Mini hydro",
    capacityMW: 2.2,
    unitNames: ["Unit01", "Unit02"],
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW.belihuloya,
    timezone: "Asia/Colombo",
    monthlyTargetMWh: 733,
    fuelType: "No fuel",
    fuelUnit: "—",
  },
  {
    id: "makari-gad",
    name: "Makari Gad Mini Hydro",
    country: "Nepal",
    technology: "Mini hydro",
    capacityMW: 10,
    unitNames: ["Unit01", "Unit02"],
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW["makari-gad"],
    timezone: "Asia/Kathmandu",
    monthlyTargetMWh: 3200,
    fuelType: "No fuel",
    fuelUnit: "—",
  },
  {
    id: "raj-lanka",
    name: "Raj Lanka",
    country: "Bangladesh",
    technology: "Engine",
    capacityMW: 52.2,
    unitNames: Array.from({ length: 6 }, (_, index) => `Engine-${String(index + 1).padStart(2, "0")}`),
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW["raj-lanka"],
    timezone: "Asia/Dhaka",
    monthlyTargetMWh: 13155,
    fuelType: "HFO",
    fuelUnit: "kg",
  },
  {
    id: "lakdhanavi-bangla",
    name: "Lakdhanavi Bangla",
    country: "Bangladesh",
    technology: "Engine",
    capacityMW: 52.2,
    unitNames: Array.from({ length: 6 }, (_, index) => `Engine-${String(index + 1).padStart(2, "0")}`),
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW["lakdhanavi-bangla"],
    timezone: "Asia/Dhaka",
    monthlyTargetMWh: 13251,
    fuelType: "HFO",
    fuelUnit: "kg",
  },
  {
    id: "feni-lanka",
    name: "Feni Lanka",
    country: "Bangladesh",
    technology: "Engine",
    capacityMW: 114,
    unitNames: Array.from({ length: 7 }, (_, index) => `DG${String(index + 1).padStart(2, "0")}`),
    unitRatingsMW: ILLUSTRATIVE_UNIT_RATINGS_MW["feni-lanka"],
    timezone: "Asia/Dhaka",
    monthlyTargetMWh: 29588,
    fuelType: "HFO / LFO",
    fuelUnit: "m³",
  },
];

type Random = () => number;

function makeRandom(seed: string): Random {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function dayCountInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthTargetForDay(plant: PlantSeed, date: Date): number {
  return plant.monthlyTargetMWh / dayCountInMonth(date.getUTCFullYear(), date.getUTCMonth() + 1);
}

function makeUnits(
  plant: PlantSeed,
  random: Random,
  runningUnits: number,
  operatingHours: number,
): StoredUnit[] {
  const count = plant.unitNames.length;
  const ratings = plant.unitNames.map((name) => plant.unitRatingsMW[name]);
  if (new Set(plant.unitNames).size !== count || count === 0 ||
      ratings.some((rating) => !Number.isFinite(rating) || rating <= 0) ||
      !Number.isFinite(plant.capacityMW) ||
      Math.abs(ratings.reduce((sum, rating) => sum + rating, 0) - plant.capacityMW) > 1e-8) {
    throw new Error("Unit ratings must be positive, complete and sum to plant capacity");
  }
  if (!Number.isFinite(operatingHours) || operatingHours < 0) {
    throw new Error("Operating hours must be finite and nonnegative");
  }
  if (!Number.isInteger(runningUnits) || runningUnits < 0 || runningUnits > count) {
    throw new Error("Running unit count must be an integer within the plant unit count");
  }
  let remainingRunning = runningUnits;

  const units: StoredUnit[] = plant.unitNames.map((name, index) => {
    const unitsLeft = count - index;
    const isRunning = remainingRunning > 0 && (random() > 0.16 || remainingRunning === unitsLeft);
    const status: StoredUnit["status"] = isRunning ? "running" : random() > 0.985 ? "maintenance" : "standby";
    if (isRunning) remainingRunning -= 1;

    const isWind = plant.technology === "Wind";
    const isHydro = plant.technology === "Mini hydro";
    const engine = plant.technology === "Engine";
    // One rounded duration owns the daily clock. A stopped unit has no
    // operating/synchronized time; renewable synchronization is not modeled.
    const unitOperatingHours = round(isRunning ? Math.min(24, Math.max(0, operatingHours * (0.9 + random() * 0.12))) : 0);
    const stoppedHours = round(24 - unitOperatingHours);
    const synchronizedHours = round(
      !isWind && !isHydro && isRunning ? unitOperatingHours * (0.9 + random() * 0.1) : 0,
    );

    return {
      id: `${plant.id}-${name}`,
      name,
      type: isWind ? "Wind turbine" : isHydro ? "Hydro unit" : engine ? "Engine" : name === "ST" ? "Steam turbine" : "Gas turbine",
      status,
      activePowerMW: 0,
      reactivePowerMvar: 0,
      generationMWh: 0,
      operatingHours: unitOperatingHours,
      stoppedHours,
      synchronizedHours,
      availabilityPct: round(isRunning ? 97 + random() * 3 : 95 + random() * 5, 1),
      temperatureC: round((engine ? 65 : isWind ? 42 : 48) + random() * (engine ? 250 : 45), 1),
      vibration: round((isWind ? 1.8 : 1.2) + random() * 2.5, 2),
      lubePressureBar: round(engine ? 3.2 + random() * 1.5 : 0, 2),
      windSpeedMps: round(isWind ? 4.5 + random() * 10 : 0, 1),
      windDirectionDeg: isWind ? Math.round(random() * 359) : 0,
      waterFlowM3s: round(isHydro ? 0.5 + random() * 8 : 0, 2),
      netHeadM: round(isHydro ? 12 + random() * 65 : 0, 1),
      faultCode: isWind && random() > 0.985 ? `WTG-${String(10 + Math.floor(random() * 89))}` : null,
    };
  });
  return units;
}

function dispatchUnits(
  plant: PlantSeed,
  units: StoredUnit[],
  random: Random,
  totalGenerationMWh: number,
  outputMW: number,
) {
  const running = units.filter((unit) => unit.status === "running");
  const power = allocateWithinLimits(outputMW, running.map((unit) => plant.unitRatingsMW[unit.name]));
  const generation = allocateWithinLimits(
    totalGenerationMWh,
    running.map((unit) => plant.unitRatingsMW[unit.name] * unit.operatingHours),
  );
  running.forEach((unit, index) => {
    unit.activePowerMW = power[index];
    unit.generationMWh = generation[index];
    unit.reactivePowerMvar = round(unit.activePowerMW * (0.08 + random() * 0.1));
  });
  return units;
}

export function generateUnits(
  plant: PlantSeed,
  random: Random,
  totalGenerationMWh: number,
  runningUnits: number,
  operatingHours: number,
  outputMW: number,
): StoredUnit[] {
  return dispatchUnits(plant, makeUnits(plant, random, runningUnits, operatingHours), random, totalGenerationMWh, outputMW);
}

export function buildDailyRow(plant: PlantSeed, day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < DEMO_DATA_START) {
    throw new Error(`Simulated daily history starts on ${DEMO_DATA_START}; cannot generate ${day}`);
  }
  const random = makeRandom(`${plant.id}:${day}`);
  const date = new Date(`${day}T00:00:00.000Z`);
  const seasonal = 0.86 + Math.sin((date.getUTCMonth() / 12) * Math.PI * 2) * 0.1;
  let operatingHours = 0;
  let capacityFactor = 0;
  let availableUnits = plant.unitNames.length;

  if (plant.technology === "Thermal" || plant.technology === "Engine") {
    const draw = random();
    operatingHours = draw < 0.08 ? 21 + random() * 3 : draw < 0.19 ? random() * 2.5 : 6.5 + random() * 9;
    if (random() > 0.985) {
      operatingHours = 0;
      availableUnits = Math.max(0, availableUnits - 1);
    }
    capacityFactor = 0.62 + random() * 0.25;
  } else if (plant.technology === "Wind") {
    operatingHours = 24;
    capacityFactor = (0.2 + random() * 0.35) * seasonal;
    availableUnits = Math.max(1, plant.unitNames.length - Math.floor(random() * 2));
  } else {
    operatingHours = 15 + random() * 9;
    capacityFactor = (0.4 + random() * 0.22) * seasonal;
    if (random() > 0.99) {
      operatingHours = 3 + random() * 8;
      availableUnits = Math.max(1, availableUnits - 1);
    }
  }

  // The daily status model treats sub-hour days as all-stopped. Zero the
  // duration before deriving energy, fuel, exports and power, not just units.
  if (operatingHours < 1) operatingHours = 0;
  const loadFactor = capacityFactor * seasonal;
  const runningUnits = operatingHours < 1 ? 0 : Math.max(1, Math.min(availableUnits, Math.ceil(availableUnits * (0.48 + random() * 0.48))));
  // Pick the actual running set and rounded unit clocks before choosing load.
  // Use conservative integer-hundredth budgets so rounding cannot overrate a unit.
  const units = makeUnits(plant, random, runningUnits, operatingHours);
  const running = units.filter((unit) => unit.status === "running");
  const powerBudget = running.reduce((sum, unit) => sum + Math.floor(plant.unitRatingsMW[unit.name] * 100 + 1e-8), 0);
  const energyBudget = running.reduce((sum, unit) =>
    sum + Math.floor(plant.unitRatingsMW[unit.name] * unit.operatingHours * 100 + 1e-8), 0);
  const unitOutputMW = round(powerBudget / 100 * loadFactor);
  const generationMWh = round(energyBudget / 100 * loadFactor);
  dispatchUnits(plant, units, random, generationMWh, unitOutputMW);
  const auxiliaryPowerMW = round(plant.capacityMW * (0.009 + random() * 0.012), 3);
  const auxiliaryConsumptionMWh = round(auxiliaryPowerMW * Math.max(operatingHours, 1));
  const gridImportMWh = round(operatingHours < 2 ? 0.4 + random() * 2.8 : random() * 0.7);
  const exportMWh = round(Math.max(0, generationMWh - auxiliaryConsumptionMWh - random() * 4));
  const factor = plant.capacityMW > 0 ? (generationMWh / (plant.capacityMW * 24)) * 100 : 0;
  const fuelRate = plant.fuelUnit === "L" ? 210 : plant.fuelUnit === "kg" ? 194 : 0.22;
  const fuelConsumption = plant.fuelUnit === "—" ? 0 : round(generationMWh * fuelRate);
  const fuelStockM3 = plant.fuelUnit === "—" ? 0 : round((plant.fuelUnit === "L" ? 3000 : 1800) * (0.52 + random() * 0.48));
  const dmWaterConsumptionM3 = plant.id === "sobadhanavi" ? round(generationMWh * 0.006) : 0;
  const dmWaterStockM3 = plant.id === "sobadhanavi" ? round(1300 + random() * 700) : 0;
  const windSpeedMps = plant.technology === "Wind" ? round(4.8 + random() * 10.2, 1) : 0;
  const windDirectionDeg = plant.technology === "Wind" ? Math.round(random() * 359) : 0;
  const waterLevelM = plant.technology === "Mini hydro" ? round(1.6 + random() * 4.7, 2) : 0;
  const waterFlowM3s = plant.technology === "Mini hydro" ? round(0.7 + random() * 7.5, 2) : 0;
  const netHeadM = plant.id === "makari-gad" ? round(18 + random() * 32, 1) : plant.technology === "Mini hydro" ? round(12 + random() * 35, 1) : 0;
  const trips = random() > 0.91 ? 1 : random() > 0.992 ? 2 : 0;
  const outageHours = round(trips ? 0.4 + random() * 5 : 0, 1);
  const lostEnergyMWh = round(outageHours * plant.capacityMW * (0.24 + random() * 0.12));
  const contractualOutageEnergyMWh =
    plant.id === "feni-lanka" ? round(lostEnergyMWh * (0.72 + random() * 0.22)) : 0;
  const availabilityPct = round(Math.max(80, 98.3 - outageHours * 2 + random() * 2), 1);
  // Daily reactive power is gross unit generation, not auxiliary/grid demand.
  // Sum stored hundredths so the site exactly reconciles, including shutdowns.
  const reactivePowerMvar = units.reduce(
    (sum, unit) => sum + Math.round(unit.reactivePowerMvar * 100), 0,
  ) / 100;
  // Preserve the former plant-reactive draw so unrelated seeded metrics do not shift.
  random();
  // Site hours are additive unit-hours, not elapsed wall-clock hours.
  const sumUnitHours = (field: "operatingHours" | "stoppedHours" | "synchronizedHours") =>
    round(units.reduce((sum, unit) => sum + unit[field], 0));
  const synchronizedHours = sumUnitHours("synchronizedHours");
  const metrics: StoredMetrics = {
    fuelCoverHours: fuelConsumption > 0 ? round((fuelStockM3 * 1000) / Math.max(fuelConsumption / 24, 1)) : 0,
    specificFuelConsumption: plant.fuelUnit === "—" ? 0 : round(185 + random() * 28, 1),
    heatRateKjKwh: plant.fuelUnit === "—" ? 0 : round(8500 + random() * 1800),
    bearingTemperatureC: round(42 + random() * 24, 1),
    gearboxTemperatureC: plant.technology === "Wind" ? round(45 + random() * 27, 1) : 0,
    exhaustTemperatureC: plant.technology === "Engine" || plant.technology === "Thermal" ? round(285 + random() * 115, 1) : 0,
    vibration: round(0.9 + random() * 3.2, 2),
    lubePressureBar: plant.technology === "Engine" ? round(3.1 + random() * 1.8, 2) : 0,
    faultCount: trips,
    feederTrips: plant.technology === "Wind" ? (random() > 0.97 ? 1 : 0) : 0,
    unitOperatingHours: sumUnitHours("operatingHours"),
    unitStoppedHours: sumUnitHours("stoppedHours"),
    contractualOutageEnergyMWh,
  };
  const estimatedRevenueUsd = round(exportMWh * (52 + random() * 16));
  const estimatedOperatingCostUsd = round(generationMWh * (plant.fuelUnit === "—" ? 17 : 32 + random() * 16));

  return {
    plantId: plant.id,
    source: "simulated" as const,
    day,
    generationMWh,
    exportMWh,
    activePowerMW: round(unitOutputMW, 2),
    reactivePowerMvar,
    auxiliaryPowerMW,
    auxiliaryConsumptionMWh,
    gridImportMWh,
    plantFactorPct: round(factor, 2),
    availabilityPct,
    runningUnits,
    fuelConsumption,
    fuelStockM3,
    dmWaterStockM3,
    dmWaterConsumptionM3,
    windSpeedMps,
    windDirectionDeg,
    waterLevelM,
    waterFlowM3s,
    netHeadM,
    synchronizedHours,
    trips,
    outageHours,
    lostEnergyMWh,
    specificFuelConsumption: metrics.specificFuelConsumption,
    heatRateKjKwh: metrics.heatRateKjKwh,
    estimatedRevenueUsd,
    estimatedOperatingCostUsd,
    units,
    metrics,
  };
}

function makeEvents(plant: PlantSeed, from: Date, to: Date) {
  const rows: Array<typeof plantEventsTable.$inferInsert> = [];
  const firstMonth = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));

  for (let month = new Date(firstMonth); month <= to; month.setUTCMonth(month.getUTCMonth() + 1)) {
    const random = makeRandom(`${plant.id}:events:${month.toISOString().slice(0, 7)}`);
    const eventCount = random() > 0.54 ? 1 + Math.floor(random() * 3) : 0;
    for (let index = 0; index < eventCount; index += 1) {
      const eventDay = 1 + Math.floor(random() * dayCountInMonth(month.getUTCFullYear(), month.getUTCMonth() + 1));
      const date = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), eventDay, Math.floor(random() * 24), Math.floor(random() * 60)));
      if (date < from || date > to) continue;
      const isMaintenance = random() > 0.77;
      const isCritical = !isMaintenance && random() > 0.88;
      const severity = isCritical ? "critical" : isMaintenance ? "info" : "warning";
      const category = isMaintenance ? "Maintenance" : plant.technology === "Wind" ? "Turbine / feeder" : "Trip / outage";
      const message = isMaintenance
        ? `${plant.unitNames[Math.floor(random() * plant.unitNames.length)]} planned inspection`
        : plant.technology === "Wind"
          ? "Wind turbine vibration threshold exceeded; unit inspected"
          : "Unit protection trip followed by operator reset";
      const durationHours = isMaintenance ? 2 + random() * 8 : 0.3 + random() * 4.7;
      rows.push({
        id: `demo-${plant.id}-${date.toISOString().slice(0, 10)}-${index}`,
        plantId: plant.id,
        occurredAt: date,
        severity,
        category,
        message,
        durationHours: round(durationHours, 1),
        lostEnergyMWh: isMaintenance ? 0 : round(durationHours * plant.capacityMW * 0.04, 2),
        status: date.getTime() > to.getTime() - 2 * 24 * 60 * 60 * 1000 ? "active" : isMaintenance ? "planned" : "resolved",
      });
    }
  }
  return rows;
}

export async function seedPowerPlantDemoData(): Promise<{ plants: number; dailyRecords: number; events: number }> {
  await db
    .insert(powerPlantsTable)
    .values(
      DEMO_PLANTS.map((plant) => ({
        id: plant.id,
        name: plant.name,
        country: plant.country,
        technology: plant.technology,
        capacityMW: plant.capacityMW,
        unitNames: plant.unitNames,
        timezone: plant.timezone,
        monthlyTargetMWh: plant.monthlyTargetMWh,
        fuelType: plant.fuelType,
        fuelUnit: plant.fuelUnit,
      })),
    )
    .onConflictDoUpdate({
      target: powerPlantsTable.id,
      set: {
        name: sql`excluded.name`,
        country: sql`excluded.country`,
        technology: sql`excluded.technology`,
        capacityMW: sql`excluded.capacity_mw`,
        unitNames: sql`excluded.unit_names`,
        timezone: sql`excluded.timezone`,
        monthlyTargetMWh: sql`excluded.monthly_target_mwh`,
        fuelType: sql`excluded.fuel_type`,
        fuelUnit: sql`excluded.fuel_unit`,
      },
    });

  const start = new Date(`${DEMO_DATA_START}T00:00:00.000Z`);
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const dailyRows: Array<ReturnType<typeof buildDailyRow>> = [];
  for (const plant of DEMO_PLANTS) {
    for (const day = new Date(start); day <= end; day.setUTCDate(day.getUTCDate() + 1)) {
      dailyRows.push(buildDailyRow(plant, day.toISOString().slice(0, 10)));
    }
  }

  for (let offset = 0; offset < dailyRows.length; offset += 250) {
    await db
      .insert(plantDailyRecordsTable)
      .values(dailyRows.slice(offset, offset + 250))
      // Never replace stored history just because the demo generator changed.
      .onConflictDoNothing({
        target: [plantDailyRecordsTable.plantId, plantDailyRecordsTable.day],
      });
  }

  const events = DEMO_PLANTS.flatMap((plant) => makeEvents(plant, start, end));
  for (let offset = 0; offset < events.length; offset += 250) {
    await db
      .insert(plantEventsTable)
      .values(events.slice(offset, offset + 250))
      .onConflictDoUpdate({
        target: plantEventsTable.id,
        set: {
          severity: sql`excluded.severity`,
          category: sql`excluded.category`,
          message: sql`excluded.message`,
          durationHours: sql`excluded.duration_hours`,
          lostEnergyMWh: sql`excluded.lost_energy_mwh`,
          status: sql`excluded.status`,
        },
      });
  }

  const [plantCount] = await db.select({ value: count() }).from(powerPlantsTable);
  const [dailyCount] = await db.select({ value: count() }).from(plantDailyRecordsTable);
  const [eventCount] = await db.select({ value: count() }).from(plantEventsTable);
  return {
    plants: Number(plantCount?.value ?? 0),
    dailyRecords: Number(dailyCount?.value ?? 0),
    events: Number(eventCount?.value ?? 0),
  };
}

export async function listSeededPlants() {
  const plants = await db.select().from(powerPlantsTable).orderBy(asc(powerPlantsTable.name));
  const countryOrder: Record<string, number> = { "Sri Lanka": 0, Nepal: 1, Bangladesh: 2 };
  return plants.sort((left, right) => {
    const countryDifference = (countryOrder[left.country] ?? 99) - (countryOrder[right.country] ?? 99);
    return countryDifference || left.name.localeCompare(right.name);
  });
}

export async function findPlant(id: string) {
  const [plant] = await db.select().from(powerPlantsTable).where(eq(powerPlantsTable.id, id)).limit(1);
  return plant ?? null;
}
