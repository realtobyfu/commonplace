import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

function luminance(token: string): number {
  const hex = css.match(new RegExp(`--color-${token}:\\s*#([0-9a-f]{6})`))?.[1];
  if (!hex) throw new Error(`No colour token named ${token}`);
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light! + 0.05) / (dark! + 0.05);
}

// WCAG AA for text of ordinary size. Pin amber is left out: it marks, it is
// never text.
describe.each(["paper", "paper-recessed"])("text on %s", (background) => {
  it.each(["ink", "ink-muted", "ink-faint", "verdigris"])("%s is readable", (text) => {
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
  });
});
