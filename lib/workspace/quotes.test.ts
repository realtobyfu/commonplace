import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  describeQuotes,
  extractQuotes,
  matchQuote,
  normaliseForMatch,
  quoteFragments,
  quotesToCheck,
  type QuoteSource,
} from "./quotes";

/** Lines of a corpus file as they are stored: hard-wrapped, _emphasis_ kept. */
function corpusLines(file: string, from: string, count: number): string {
  const lines = readFileSync(path.join(process.cwd(), "corpus", file), "utf8").split("\n");
  const start = lines.findIndex((line) => line.includes(from));
  if (start === -1) throw new Error(`Not in ${file}: ${from}`);
  return lines.slice(start, start + count).join("\n");
}

const SCHOPENHAUER = corpusLines(
  "schopenhauer/studies-in-pessimism.txt",
  "taking a _purely objective interest_",
  4,
);

const passage: QuoteSource = {
  kind: "passage",
  label: "Studies in Pessimism §30",
  passageId: "passage-1",
  normalised: normaliseForMatch(SCHOPENHAUER),
};
const summary: QuoteSource = {
  kind: "note",
  label: "Critique of Pure Reason §8",
  passageId: "passage-2",
  normalised: normaliseForMatch("Kant argues that freedom is not contradictory in itself."),
};

describe("extractQuotes", () => {
  it("ignores strings in code blocks", () => {
    expect(
      extractQuotes('Like so:\n```swift\nprint("one two three four five six seven")\n```\nDone.'),
    ).toEqual([]);
  });

  const span = "a man tries to acquire direct mastery";

  it.each([
    ["curly quotes", `He says that “${span}” over things.`],
    ["straight quotes", `He says that "${span}" over things.`],
    ["a block quote", `He says:\n\n> ${span}\n\nand moves on.`],
    ["a block quote with quote marks", `> "${span}"\n> — Schopenhauer`],
    ["a block quote with its source", `> ${span}\n> — Schopenhauer, Studies §30`],
    ["emphasis inside", `He says that “a man tries to acquire *direct* **mastery**”.`],
    ["a citation inside", `“${span} [[p:11111111-2222-3333-4444-555555555555]]”`],
    ["a hard line break", `He says that "a man tries\nto acquire direct mastery".`],
  ])("reads %s", (_name, markdown) => {
    expect(extractQuotes(markdown)).toEqual([span]);
  });

  it("ignores short quotations and repeats", () => {
    expect(extractQuotes(`A "striking effect", "the fair sex", “${span}”, “${span}.”`)).toEqual([
      span,
    ]);
  });

  it("ignores an unpaired mark and never pairs across a block", () => {
    expect(extractQuotes(`An "unclosed start here, then "${span}" ends.`)).toEqual([span]);
    expect(extractQuotes(`An "unclosed start of a phrase\n\nand its end" elsewhere.`)).toEqual([]);
    expect(extractQuotes(`- An "unclosed start of a phrase\n- and its end" elsewhere.`)).toEqual([]);
  });
});

describe("matchQuote", () => {
  it.each([
    ["hard-wrapped text with emphasis", "taking a purely objective interest in anything; and the reason of it seems to me"],
    ["an ellipsis", "a purely objective interest in anything … A man tries to acquire direct mastery"],
    ["three dots", "a purely objective interest in anything... tries to acquire direct mastery"],
    ["a bracketed word", "the reason of it seems to me to be [this]. A man tries to acquire direct mastery"],
    ["a bracketed capital", "[T]aking a purely objective interest in anything"],
    ["narrow no-break spaces", "taking\u202fa\u202fpurely\u202fobjective interest in\u202fanything"],
  ])("finds the author's words despite %s", (_name, quote) => {
    expect(matchQuote(quote, [summary, passage])).toEqual({
      quote,
      status: "verbatim",
      label: "Studies in Pessimism §30",
      passageId: "passage-1",
    });
  });

  it("names a model-written summary as such", () => {
    const quote = "Kant argues that freedom is not contradictory";
    expect(matchQuote(quote, [passage, summary])?.status).toBe("summary");
    // The same words in a passage are the author's.
    expect(
      matchQuote(quote, [summary, { ...summary, kind: "passage" }])?.status,
    ).toBe("verbatim");
  });

  it("does not find changed words, reordered parts, or parts from two sources", () => {
    for (const quote of [
      "taking a purely subjective interest in anything",
      "tries to acquire direct mastery … a purely objective interest in anything",
      "a purely objective interest … freedom is not contradictory",
      "aking a purely objective interest in anything",
    ]) {
      expect(matchQuote(quote, [passage, summary])).toEqual({ quote, status: "not_found" });
    }
  });

  it("leaves out a quotation with nothing long enough to check", () => {
    expect(quoteFragments("so then … and thus … it was")).toEqual([]);
    expect(matchQuote("so then … and thus … it was", [passage])).toBeNull();
  });
});

describe("quotesToCheck", () => {
  it("skips the reader's own words and the titles of works", () => {
    const answer =
      "You ask whether “the will can ever be free of desire”. In “Fundamental Principles of the " +
      "Metaphysic of Morals” he writes “nothing can possibly be conceived in the world”.";
    expect(
      quotesToCheck(answer, "Can the will can ever be free of desire?", [
        "Fundamental Principles of the Metaphysic of Morals",
      ]),
    ).toEqual(["nothing can possibly be conceived in the world"]);
  });
});

describe("describeQuotes", () => {
  it("counts only what is there", () => {
    expect(
      describeQuotes([
        { quote: "a", status: "verbatim" },
        { quote: "b", status: "not_found" },
        { quote: "c", status: "not_found" },
      ]),
    ).toBe("1 word for word, 2 not found in the texts");
  });
});
