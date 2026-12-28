import { stripProvenanceMarkers } from "./provenance";

/**
 * Checking an answer's quotations against the texts, without a model. A match
 * means the words are in the corpus. It says nothing about whether the answer
 * reads them correctly.
 */

export type QuoteStatus = "verbatim" | "summary" | "not_found";

export interface QuoteCheck {
  quote: string;
  status: QuoteStatus;
  passageId?: string;
  /** Where the words were found, for a reader. */
  label?: string;
}

export interface QuoteSource {
  /** Passages are the author's words; notes are summaries and card bodies. */
  kind: "passage" | "note";
  label: string;
  passageId?: string;
  /** Text as normaliseForMatch returns it. */
  normalised: string;
}

const MIN_WORDS = 5;
const MIN_CHARS = 30;
const MIN_FRAGMENT_WORDS = 3;
export const MAX_QUOTES_PER_MESSAGE = 20;

/** Lines that start a block of their own, so no quotation runs into them. */
const BLOCK_START_RE = /^\s*(?:\||#{1,6}\s|[-•*]\s|\d+[.)]\s)/;

/** Quotations long enough to check, in the order they appear. */
export function extractQuotes(markdown: string): string[] {
  const found: string[] = [];
  const prose = stripProvenanceMarkers(markdown).clean.replace(/```[\s\S]*?(?:```|$)/g, "\n\n");
  for (const { text, isBlockQuote } of splitBlocks(prose)) {
    if (isBlockQuote && !/["“”]/.test(text)) found.push(withoutAttribution(text));
    else found.push(...quotedSpans(text));
  }
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const raw of found) {
    const quote = stripEmphasis(raw).replace(/\s+/g, " ").trim();
    const key = normaliseForMatch(quote);
    if (quote.length < MIN_CHARS || key.split(" ").length < MIN_WORDS || seen.has(key)) continue;
    seen.add(key);
    quotes.push(quote);
  }
  return quotes;
}

function splitBlocks(markdown: string): Array<{ text: string; isBlockQuote: boolean }> {
  const blocks: Array<{ lines: string[]; isBlockQuote: boolean }> = [];
  let open = false;
  for (const line of markdown.split("\n")) {
    const isBlockQuote = /^\s*>/.test(line);
    const text = isBlockQuote ? line.replace(/^\s*>\s?/, "") : line;
    if (text.trim() === "") {
      open = false;
      continue;
    }
    const last = blocks.at(-1);
    if (open && last?.isBlockQuote === isBlockQuote && !BLOCK_START_RE.test(text)) {
      last.lines.push(text);
    } else {
      blocks.push({ lines: [text], isBlockQuote });
      open = true;
    }
  }
  return blocks.map(({ lines, isBlockQuote }) => ({ text: lines.join("\n"), isBlockQuote }));
}

/** Drop a closing "— Kant, Critique" line or "(Critique §12)" note. */
function withoutAttribution(text: string): string {
  return text.replace(/\n\s*[—–-][^\n]*$/, "").replace(/\s*\([^()]*§[^()]*\)\s*$/, "");
}

/** Spans in double quotes. A mark that is never closed is ignored. */
function quotedSpans(text: string): string[] {
  const spans: string[] = [];
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const mark = text[i]!;
    if (!/["“”]/.test(mark)) continue;
    const opens =
      mark === "“" ||
      // A straight mark opens after a space or a bracket, before a word.
      (mark === '"' && /^[\s([—–*_/]?$/.test(text[i - 1] ?? "") && /\S/.test(text[i + 1] ?? ""));
    if (opens) {
      start = i + 1;
    } else if (start !== -1) {
      spans.push(text.slice(start, i));
      start = -1;
    }
  }
  return spans;
}

function stripEmphasis(text: string): string {
  return text.replace(/\*+/g, "").replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1");
}

/** Reduce text to its words, so line breaks, case and punctuation do not matter. */
export function normaliseForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[_*]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The parts of a quotation that must appear word for word. An ellipsis, or a
 * [bracketed] change by the writer, stands for text that need not match.
 */
export function quoteFragments(quote: string): string[] {
  return quote
    .split(/…|\.(?:\s*\.){2,}|\S*\[[^\]]*\]\S*/)
    .map(normaliseForMatch)
    .filter((fragment) => fragment.split(" ").length >= MIN_FRAGMENT_WORDS);
}

function containsInOrder(normalised: string, fragments: readonly string[]): boolean {
  const haystack = ` ${normalised} `;
  let from = 0;
  for (const fragment of fragments) {
    const at = haystack.indexOf(` ${fragment} `, from);
    if (at === -1) return false;
    // Step back over the closing space, so the next fragment can share it.
    from = at + fragment.length + 1;
  }
  return true;
}

/**
 * Where a quotation comes from. Earlier sources win, but the author's words
 * always win over a note. Null when too little is left to check.
 */
export function matchQuote(quote: string, sources: readonly QuoteSource[]): QuoteCheck | null {
  const fragments = quoteFragments(quote);
  if (fragments.length === 0) return null;
  const matches = sources.filter((source) => containsInOrder(source.normalised, fragments));
  const source = matches.find((match) => match.kind === "passage") ?? matches[0];
  if (!source) return { quote, status: "not_found" };
  return {
    quote,
    status: source.kind === "passage" ? "verbatim" : "summary",
    label: source.label,
    ...(source.passageId ? { passageId: source.passageId } : {}),
  };
}

/** The quotations of one answer worth checking: not the question, not a title. */
export function quotesToCheck(
  answer: string,
  question: string,
  titles: readonly string[] = [],
): string[] {
  const known = [question, ...titles].map((text) => ` ${normaliseForMatch(text)} `);
  return extractQuotes(answer)
    .filter((quote) => !known.some((text) => text.includes(` ${normaliseForMatch(quote)} `)))
    .slice(0, MAX_QUOTES_PER_MESSAGE);
}

/** One line for the reader, such as "1 word for word, 2 not found in the texts". */
export function describeQuotes(checks: readonly QuoteCheck[]): string {
  const count = (status: QuoteStatus) => checks.filter((c) => c.status === status).length;
  const parts: Array<[number, string]> = [
    [count("verbatim"), "word for word"],
    [count("summary"), "from model-written summaries"],
    [count("not_found"), "not found in the texts"],
  ];
  return parts
    .filter(([n]) => n > 0)
    .map(([n, text]) => `${n} ${text}`)
    .join(", ");
}
