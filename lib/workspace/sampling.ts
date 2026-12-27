/**
 * Which rows to keep when only `cap` of `total` fit. Taking the first `cap`
 * would describe a long book by its opening, so the kept rows are spread
 * across the whole range, always including the first and the last.
 */
export function evenlySpacedIndices(total: number, cap: number): number[] {
  if (total <= 0 || cap <= 0) return [];
  if (total <= cap) return Array.from({ length: total }, (_, i) => i);
  if (cap === 1) return [0];
  // total > cap makes each step longer than 1, so rounding cannot repeat an index.
  const step = (total - 1) / (cap - 1);
  return Array.from({ length: cap }, (_, i) => Math.round(i * step));
}
