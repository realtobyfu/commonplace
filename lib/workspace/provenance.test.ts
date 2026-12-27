import { describe, expect, it } from "vitest";
import {
  citationsInContext,
  normalizeProvenanceMarkers,
  parseRouterPicks,
  stripProvenanceMarkers,
} from "./provenance";

const ID_A = "11111111-2222-3333-4444-555555555555";
const ID_B = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

describe("stripProvenanceMarkers", () => {
  it("removes markers and collects passage ids in order", () => {
    const text = `Nietzsche inverts this [[p:${ID_A}]] while Plato grounds it in the forms [[p:${ID_B}]].`;
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe(
      "Nietzsche inverts this while Plato grounds it in the forms.",
    );
    expect(passageIds).toEqual([ID_A, ID_B]);
  });

  it("dedupes repeated citations, keeping first-seen order", () => {
    const text = `A [[p:${ID_B}]] B [[p:${ID_A}]] C [[p:${ID_B}]]`;
    const { passageIds } = stripProvenanceMarkers(text);
    expect(passageIds).toEqual([ID_B, ID_A]);
  });

  it("leaves text without markers untouched", () => {
    const { clean, passageIds } = stripProvenanceMarkers("No claims here.");
    expect(clean).toBe("No claims here.");
    expect(passageIds).toEqual([]);
  });

  it("strips bare-UUID markers too — gpt-oss-120b regularly drops the p: prefix", () => {
    const text = `Kant's universalizability test [[${ID_A}]] versus Schopenhauer's compassion [[${ID_B}]].`;
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe(
      "Kant's universalizability test versus Schopenhauer's compassion.",
    );
    expect(passageIds).toEqual([ID_A, ID_B]);
  });

  it("strips malformed citation attempts without counting them as real citations", () => {
    // verified live: gpt-oss-120b sometimes cites a short ordinal ("§11")
    // instead of the real passage UUID — never resolvable, but should not
    // leak "[[p:11]]" into the reader-facing prose either.
    const text = "Moral judgments are reactive and hostile. [[p:11]], [[p:19]]";
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("Moral judgments are reactive and hostile.");
    expect(passageIds).toEqual([]);
  });

  it("strips single-closing-bracket §-segment shapes and rescues the UUID", () => {
    // verified live: gpt-oss-120b emits [[p:UUID]§0] — one closing bracket,
    // a section segment, then the final bracket. The well-formed pass can't
    // match it, but the malformed pass should strip it cleanly AND keep the
    // full UUID as a real citation.
    const text = `Ressentiment breeds imaginary revenge [[p:${ID_A}]§0] over deeds.`;
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("Ressentiment breeds imaginary revenge over deeds.");
    expect(passageIds).toEqual([ID_A]);
  });

  it("handles the bare-UUID §-segment variant too", () => {
    const text = `The forms ground judgment [[${ID_B}]§12].`;
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("The forms ground judgment.");
    expect(passageIds).toEqual([ID_B]);
  });

  it("strips truncated-UUID §-shapes without inventing a citation", () => {
    // the live sample: the model truncated the UUID mid-way, so nothing is
    // resolvable — the whole token must still strip without eating prose.
    const text =
      "Slave morality says no [[p:6e9396b4-1c2d-4f5a-8b7c-43b]§0] to the outside.";
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("Slave morality says no to the outside.");
    expect(passageIds).toEqual([]);
  });

  it("does not eat prose around adjacent malformed markers", () => {
    const text = `Before [[p:11]§0] middle [[p:${ID_A}]§3] after.`;
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("Before middle after.");
    expect(passageIds).toEqual([ID_A]);
  });

  it("strips fullwidth-bracket ordinal citations the model improvises", () => {
    // verified live: gpt-oss-120b sometimes emits 【p:30】 instead of [[p:uuid]]
    const text = "justice is clarified in the city soul 【p:30】 . And again 【p:31】.";
    const { clean, passageIds } = stripProvenanceMarkers(text);
    expect(clean).toBe("justice is clarified in the city soul. And again.");
    expect(passageIds).toEqual([]);
  });
});

describe("normalizeProvenanceMarkers", () => {
  const normalize = (text: string, allowed = [ID_A, ID_B]) =>
    normalizeProvenanceMarkers(text, allowed);

  it.each([
    ["a well-formed marker", `[[p:${ID_B.toUpperCase()}]]`],
    ["a bare id", `[[${ID_B}]]`],
    ["a section segment", `[[p:${ID_B}]§12]`],
    ["a section segment after a space", `[[p:${ID_B}] §12]`],
    ["the form used in working memory", `[p:${ID_B}]`],
    ["fullwidth brackets around an id", `【p:${ID_B}】`],
  ])("keeps %s in one shape", (_name, marker) => {
    expect(normalize(`Forms ground judgment ${marker}.`)).toBe(
      `Forms ground judgment [[p:${ID_B}]].`,
    );
  });

  it.each([
    ["a passage that was not in memory", `[[p:${ID_A}]]`],
    ["a short ordinal", "[[p:11]]"],
    ["a truncated id", "[[p:6e9396b4-1c2d-4f5a-8b7c-43b]§0]"],
    ["fullwidth brackets", "【p:30】"],
  ])("removes %s and repairs the punctuation", (_name, marker) => {
    expect(normalize(`The city is just ${marker} , he says ${marker}.`, [ID_B])).toBe(
      "The city is just, he says.",
    );
  });

  it("collapses repeats at one site and keeps repeats at different sites", () => {
    expect(
      normalize(`One [[p:${ID_A}]], [[p:${ID_A}]] [[p:11]], [[p:${ID_B}]]. Two [[p:${ID_A}]].`),
    ).toBe(`One [[p:${ID_A}]] [[p:${ID_B}]]. Two [[p:${ID_A}]].`);
  });

  it("splits a marker that names several passages", () => {
    expect(normalize(`One [[p:${ID_A}, p:${ID_B}]].`)).toBe(`One [[p:${ID_A}]] [[p:${ID_B}]].`);
    expect(normalize(`One [[p:${ID_A}, p:${ID_B}]].`, [ID_B])).toBe(`One [[p:${ID_B}]].`);
  });

  it("leaves code and nested lists as written", () => {
    const text = [
      "Use `[[Int]]`, `a  b`:",
      "```swift",
      "func f() {",
      "    let grid: [[Int]] = []",
      "}",
      "```",
      "- one",
      "  - two",
    ].join("\n");
    expect(normalize(text)).toBe(text);
    expect(stripProvenanceMarkers(text).clean).toBe(text);
  });

  it("does not make up an id from a longer one", () => {
    expect(normalize(`One [[p:99${ID_A}]].`)).toBe("One.");
  });

  it("drops a marker that the answer ended inside", () => {
    expect(normalize("The soul has three parts [[p:1111")).toBe("The soul has three parts");
  });

  it("reads the same as the stripped answer once its markers are removed", () => {
    const text = `A [[p:${ID_A}]] and [[p:19]] B [[${ID_B}]§2] ; C.\n\nD [[p:${ID_B}]]!`;
    expect(stripProvenanceMarkers(normalize(text)).clean).toBe(
      stripProvenanceMarkers(text).clean,
    );
  });
});

describe("citationsInContext", () => {
  it("keeps the allowed subset in the model's citation order", () => {
    expect(citationsInContext([ID_B, ID_A], [ID_A])).toEqual([ID_A]);
  });

  it("rejects a real-looking citation when its passage was not hydrated", () => {
    const notInContext = "99999999-8888-7777-6666-555555555555";
    expect(citationsInContext([ID_A, notInContext], [ID_A])).toEqual([ID_A]);
  });

  it("compares identifiers case-insensitively", () => {
    expect(citationsInContext([ID_A.toUpperCase()], [ID_A])).toEqual([ID_A.toUpperCase()]);
  });

  it("rejects all citations when the prompt had no hydrated evidence", () => {
    expect(citationsInContext([ID_A, ID_B], [])).toEqual([]);
  });
});

describe("parseRouterPicks", () => {
  it("parses a bare JSON array", () => {
    const picks = parseRouterPicks(
      `[{"type":"card","id":"c1"},{"type":"work","id":"w1"}]`,
    );
    expect(picks).toEqual([
      { type: "card", id: "c1" },
      { type: "work", id: "w1" },
    ]);
  });

  it("parses an {items: [...]} object", () => {
    const picks = parseRouterPicks(`{"items":[{"type":"card","id":"c1"}]}`);
    expect(picks).toEqual([{ type: "card", id: "c1" }]);
  });

  it("survives prose and code fences around the JSON", () => {
    const picks = parseRouterPicks(
      'Sure! Here is the selection:\n```json\n{"items":[{"type":"card","id":"c9"}]}\n```',
    );
    expect(picks).toEqual([{ type: "card", id: "c9" }]);
  });

  it("returns [] on garbage (loop falls back to retrieval)", () => {
    expect(parseRouterPicks("I cannot answer that.")).toEqual([]);
    expect(parseRouterPicks("")).toEqual([]);
    expect(parseRouterPicks(`{"items": "none"}`)).toEqual([]);
  });

  it("drops entries with wrong shape, keeps valid ones", () => {
    const picks = parseRouterPicks(
      `[{"type":"card","id":"ok"},{"type":"shelf","id":"bad"},{"type":"work"}]`,
    );
    expect(picks).toEqual([{ type: "card", id: "ok" }]);
  });
});
