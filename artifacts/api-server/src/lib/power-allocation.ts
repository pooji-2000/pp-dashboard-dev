// Allocate integer hundredths by largest remainder. Every share is bounded by
// [0, rounded total], and the shares reconcile exactly at storage precision.
// These are relative dispatch weights, not per-unit nameplate capacities.
export function allocateTotal(total: number, weights: number[]): number[] {
  const hundredths = Math.round(total * 100);
  if (!Number.isFinite(total) || total < 0 || !Number.isSafeInteger(hundredths)) {
    throw new Error("Simulated power and generation totals must be finite, nonnegative and safely representable");
  }
  if (weights.length === 0) {
    if (hundredths !== 0) throw new Error("Cannot allocate nonzero totals without running units");
    return [];
  }
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (weight / weightSum) * hundredths);
  const shares = exact.map(Math.floor);
  const order = exact.map((value, index) => ({ index, remainder: value - shares[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const residual = hundredths - shares.reduce((sum, share) => sum + share, 0);
  for (let index = 0; index < residual; index += 1) {
    shares[order[index].index] += 1;
  }
  return shares.map((share) => share / 100);
}

// Use the capacity budget itself as the weight. Integer budgets mean largest
// remainder rounding cannot put any share above its individual physical limit.
export function allocateWithinLimits(total: number, limits: number[]): number[] {
  const budgets = limits.map((limit) => {
    const budget = Math.floor(limit * 100 + 1e-8);
    if (!Number.isFinite(limit) || limit < 0 || !Number.isSafeInteger(budget)) {
      throw new Error("Unit limits must be finite, nonnegative and safely representable");
    }
    return budget;
  });
  const requested = Math.round(total * 100);
  if (!Number.isFinite(total) || total < 0 || !Number.isSafeInteger(requested)) {
    throw new Error("Simulated power and generation totals must be finite, nonnegative and safely representable");
  }
  if (budgets.length === 0) return allocateTotal(total, []);
  const budget = budgets.reduce((sum, value) => sum + value, 0);
  if (requested > budget) throw new Error("Requested total exceeds running unit rated limits");
  if (budget === 0) return budgets.map(() => 0);
  return allocateTotal(total, budgets);
}
