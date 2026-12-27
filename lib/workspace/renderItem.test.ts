import { describe, expect, it } from "vitest";
import { countPromptTokens } from "./promptBudget";
import {
  renderCard,
  renderCompressedWorkSummary,
  renderPassage,
  renderWorkSummary,
} from "./renderItem";

const summaries = [
  { passageId: "passage-1", ordinal: 1, text: "Opening argument about justice." },
  { passageId: "passage-2", ordinal: 2, text: "Later argument about education." },
];
const [firstSummary, secondSummary] = summaries;

describe("work-summary prompt rendering", () => {
  it("renders only the compact orientation note when compressed", () => {
    const rendered = renderWorkSummary({
      title: "The Republic",
      orientationSummary: "A dialogue about justice, political order, and education.",
      state: "compressed",
      summaries,
    });

    expect(rendered).toBe(
      "## About The Republic\nA dialogue about justice, political order, and education.",
    );
    expect(rendered).not.toContain("[p:passage-1]");
    expect(rendered).not.toContain(firstSummary!.text);
    expect(rendered).not.toContain(secondSummary!.text);
  });

  it("renders passage summaries with provenance markers when hydrated", () => {
    const rendered = renderWorkSummary({
      title: "The Republic",
      orientationSummary: "This must not replace source evidence.",
      state: "hydrated",
      summaries,
    });

    expect(rendered).toBe(
      [
        "## About The Republic",
        "Section summaries written by a model, not the author's words. Cite them, but never put them in quotation marks.",
        "[p:passage-1] §1: Opening argument about justice.",
        "[p:passage-2] §2: Later argument about education.",
      ].join("\n"),
    );
    expect(rendered).not.toContain("This must not replace source evidence.");
  });

  it("uses the same compact representation for rendering and compressed token accounting", () => {
    const rendered = renderCompressedWorkSummary({
      title: "The Republic",
      orientationSummary: "A dialogue about justice, political order, and education.",
    });

    expect(
      renderWorkSummary({
        title: "The Republic",
        orientationSummary: "A dialogue about justice, political order, and education.",
        state: "compressed",
        summaries,
      }),
    ).toBe(rendered);
    expect(countPromptTokens(rendered)).toBeLessThan(
      countPromptTokens(
        renderWorkSummary({
          title: "The Republic",
          orientationSummary: "A dialogue about justice, political order, and education.",
          state: "hydrated",
          summaries,
        }),
      ),
    );
  });

  it("keeps a bounded, explicit fallback when an older work lacks an orientation note", () => {
    const rendered = renderWorkSummary({
      title: "The Republic",
      orientationSummary: null,
      state: "compressed",
      summaries,
    });

    expect(rendered).toBe(
      "## About The Republic\nOrientation unavailable — hydrate this work to inspect its section summaries.",
    );
    expect(rendered).not.toContain(firstSummary!.text);
  });
});

describe("card and passage prompt rendering", () => {
  const passage = {
    id: "passage-1",
    text: "Justice is doing one's own business.",
    ordinal: 12,
    author: "plato",
    workTitle: "The Republic",
  };

  it("carries the citation marker and the source line with a hydrated passage", () => {
    expect(renderPassage(passage, "hydrated")).toBe(
      "[p:passage-1] (plato, The Republic §12)\nJustice is doing one's own business.",
    );
    expect(renderPassage(passage, "compressed")).toBe("[compressed passage: The Republic §12]");
  });

  it("adds passages to a hydrated card and leaves them out of a compressed one", () => {
    const card = { title: "Justice", body: "A note.", passages: [passage] };
    expect(renderCard({ ...card, state: "hydrated" })).toBe(
      `## Concept card: Justice\n\nA note.\n\n${renderPassage(passage, "hydrated")}`,
    );
    expect(renderCard({ ...card, state: "compressed" })).toBe("## Concept card: Justice\nA note.");
  });
});
