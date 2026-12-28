import { describe, expect, it } from "vitest";
import { pageTitle } from "./title";

describe("pageTitle", () => {
  it("uses a short question whole", () => {
    expect(pageTitle(" What is\nduty? ")).toBe("What is duty? | Commonplace");
  });

  it("cuts a long one at a word", () => {
    const title = pageTitle(
      "How does Kant ground morality in reason, and where does Schopenhauer part ways with him?",
    );
    expect(title).toBe("How does Kant ground morality in reason, and where does… | Commonplace");
  });

  it("cuts a single long word, and falls back without a question", () => {
    expect(pageTitle("a".repeat(80))).toBe(`${"a".repeat(60)}… | Commonplace`);
    expect(pageTitle(null)).toBe("Commonplace");
    expect(pageTitle("  ")).toBe("Commonplace");
  });
});
