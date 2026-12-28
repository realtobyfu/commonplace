/**
 * Keyword search without a database: which words of a question to search for,
 * and how to order what they match. This is what routing and retrieval run on
 * when no embedding model is available. The queries are in lexicalSearch.ts.
 */

const MAX_TERMS = 8;
const MIN_TERM_LENGTH = 3;

// "will" is deliberately absent: the will is a subject of this corpus.
const STOPWORDS = new Set(
  `a about above after again against all also am an and any are aren as at be because been before
  below between both but by can cannot could couldn did didn do does doesn doing don down during
  each either else ever every few for former from further get give given had hadn has hasn have
  haven he her here hers herself him himself his how however i if in instead into is isn it its
  itself just latter let ll many may me might more most much must my myself neither no nor not now
  of off on once one only onto or other others our ours out over own per perhaps please quite
  rather re really said same say saying says see seem seems shall she should shouldn since so some
  such than that the their theirs them themselves then there these they this those three through
  thus to together too two under until up upon us use used using ve very was wasn we were weren
  what whatever when where whether which while who whom whose why with within without won would
  wouldn yet you your yours
  according answer argue argues ask asks believe believes compare compared comparison consider
  contrast define describe describes differ differs difference different discuss explain explains
  explanation know like look make makes mean meaning means passage passages question questions
  relate related relates relation relationship show similar summarise summarize talk tell text
  texts thing things think thinks thought understand view views want work works write writes`.split(
    /\s+/,
  ),
);

/** Content words of a question, in the order asked. Only [a-z0-9] survives. */
export function extractTerms(text: string): string[] {
  const words = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]s(?![a-z0-9])/g, "")
    .split(/[^a-z0-9]+/);
  const terms = new Set<string>();
  for (const word of words) {
    if (word.length < MIN_TERM_LENGTH || STOPWORDS.has(word)) continue;
    terms.add(word);
    if (terms.size === MAX_TERMS) break;
  }
  return [...terms];
}

/** Code-unit order, so the result does not depend on the server's locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface WorkHits {
  id: string;
  title: string;
  /** Distinct terms found in the author or the title. */
  nameHits: number;
  /** Most distinct terms found together in one section summary. */
  bestSectionHits: number;
  /** How many sections reach that best count. */
  sectionsAtBest: number;
}

export function rankWorks<T extends WorkHits>(works: readonly T[]): T[] {
  const score = (w: WorkHits) => 3 * w.nameHits + w.bestSectionHits;
  return [...works].sort(
    (a, b) =>
      score(b) - score(a) ||
      b.sectionsAtBest - a.sectionsAtBest ||
      compareText(a.title, b.title) ||
      compareText(a.id, b.id),
  );
}

export interface CardHits {
  id: string;
  title: string;
  titleHits: number;
  bodyHits: number;
}

export function rankCards<T extends CardHits>(cards: readonly T[]): T[] {
  const score = (c: CardHits) => 3 * c.titleHits + c.bodyHits;
  return [...cards].sort(
    (a, b) =>
      score(b) - score(a) || compareText(a.title, b.title) || compareText(a.id, b.id),
  );
}

export interface PassageHits {
  passageId: string;
  /** Distinct terms found in the summary. */
  summaryHits: number;
  /** Distinct terms found in the author or the title of the work. */
  nameHits: number;
  /** Every occurrence of any term in the summary. */
  occurrences: number;
}

/** Ties fall to the passage id, which says nothing about its place in a book. */
export function rankPassages<T extends PassageHits>(passages: readonly T[]): T[] {
  const score = (p: PassageHits) => p.summaryHits + 2 * p.nameHits;
  return [...passages].sort(
    (a, b) =>
      score(b) - score(a) ||
      b.occurrences - a.occurrences ||
      compareText(a.passageId, b.passageId),
  );
}
