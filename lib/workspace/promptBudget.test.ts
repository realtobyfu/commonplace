import { describe, expect, it } from "vitest";
import {
  countPromptTokens,
  leftOutMessage,
  leftOutTitles,
  planSynthesisPrompt,
  renderSynthesisPrompt,
} from "./promptBudget";

describe("synthesis prompt budget", () => {
  it("accounts for the exact rendered request, including system, question, and separators", () => {
    const system = "Answer only from supplied evidence.";
    const question = "How does justice relate to education?";
    const blocks = [
      { kind: "evidence" as const, text: "[p:a] Evidence one." },
      { kind: "orientation" as const, text: "## About Republic\nA dialogue about civic order." },
    ];
    const planned = planSynthesisPrompt({
      system,
      question,
      blocks,
      detailedEvidenceBudgetTokens: 1_000,
    });
    expect(planned.prompt).toBe(renderSynthesisPrompt({ question, blocks: planned.blocks }));
    expect(planned.budget.renderedInputTokens).toBe(
      countPromptTokens(system) + countPromptTokens(planned.prompt),
    );
  });

  it("caps orientation separately and keeps total input plus output reserve inside the provider window", () => {
    const planned = planSynthesisPrompt({
      system: "Ground every claim.",
      question: "Explain the disagreement.",
      detailedEvidenceBudgetTokens: 200_000,
      blocks: [
        { kind: "evidence", text: "evidence ".repeat(100_000) },
        { kind: "orientation", text: "orientation ".repeat(10_000) },
      ],
    });
    expect(planned.budget.orientationTokens).toBeLessThanOrEqual(planned.budget.orientationLimitTokens);
    expect(planned.budget.evidenceTokens).toBeLessThanOrEqual(planned.budget.evidenceLimitTokens);
    expect(planned.budget.renderedInputTokens + planned.budget.outputReserveTokens).toBeLessThanOrEqual(planned.budget.providerContextTokens);
  });

  it("leaves the prompt unchanged when there is no earlier turn", () => {
    const blocks = [{ kind: "evidence" as const, text: "[p:a] Evidence." }];
    const expected = "WORKING MEMORY:\n[p:a] Evidence.\n\n===\n\nReader's question: Why?";
    expect(renderSynthesisPrompt({ question: "Why?", blocks })).toBe(expected);
    expect(renderSynthesisPrompt({ question: "Why?", blocks, history: "" })).toBe(expected);
  });

  it("puts earlier turns between memory and the question, and counts them", () => {
    const input = {
      system: "Answer.",
      question: "Which of these?",
      blocks: [{ kind: "evidence" as const, text: "[p:a] Evidence." }],
      detailedEvidenceBudgetTokens: 1_000,
    };
    const without = planSynthesisPrompt(input);
    const withHistory = planSynthesisPrompt({ ...input, history: "EARLIER: Kant or Hegel?" });
    const { prompt } = withHistory;
    expect(prompt.indexOf("Evidence.")).toBeLessThan(prompt.indexOf("EARLIER"));
    expect(prompt.indexOf("EARLIER")).toBeLessThan(prompt.indexOf("Which of these?"));
    expect(withHistory.budget.basePromptTokens).toBeGreaterThan(without.budget.basePromptTokens);
  });

  it("names hydrated items that did not fit", () => {
    const entries = [
      { item: { title: "Justice" }, block: { kind: "evidence" as const, text: "justice ".repeat(20) } },
      { item: { title: "Duty" }, block: { kind: "evidence" as const, text: "duty ".repeat(200) } },
      { item: { title: "Will" }, block: { kind: "orientation" as const, text: "note ".repeat(9_000) } },
    ];
    const planned = planSynthesisPrompt({
      system: "Answer.",
      question: "Why?",
      blocks: entries.map((entry) => entry.block),
      detailedEvidenceBudgetTokens: 100,
    });
    const titles = leftOutTitles(entries, planned.blocks);
    expect(titles).toEqual(["Duty"]);
    expect(leftOutMessage(titles)).toBe(
      "Held but not read this time: *Duty*. It did not fit the budget.",
    );
    expect(leftOutMessage(["Duty", "Will"])).toBe(
      "Held but not read this time: *Duty*, *Will*. They did not fit the budget.",
    );
  });
});
