/**
 * Evidence-backed unit ratings are recorded separately from simulator limits.
 * Add an entry only when operator-provided nameplate documentation identifies
 * the exact unit and rated output.
 */
export type VerifiedUnitRating = {
  ratingMW: number;
  evidence: {
    document: string;
    pageOrSection: string;
  };
};

export const VERIFIED_UNIT_RATINGS_MW: Record<
  string,
  Record<string, VerifiedUnitRating>
> = {};

export function getVerifiedUnitRating(
  plantId: string,
  unitName: string,
): VerifiedUnitRating | undefined {
  const rating = VERIFIED_UNIT_RATINGS_MW[plantId]?.[unitName];
  if (!rating) return undefined;
  if (
    !Number.isFinite(rating.ratingMW) ||
    rating.ratingMW <= 0 ||
    typeof rating.evidence?.document !== "string" ||
    !rating.evidence.document.trim() ||
    typeof rating.evidence?.pageOrSection !== "string" ||
    !rating.evidence.pageOrSection.trim()
  ) {
    throw new Error(`Verified unit rating for ${plantId}/${unitName} requires a positive MW rating and a nameplate document citation.`);
  }
  return rating;
}
