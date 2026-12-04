import type { PowerPlant, StoredUnit } from "@workspace/db";
import { allocateWithinLimits } from "./power-allocation";
import { getIllustrativeUnitRatingsMWIfConfigured } from "./power-unit-ratings";

export type LivePlantState = {
  status: "running" | "standby" | "maintenance" | "offline";
  activePowerMW: number;
  reactivePowerMvar: number;
  auxiliaryPowerMW: number;
  gridImportPowerMW: number;
  runningUnits: number | null;
  totalUnits: number;
  unitOutputAvailable: boolean;
  operatingHours: number;
  windSpeedMps: number;
  windDirectionDeg: number;
  waterLevelM: number;
  waterFlowM3s: number;
  netHeadM: number;
  temperatureC: number;
  gearboxTemperatureC: number;
  exhaustTemperatureC: number;
  vibration: number;
  lubePressureBar: number;
  dataAgeMinutes: number;
  lastUpdated: string;
  units: StoredUnit[];
};

export type SimulatedDailyEnergy = {
  day: string;
  generationMWh: number;
  exportMWh: number;
  auxiliaryConsumptionMWh: number;
  gridImportMWh: number;
  unitGenerationMWh: Record<string, number>;
  elapsedHours: number;
};

type DailyEnergyCache = {
  completedThrough: number;
  generationMWh: number;
  exportMWh: number;
  auxiliaryConsumptionMWh: number;
  gridImportMWh: number;
  unitGenerationMWh: Record<string, number>;
};

const MINUTE_MS = 60_000;
const dailyEnergyCache = new Map<string, DailyEnergyCache>();

function makeRandom(seed: string): () => number {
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

function localDateAndTime(timezone: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    day: `${value.year}-${value.month}-${value.day}`,
    hour: Number(value.hour ?? 0),
  };
}

function unitTelemetry(
  plant: PowerPlant,
  random: () => number,
  runningUnitIndices: number[],
  ratingsMW: number[],
  outputMW: number,
  operatingHours: number,
  windSpeedMps: number,
  windDirectionDeg: number,
  waterFlowM3s: number,
  netHeadM: number,
): StoredUnit[] {
  const names = plant.unitNames;
  const isWind = plant.technology === "Wind";
  const isHydro = plant.technology === "Mini hydro";
  const isEngine = plant.technology === "Engine";
  const runningRatings = runningUnitIndices.map((index) => ratingsMW[index]);
  // Preserve the old per-unit random draws so unrelated live telemetry remains
  // on the same deterministic sequence after replacing relative shares.
  for (let index = 0; index < runningUnitIndices.length; index += 1) random();
  const powers = allocateWithinLimits(outputMW, runningRatings);

  return names.map((name, index) => {
    const runningIndex = runningUnitIndices.indexOf(index);
    const isRunning = runningIndex !== -1;
    const status: StoredUnit["status"] = isRunning
      ? "running"
      : random() > 0.992
        ? "maintenance"
        : "standby";
    const unitPower = isRunning ? powers[runningIndex] : 0;
    const unitHours = isRunning ? round(operatingHours * (0.96 + random() * 0.04)) : 0;
    const temperature = round(
      (isEngine ? 68 : isWind ? 38 : 42) + random() * (isEngine ? 260 : 48),
      1,
    );

    return {
      id: `${plant.id}-${name}`,
      name,
      type: isWind
        ? "Wind turbine"
        : isHydro
          ? "Hydro unit"
          : isEngine
            ? "Engine"
            : name === "ST"
              ? "Steam turbine"
              : "Gas turbine",
      status,
      activePowerMW: unitPower,
      reactivePowerMvar: round(unitPower * (0.08 + random() * 0.1)),
      generationMWh: Math.floor(unitPower * unitHours * 100 + 1e-8) / 100,
      operatingHours: unitHours,
      stoppedHours: round(24 - unitHours),
      synchronizedHours: !isWind && !isHydro && isRunning ? unitHours : 0,
      availabilityPct: round(isRunning ? 97 + random() * 3 : 93 + random() * 7, 1),
      temperatureC: temperature,
      vibration: round((isWind ? 1.2 : 0.8) + random() * 3, 2),
      lubePressureBar: isEngine ? round(3.1 + random() * 1.8, 2) : 0,
      windSpeedMps: isWind ? windSpeedMps : 0,
      windDirectionDeg: isWind ? windDirectionDeg : 0,
      waterFlowM3s: isHydro ? round(waterFlowM3s / Math.max(runningUnitIndices.length, 1), 2) : 0,
      netHeadM: isHydro ? netHeadM : 0,
      faultCode: isWind && random() > 0.99 ? `WTG-${String(10 + Math.floor(random() * 90))}` : null,
    };
  });
}

export function getLivePlantState(plant: PowerPlant, at = new Date()): LivePlantState {
  const { day, hour } = localDateAndTime(plant.timezone, at);
  const minuteBucket = Math.floor(at.getTime() / 60_000);
  const random = makeRandom(`${plant.id}:${day}:${minuteBucket}`);
  const dispatch = makeRandom(`${plant.id}:${day}:dispatch`);
  let operatingHours = 24;
  let running = true;
  let windSpeedMps = 0;
  let windDirectionDeg = 0;
  let waterLevelM = 0;
  let waterFlowM3s = 0;
  let netHeadM = 0;
  let runningUnits = plant.unitNames.length;
  const ratingsMW = getIllustrativeUnitRatingsMWIfConfigured(plant.id, plant.unitNames, plant.capacityMW);
  let outputFactor = 0.55 + random() * 0.18;

  if (plant.technology === "Thermal" || plant.technology === "Engine") {
    const draw = dispatch();
    operatingHours = draw < 0.08 ? 22 + dispatch() * 2 : draw < 0.19 ? 0 : 6 + dispatch() * 10;
    const startHour = Math.floor(dispatch() * 24);
    const hourOffset = (hour - startHour + 24) % 24;
    running = operatingHours > 0 && hourOffset < operatingHours;
    runningUnits = running
      ? Math.max(1, Math.min(plant.unitNames.length, 1 + Math.floor(dispatch() * plant.unitNames.length)))
      : 0;
    outputFactor = 0.67 + random() * 0.2;
  } else if (plant.technology === "Wind") {
    windSpeedMps = round(3.8 + random() * 11.2, 1);
    windDirectionDeg = Math.round(random() * 359);
    running = windSpeedMps > 2.8;
    runningUnits = running
      ? Math.max(1, plant.unitNames.length - Math.floor(random() * 3))
      : 0;
    outputFactor = Math.max(0, Math.min(0.72, (windSpeedMps - 2.6) / 15));
  } else {
    waterLevelM = round(1.5 + random() * 4.5, 2);
    waterFlowM3s = round(0.7 + random() * 7.5, 2);
    netHeadM = plant.id === "makari-gad" ? round(18 + random() * 32, 1) : round(12 + random() * 38, 1);
    running = waterFlowM3s > 1.1;
    runningUnits = running
      ? Math.max(1, Math.min(plant.unitNames.length, 1 + Math.floor(random() * plant.unitNames.length)))
      : 0;
    outputFactor = 0.46 + random() * 0.16;
  }

  const runningUnitIndices = Array.from({ length: plant.unitNames.length }, (_, index) => ({
    index,
    order: dispatch(),
  }))
    .sort((left, right) => left.order - right.order || left.index - right.index)
    .slice(0, runningUnits)
    .map(({ index }) => index)
    .sort((left, right) => left - right);
  const runningCapacityMW = ratingsMW
    ? runningUnitIndices.reduce(
        (sum, index) => sum + Math.floor(ratingsMW[index] * 100 + 1e-8) / 100,
        0,
      )
    : running
      ? plant.capacityMW
      : 0;
  const activePowerMW = running
    ? round(Math.min(plant.capacityMW, runningCapacityMW) * outputFactor, 2)
    : 0;
  // Preserve the former plant-level draw so unrelated live telemetry stays on
  // the same deterministic random sequence.
  random();
  const auxiliaryPowerMW = round(plant.capacityMW * (0.008 + random() * 0.012), 3);
  const gridImportPowerMW = running
    ? round(random() > 0.96 ? auxiliaryPowerMW * (0.2 + random() * 0.5) : 0, 3)
    : round(auxiliaryPowerMW * (0.75 + random() * 0.5), 3);
  const status: LivePlantState["status"] = !running
    ? "standby"
    : runningUnits < plant.unitNames.length
      ? "running"
      : "running";
  const sampleTime = new Date(minuteBucket * 60_000);
  const dataAgeMinutes = Math.floor((at.getTime() - sampleTime.getTime()) / 60_000);
  const temperatureC = round(46 + random() * 26, 1);
  const gearboxTemperatureC = plant.technology === "Wind" ? round(45 + random() * 28, 1) : 0;
  const exhaustTemperatureC =
    plant.technology === "Thermal" || plant.technology === "Engine"
      ? round(290 + random() * 120, 1)
      : 0;
  const vibration = round(0.9 + random() * 3.1, 2);
  const lubePressureBar = plant.technology === "Engine" ? round(3.1 + random() * 1.8, 2) : 0;
  const units = ratingsMW
    ? unitTelemetry(
        plant,
        random,
        runningUnitIndices,
        ratingsMW,
        activePowerMW,
        operatingHours,
        windSpeedMps,
        windDirectionDeg,
        waterFlowM3s,
        netHeadM,
      )
    : [];
  // When a unit profile is configured, reactive output reconciles to the
  // rounded unit readings. Without one, keep only a plant-level estimate.
  const reactivePowerMvar = ratingsMW
    ? units.reduce((sum, unit) => sum + Math.round(unit.reactivePowerMvar * 100), 0) / 100
    : round(activePowerMW * (0.08 + random() * 0.1));

  return {
    status,
    activePowerMW,
    reactivePowerMvar,
    auxiliaryPowerMW,
    gridImportPowerMW,
    runningUnits: ratingsMW ? runningUnits : null,
    totalUnits: plant.unitNames.length,
    unitOutputAvailable: ratingsMW !== null,
    operatingHours: running ? round(operatingHours, 1) : 0,
    windSpeedMps,
    windDirectionDeg,
    waterLevelM,
    waterFlowM3s,
    netHeadM,
    temperatureC,
    gearboxTemperatureC,
    exhaustTemperatureC,
    vibration,
    lubePressureBar,
    dataAgeMinutes,
    lastUpdated: sampleTime.toISOString(),
    units,
  };
}

/**
 * Integrate the same minute-based simulated output used by the live cards into
 * today's UTC daily bucket. Completed historical days remain database-backed.
 */
export function getSimulatedDailyEnergy(plant: PowerPlant, at = new Date()): SimulatedDailyEnergy {
  const currentMinute = Math.floor(at.getTime() / MINUTE_MS) * MINUTE_MS;
  const day = new Date(currentMinute).toISOString().slice(0, 10);
  const dayStart = Date.parse(`${day}T00:00:00.000Z`);
  const cacheKey = `${plant.id}:${day}`;
  let cached = dailyEnergyCache.get(cacheKey);

  if (!cached) {
    cached = {
      completedThrough: dayStart - MINUTE_MS,
      generationMWh: 0,
      exportMWh: 0,
      auxiliaryConsumptionMWh: 0,
      gridImportMWh: 0,
      unitGenerationMWh: {},
    };
  }

  // Live queries move forward in time. If a caller asks for an earlier instant,
  // calculate it independently so the cache never serves a future total.
  const canCache = currentMinute - MINUTE_MS >= cached.completedThrough;
  const result = canCache
    ? { ...cached }
    : {
        completedThrough: dayStart - MINUTE_MS,
        generationMWh: 0,
        exportMWh: 0,
        auxiliaryConsumptionMWh: 0,
        gridImportMWh: 0,
        unitGenerationMWh: {},
      };
  result.unitGenerationMWh = { ...result.unitGenerationMWh };
  const completedMinute = currentMinute - MINUTE_MS;

  for (let timestamp = result.completedThrough + MINUTE_MS; timestamp <= completedMinute; timestamp += MINUTE_MS) {
    const sample = getLivePlantState(plant, new Date(timestamp));
    result.generationMWh += sample.activePowerMW / 60;
    result.exportMWh += Math.max(0, sample.activePowerMW - sample.auxiliaryPowerMW) / 60;
    result.auxiliaryConsumptionMWh += sample.auxiliaryPowerMW / 60;
    result.gridImportMWh += sample.gridImportPowerMW / 60;
    for (const unit of sample.units) {
      result.unitGenerationMWh[unit.name] = (result.unitGenerationMWh[unit.name] ?? 0) + unit.activePowerMW / 60;
    }
    result.completedThrough = timestamp;
  }

  if (canCache) {
    dailyEnergyCache.delete(cacheKey);
    dailyEnergyCache.set(cacheKey, { ...result, unitGenerationMWh: { ...result.unitGenerationMWh } });
    while (dailyEnergyCache.size > 256) {
      const oldestKey = dailyEnergyCache.keys().next().value;
      if (oldestKey === undefined) break;
      dailyEnergyCache.delete(oldestKey);
    }
  }

  // Include the elapsed part of the current minute using the exact live sample
  // that is shown on the dashboard.
  const partialMinuteHours = Math.max(0, at.getTime() - currentMinute) / 3_600_000;
  if (partialMinuteHours > 0) {
    const current = getLivePlantState(plant, new Date(currentMinute));
    result.generationMWh += current.activePowerMW * partialMinuteHours;
    result.exportMWh += Math.max(0, current.activePowerMW - current.auxiliaryPowerMW) * partialMinuteHours;
    result.auxiliaryConsumptionMWh += current.auxiliaryPowerMW * partialMinuteHours;
    result.gridImportMWh += current.gridImportPowerMW * partialMinuteHours;
    for (const unit of current.units) {
      result.unitGenerationMWh[unit.name] =
        (result.unitGenerationMWh[unit.name] ?? 0) + unit.activePowerMW * partialMinuteHours;
    }
  }

  const unitGenerationMWh = Object.fromEntries(
    Object.entries(result.unitGenerationMWh).map(([name, value]) => [name, round(value)]),
  );
  const unitNames = Object.keys(unitGenerationMWh);
  if (unitNames.length) {
    const roundedPlantGeneration = round(result.generationMWh);
    const roundedUnitGeneration = Object.values(unitGenerationMWh).reduce((sum, value) => sum + value, 0);
    const largestUnitName = unitNames.reduce((largest, name) =>
      unitGenerationMWh[name] > unitGenerationMWh[largest] ? name : largest,
    );
    unitGenerationMWh[largestUnitName] = round(unitGenerationMWh[largestUnitName] + roundedPlantGeneration - roundedUnitGeneration);
  }

  return {
    day,
    generationMWh: round(result.generationMWh),
    exportMWh: round(result.exportMWh),
    auxiliaryConsumptionMWh: round(result.auxiliaryConsumptionMWh),
    gridImportMWh: round(result.gridImportMWh),
    unitGenerationMWh,
    elapsedHours: Math.max(0, at.getTime() - dayStart) / 3_600_000,
  };
}

export function getHourlyPowerTrend(plant: PowerPlant, now = new Date()) {
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  return Array.from({ length: 60 }, (_, index) => {
    const timestamp = new Date(currentMinute - (59 - index) * 60_000);
    const live = getLivePlantState(plant, timestamp);
    return {
      timestamp: timestamp.toISOString(),
      activePowerMW: live.activePowerMW,
      reactivePowerMvar: live.reactivePowerMvar,
      targetPowerMW: plant.capacityMW,
    };
  });
}

export function getUnitPowerTrend(plant: PowerPlant, now = new Date()) {
  const currentMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  const intervalMs = 30 * 60_000;
  const sampleCount = 7 * 24 * 60 / 30 + 1;
  return Array.from({ length: sampleCount }, (_, index) => {
    const timestamp = new Date(currentMinute - (sampleCount - 1 - index) * intervalMs);
    const live = getLivePlantState(plant, timestamp);
    return {
      timestamp: timestamp.toISOString(),
      units: live.units.map((unit) => ({
        id: unit.id,
        name: unit.name,
        type: unit.type,
        activePowerMW: unit.activePowerMW,
        reactivePowerMvar: unit.reactivePowerMvar,
      })),
    };
  });
}
