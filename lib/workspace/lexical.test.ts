import { describe, expect, it } from "vitest";
import { extractTerms, rankCards, rankPassages, rankWorks } from "./lexical";

describe("extractTerms", () => {
  it.each([
    ["What does Kant say about duty?", ["kant", "duty"]],
    ["What does Nietzsche say about pity?", ["nietzsche", "pity"]],
    ["What does Plato think justice is?", ["plato", "justice"]],
    ["What is the general will in Rousseau?", ["general", "will", "rousseau"]],
    ["Kant's duty and Plato’s Forms", ["kant", "duty", "plato", "forms"]],
    ["Didn't Hegel reject this?", ["hegel", "reject"]],
    ["Émile and the naïve Übermensch", ["emile", "naive", "ubermensch"]],
    ["Why was SE-0306 async/await?", ["0306", "async", "await"]],
    ["Duty, duty, DUTY", ["duty"]],
  ])("%s", (question, terms) => {
    expect(extractTerms(question)).toEqual(terms);
  });

  it.each(["", "   ", "What about these, and why?", "???"])("finds nothing in %j", (question) => {
    expect(extractTerms(question)).toEqual([]);
  });

  it("keeps the first eight terms, all safe to put in a pattern", () => {
    const terms = extractTerms("alpha beta gamma delta epsilon zeta eta.* theta(x) iota kappa");
    expect(terms).toHaveLength(8);
    expect(terms[0]).toBe("alpha");
    for (const term of terms) expect(term).toMatch(/^[a-z0-9]{3,}$/);
  });
});

describe("ranking", () => {
  const work = (id: string, nameHits: number, bestSectionHits: number, sectionsAtBest: number) => ({
    id,
    title: `Work ${id}`,
    nameHits,
    bestSectionHits,
    sectionsAtBest,
  });

  it("puts a named author first, then the closest section, then how many there are", () => {
    const works = [
      work("d", 0, 1, 90),
      work("c", 0, 2, 1),
      work("b", 0, 2, 7),
      work("a", 1, 0, 0),
      work("e", 1, 1, 2),
    ];
    expect(rankWorks(works).map((w) => w.id)).toEqual(["e", "a", "b", "c", "d"]);
    expect(rankWorks([...works].reverse())).toEqual(rankWorks(works));
  });

  it("weighs a card's title above its body and settles ties by title", () => {
    const cards = [
      { id: "1", title: "The will", titleHits: 0, bodyHits: 2 },
      { id: "2", title: "Justice", titleHits: 0, bodyHits: 0 },
      { id: "3", title: "Duty", titleHits: 1, bodyHits: 0 },
      { id: "4", title: "Dialectic", titleHits: 0, bodyHits: 0 },
    ];
    expect(rankCards(cards).map((c) => c.title)).toEqual([
      "Duty",
      "The will",
      "Dialectic",
      "Justice",
    ]);
  });

  it("ranks passages by distinct terms, then occurrences, then id", () => {
    const passages = [
      { passageId: "b", summaryHits: 1, nameHits: 0, occurrences: 3 },
      { passageId: "a", summaryHits: 1, nameHits: 0, occurrences: 3 },
      { passageId: "c", summaryHits: 1, nameHits: 0, occurrences: 9 },
      { passageId: "d", summaryHits: 0, nameHits: 1, occurrences: 0 },
      { passageId: "e", summaryHits: 1, nameHits: 1, occurrences: 1 },
    ];
    expect(rankPassages(passages).map((p) => p.passageId)).toEqual(["e", "d", "c", "a", "b"]);
  });
});
