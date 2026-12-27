import { describe, expect, it } from "vitest";
import {
  completedExchanges,
  renderHistory,
  resolveSearchText,
  truncateToTokens,
} from "./history";
import { countPromptTokens } from "./promptBudget";

const ID = "473e3a15-cfaa-4560-9fde-40f36274bbec";

describe("completedExchanges", () => {
  it("keeps the last finished pairs and skips unanswered questions", () => {
    const messages = [
      { role: "user", content: "one" },
      { role: "assistant", content: "first" },
      { role: "user", content: "failed" },
      { role: "user", content: "two" },
      { role: "assistant", content: "second" },
      { role: "user", content: "blank" },
      { role: "assistant", content: "  " },
      { role: "user", content: "three" },
      { role: "assistant", content: "third" },
    ];
    expect(completedExchanges(messages).map((e) => e.question)).toEqual(["two", "three"]);
    // A window that opens on an answer has no question to pair it with.
    expect(completedExchanges(messages.slice(1, 3))).toEqual([]);
  });
});

describe("renderHistory", () => {
  it("is empty without earlier turns", () => {
    expect(renderHistory([])).toBe("");
  });

  it("removes citation markers and says it is not evidence", () => {
    const section = renderHistory([
      { question: "What is justice?", answer: `Doing one's own work [[p:${ID}]].` },
    ]);
    expect(section).toContain("not evidence, do not cite or quote it");
    expect(section).toContain("Reader: What is justice?\nAnswer: Doing one's own work.");
    expect(section).not.toContain(ID);
  });

  it("cuts long answers at a sentence and stays under the section limit", () => {
    const answer = "Kant holds that duty is necessity out of respect for law. ".repeat(200);
    const section = renderHistory([
      { question: "First?", answer },
      { question: "Second?", answer },
    ]);
    expect(countPromptTokens(section)).toBeLessThan(1_500);
    expect(section).toContain("First?");
    expect(section.endsWith("for law.")).toBe(true);
  });

  it("drops the oldest exchange first when two do not fit", () => {
    const long = "word ".repeat(2_000);
    const section = renderHistory([
      { question: `oldest ${long}`, answer: long },
      { question: `newest ${long}`, answer: long },
    ]);
    expect(section).toContain("newest");
    expect(section).not.toContain("oldest");
    expect(countPromptTokens(section)).toBeLessThan(1_500);
  });
});

describe("truncateToTokens", () => {
  it("marks a cut that falls inside a sentence", () => {
    const cut = truncateToTokens("one two three four five six", 4);
    expect(cut).toBe("one two…");
    expect(truncateToTokens(" short ", 4)).toBe("short");
  });
});

describe("resolveSearchText", () => {
  const previous = "How do Plato, Kant and Schopenhauer see beauty?";
  it.each([
    "Which of these three trusts reason most?",
    "How does he describe duty and freedom?",
    "And Hegel?",
    "Why?",
  ])("adds the earlier question to %j", (current) => {
    expect(resolveSearchText(current, previous)).toBe(`${current} ${previous}`);
  });

  it("leaves a question that stands alone, or has nothing before it", () => {
    const current = "What does Kant say about duty?";
    expect(resolveSearchText(current, previous)).toBe(current);
    expect(resolveSearchText("Why?", null)).toBe("Why?");
  });
});
