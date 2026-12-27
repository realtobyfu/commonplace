import { describe, expect, it } from "vitest";
import { formatDate, formatRelativeTime } from "./time";

const NOW = "2026-12-27T12:00:00.000Z";

describe("formatRelativeTime", () => {
  it.each([
    ["2026-12-27T12:00:05.000Z", "just now"], // the browser's clock runs ahead
    ["2026-12-27T11:59:01.000Z", "just now"],
    ["2026-12-27T11:59:00.000Z", "1m ago"],
    ["2026-12-27T11:00:01.000Z", "59m ago"],
    ["2026-12-27T11:00:00.000Z", "1h ago"],
    ["2026-12-26T12:00:01.000Z", "23h ago"],
    ["2026-12-26T12:00:00.000Z", "1d ago"],
    ["2026-12-20T12:00:01.000Z", "6d ago"],
    ["2026-12-20T12:00:00.000Z", "Dec 20"],
    ["2026-07-17T08:00:00.000Z", "Jul 17"],
    ["2025-07-17T08:00:00.000Z", "Jul 17, 2025"],
  ])("shows %s as %s", (iso, text) => {
    expect(formatRelativeTime(iso, NOW)).toBe(text);
  });
});

describe("formatDate", () => {
  it("does not depend on the machine's time zone", () => {
    expect(formatDate("2026-07-17T23:59:00.000Z", NOW)).toBe("Jul 17");
    expect(formatDate("2026-07-17T00:01:00.000Z", NOW)).toBe("Jul 17");
  });
});
