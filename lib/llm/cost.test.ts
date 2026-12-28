import { afterEach, describe, expect, it, vi } from "vitest";
import { parseSpendCap } from "./cost";

describe("parseSpendCap", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  afterEach(() => void warn.mockClear());

  it.each([
    [undefined, 25],
    ["", 25],
    ["  ", 25],
    ["0", 0],
    ["10", 10],
    [" 2.5 ", 2.5],
  ])("reads %j as %d", (value, cap) => {
    expect(parseSpendCap(value)).toBe(cap);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["$5", "five", "-1", "Infinity", "NaN"])("warns about %j and uses 25", (value) => {
    expect(parseSpendCap(value)).toBe(25);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
