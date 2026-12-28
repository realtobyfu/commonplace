import { extractTerms } from "./lexical";
import { countPromptTokens } from "./promptBudget";
import { stripProvenanceMarkers } from "./provenance";

/**
 * Earlier turns, used only to work out what a follow-up refers to. They are
 * never evidence: citation markers are removed and the heading says so.
 */

export const HISTORY_EXCHANGES = 2;
const TURN_TOKEN_LIMIT = 450;
const HISTORY_TOKEN_LIMIT = 1_500;
const HISTORY_HEADING =
  "EARLIER IN THIS CONVERSATION (only for working out what the question refers to; " +
  "not evidence, do not cite or quote it):";

export interface Exchange {
  question: string;
  answer: string;
}

/** The last finished exchanges, oldest first. Input is in the order written. */
export function completedExchanges(
  messages: ReadonlyArray<{ role: string; content: string }>,
  limit = HISTORY_EXCHANGES,
): Exchange[] {
  const exchanges: Exchange[] = [];
  messages.forEach((message, i) => {
    const next = messages[i + 1];
    if (message.role === "user" && next?.role === "assistant" && next.content.trim()) {
      exchanges.push({ question: message.content, answer: next.content });
    }
  });
  return exchanges.slice(-limit);
}

/** Cut to a token limit, at the end of a sentence when one is near enough. */
export function truncateToTokens(text: string, limit: number): string {
  const trimmed = text.trim();
  if (countPromptTokens(trimmed) <= limit) return trimmed;
  let low = 0;
  let high = trimmed.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    // One token is kept back for the ellipsis.
    if (countPromptTokens(trimmed.slice(0, middle)) <= limit - 1) low = middle;
    else high = middle - 1;
  }
  const cut = trimmed.slice(0, low);
  const sentenceEnd = [...cut.matchAll(/[.!?]["”’)]?(?=\s)/g)].at(-1);
  if (sentenceEnd && sentenceEnd.index >= cut.length / 2) {
    return cut.slice(0, sentenceEnd.index + sentenceEnd[0].length);
  }
  return `${cut.replace(/\s+\S*$/, "")}…`;
}

/** The prompt section, or "" when there is nothing earlier to show. */
export function renderHistory(exchanges: readonly Exchange[]): string {
  const blocks = exchanges.map(({ question, answer }) =>
    [
      `Reader: ${truncateToTokens(question, TURN_TOKEN_LIMIT)}`,
      `Answer: ${truncateToTokens(stripProvenanceMarkers(answer).clean, TURN_TOKEN_LIMIT)}`,
    ].join("\n"),
  );
  while (blocks.length > 0) {
    const section = [HISTORY_HEADING, ...blocks].join("\n\n");
    if (countPromptTokens(section) < HISTORY_TOKEN_LIMIT) return section;
    blocks.shift();
  }
  return "";
}

const BACK_REFERENCE_RE =
  /\b(these|those|this|that|they|them|he|she|his|her|it|its|both|former|latter|same)\b/i;

/**
 * What to search for. A question that leans on the one before it ("which of
 * these three…") is searched together with that question. The current words
 * come first, because only the first few terms of the text are searched.
 */
export function resolveSearchText(current: string, previous: string | null): string {
  if (!previous) return current;
  const dependsOnPrevious =
    extractTerms(current).length < 2 || BACK_REFERENCE_RE.test(current);
  return dependsOnPrevious ? `${current} ${previous}` : current;
}
