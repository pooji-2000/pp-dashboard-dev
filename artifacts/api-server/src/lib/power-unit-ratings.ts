// Illustrative simulator ratings, not verified equipment specifications.
// Keep this source independent of the database so live and daily simulations
// can use the same assumptions.
export const ILLUSTRATIVE_UNIT_RATINGS_MW: Record<string, Record<string, number>> = {
  yugadhanavi: { GT01: 112.5, GT02: 112.5, ST: 75 },
  sobadhanavi: { GT01: 230, ST: 120 },
  pawandanavi: Object.fromEntries(
    Array.from({ length: 12 }, (_, index) => [`PD${String(index + 1).padStart(2, "0")}`, 10 / 12]),
  ),
  assupiniella: { Unit01: 2, Unit02: 2 },
  belihuloya: { Unit01: 1.1, Unit02: 1.1 },
  "makari-gad": { Unit01: 5, Unit02: 5 },
  "raj-lanka": Object.fromEntries(
    Array.from({ length: 6 }, (_, index) => [`Engine-${String(index + 1).padStart(2, "0")}`, 8.7]),
  ),
  "lakdhanavi-bangla": Object.fromEntries(
    Array.from({ length: 6 }, (_, index) => [`Engine-${String(index + 1).padStart(2, "0")}`, 8.7]),
  ),
  "feni-lanka": Object.fromEntries(
    Array.from({ length: 7 }, (_, index) => [`DG${String(index + 1).padStart(2, "0")}`, 114 / 7]),
  ),
};

export function getIllustrativeUnitRatingsMW(
  plantId: string,
  unitNames: string[],
  plantCapacityMW: number,
): number[] {
  const ratings = getIllustrativeUnitRatingsMWIfConfigured(plantId, unitNames, plantCapacityMW);
  if (!ratings) {
    throw new Error(`Illustrative unit ratings are missing or inconsistent for plant ${plantId}`);
  }
  return ratings;
}

export function getIllustrativeUnitRatingsMWIfConfigured(
  plantId: string,
  unitNames: string[],
  plantCapacityMW: number,
): number[] | null {
  const ratingsByName = ILLUSTRATIVE_UNIT_RATINGS_MW[plantId];
  if (!ratingsByName) return null;

  const ratings = unitNames.map((name) => ratingsByName?.[name]);
  if (
    unitNames.length === 0 ||
    new Set(unitNames).size !== unitNames.length ||
    ratings.some((rating) => !Number.isFinite(rating) || rating === undefined || rating <= 0) ||
    !Number.isFinite(plantCapacityMW) ||
    Math.abs(ratings.reduce<number>((sum, rating) => sum + (rating ?? 0), 0) - plantCapacityMW) > 1e-8
  ) {
    throw new Error(`Illustrative unit ratings are missing or inconsistent for plant ${plantId}`);
  }
  return ratings as number[];
}
