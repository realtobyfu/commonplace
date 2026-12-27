/**
 * The exact text each working-memory item puts in the prompt. The planner
 * counts these same strings, so an item's cost is what it really takes up.
 */

interface PassageSource {
  id: string;
  text: string;
  ordinal: number;
  author: string;
  workTitle: string;
}

export function renderPassage(passage: PassageSource, state: string): string {
  if (state === "compressed") {
    return `[compressed passage: ${passage.workTitle} §${passage.ordinal}]`;
  }
  return `[p:${passage.id}] (${passage.author}, ${passage.workTitle} §${passage.ordinal})\n${passage.text}`;
}

export function renderCard(input: {
  title: string;
  body: string;
  state: string;
  passages: readonly PassageSource[];
}): string {
  if (input.state === "compressed") {
    return `## Concept card: ${input.title}\n${input.body}`;
  }
  return [
    `## Concept card: ${input.title}`,
    input.body,
    ...input.passages.map((passage) => renderPassage(passage, "hydrated")),
  ].join("\n\n");
}

// Summaries carry the same [p:ID] marker as passages, so without this line the
// model quotes them as if the author had written them.
const SUMMARY_NOTE =
  "Section summaries written by a model, not the author's words. " +
  "Cite them, but never put them in quotation marks.";

/** The exact compact representation used for a compressed work in a prompt. */
export function renderCompressedWorkSummary(input: {
  title: string;
  orientationSummary: string | null;
}): string {
  return [
    `## About ${input.title}`,
    input.orientationSummary ??
      "Orientation unavailable — hydrate this work to inspect its section summaries.",
  ].join("\n");
}

export function renderWorkSummary(input: {
  title: string;
  orientationSummary: string | null;
  state: string;
  summaries: Array<{ passageId: string; ordinal: number; text: string }>;
}): string {
  if (input.state === "compressed") {
    return renderCompressedWorkSummary(input);
  }
  const lines = input.summaries.map((s) => `[p:${s.passageId}] §${s.ordinal}: ${s.text}`);
  return [`## About ${input.title}`, SUMMARY_NOTE, ...lines].join("\n");
}
