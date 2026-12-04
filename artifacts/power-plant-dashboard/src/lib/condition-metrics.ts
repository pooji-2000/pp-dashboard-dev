// Equipment-condition readings (temperatures, vibration, lube pressure and
// exhaust) are intentionally kept out of the dashboard and its downloads.
const conditionPattern = /temperature|vibration|lube|exhaust|bearing/i;

export function isConditionMetric(key: string) {
  return conditionPattern.test(key);
}

export function isHiddenPlantMetric(key: string) {
  return isConditionMetric(key) || /fuel.?cover|heat.?rate/i.test(key);
}

export function withoutHiddenMetricFields<T extends object>(rows: T[]): Partial<T>[] {
  return rows.map((row) => Object.fromEntries(
    Object.entries(row).filter(([key]) => !isHiddenPlantMetric(key)),
  ) as Partial<T>);
}
