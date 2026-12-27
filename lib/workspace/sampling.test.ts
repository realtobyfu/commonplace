import { describe, expect, it } from "vitest";
import { evenlySpacedIndices } from "./sampling";

describe("evenlySpacedIndices", () => {
  it.each([1, 39, 40])("keeps everything when %i rows fit under 40", (total) => {
    expect(evenlySpacedIndices(total, 40)).toEqual(Array.from({ length: total }, (_, i) => i));
  });

  it.each([41, 198, 521])("spreads 40 unique, increasing indices over %i rows", (total) => {
    const picked = evenlySpacedIndices(total, 40);
    expect(picked).toHaveLength(40);
    expect(picked[0]).toBe(0);
    expect(picked.at(-1)).toBe(total - 1);
    for (let i = 1; i < picked.length; i++) {
      expect(picked[i]!).toBeGreaterThan(picked[i - 1]!);
    }
  });

  it("handles empty input and tiny caps", () => {
    expect(evenlySpacedIndices(0, 40)).toEqual([]);
    expect(evenlySpacedIndices(10, 0)).toEqual([]);
    expect(evenlySpacedIndices(10, 1)).toEqual([0]);
    expect(evenlySpacedIndices(10, 2)).toEqual([0, 9]);
  });
});
