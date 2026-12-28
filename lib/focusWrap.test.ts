import { describe, expect, it } from "vitest";
import { wrapFocus } from "./focusWrap";

describe("wrapFocus", () => {
  it.each([
    ["wraps from the last to the first", 3, 2, false, 0],
    ["wraps from the first to the last", 3, 0, true, 2],
    ["leaves the way forward to the browser", 3, 1, false, null],
    ["leaves the way back to the browser", 3, 1, true, null],
    ["enters at the start", 3, -1, false, 0],
    ["enters at the end with Shift", 3, -1, true, 2],
    ["stays on the only element", 1, 0, false, 0],
    ["has nowhere to go in an empty layer", 0, -1, false, null],
  ])("%s", (_name, count, current, backwards, next) => {
    expect(wrapFocus(count, current, backwards)).toBe(next);
  });
});
