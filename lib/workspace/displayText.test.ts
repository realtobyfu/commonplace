import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { displayAuthor, isRule, widenThinSpaces } from "./displayText";

describe("widenThinSpaces", () => {
  it("widens every thin space", () => {
    expect(widenThinSpaces("Immanuel\u202fKant")).toBe("Immanuel\u00a0Kant");
    expect(widenThinSpaces("a\u2009b\u200ac\u2006d\u2008e")).toBe(
      "a\u00a0b\u00a0c\u00a0d\u00a0e",
    );
  });

  it("leaves all other characters alone", () => {
    const text = "thing\u2011in\u2011itself — a b\u00a0c\u2003d\ne";
    expect(widenThinSpaces(text)).toBe(text);
  });
});

describe("isRule", () => {
  it.each(["---", "-----", "***", "___", "- - -", " * * * ", "---  "])("accepts %j", (line) => {
    expect(isRule(line)).toBe(true);
  });

  it.each(["", "--", "- item", "|---|", "|---|---|", "**bold**", "--*", "--- a", "—"])(
    "refuses %j",
    (line) => {
      expect(isRule(line)).toBe(false);
    },
  );
});

describe("displayAuthor", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(process.cwd(), "corpus/swift-evolution/manifest.json"), "utf8"),
  ) as { works: Array<{ author: string; authorDisplay: string }> };

  it.each(manifest.works.map((work) => [work.author, work.authorDisplay]))(
    "shows %s as %s",
    (author, name) => {
      expect(displayAuthor(author)).toBe(name);
    },
  );

  it.each([
    ["plato", "Plato"],
    ["Jean-Jacques Rousseau", "Jean-Jacques Rousseau"],
    ["G. W. F. Hegel", "G. W. F. Hegel"],
  ])("shows %s as %s", (author, name) => {
    expect(displayAuthor(author)).toBe(name);
  });
});
