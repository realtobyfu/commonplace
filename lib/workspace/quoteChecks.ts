import { createHash } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import {
  matchQuote,
  normaliseForMatch,
  quoteFragments,
  quotesToCheck,
  type QuoteCheck,
  type QuoteSource,
} from "./quotes";

/**
 * Looks up the quotations of a workspace's answers in its pack's texts.
 * Reads only. The corpus does not change between requests, so each answer is
 * checked once per server process.
 */

const MESSAGE_LIMIT = 50;
const CANDIDATE_LIMIT = 400;
const CACHE_LIMIT = 500;
const cache = new Map<string, QuoteCheck[]>();

function remember(key: string, checks: QuoteCheck[]): void {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  cache.set(key, checks);
}

/** Quote checks by assistant message id, or null for an unknown workspace. */
export async function checkWorkspaceQuotes(
  workspaceId: string,
): Promise<Record<string, QuoteCheck[]> | null> {
  const workspace = await db.query.workspaces.findFirst({
    where: eq(schema.workspaces.id, workspaceId),
    columns: { packId: true },
  });
  if (!workspace) return null;

  const messages = await db.query.messages.findMany({
    where: eq(schema.messages.workspaceId, workspaceId),
    orderBy: desc(schema.messages.createdAt),
    columns: { id: true, role: true, content: true },
    limit: MESSAGE_LIMIT * 2,
  });
  messages.reverse();

  const answers = messages.flatMap((message, i) => {
    if (message.role !== "assistant") return [];
    const question =
      messages.slice(0, i).findLast((earlier) => earlier.role === "user")?.content ?? "";
    const hash = createHash("sha256").update(`${question}\0${message.content}`).digest("hex");
    return [{ id: message.id, content: message.content, question, key: `${message.id}:${hash}` }];
  });

  const uncached = answers.filter((answer) => !cache.has(answer.key));
  if (uncached.length > 0) {
    const titles = await db
      .select({ title: schema.works.title })
      .from(schema.works)
      .where(eq(schema.works.packId, workspace.packId));
    const pending = uncached.map((answer) => ({
      ...answer,
      quotes: quotesToCheck(
        answer.content,
        answer.question,
        titles.map((work) => work.title),
      ),
    }));
    const quoting = pending.filter((answer) => answer.quotes.length > 0);
    const [sources, inMemory] = await Promise.all([
      findSources(
        workspace.packId,
        quoting.flatMap((answer) => answer.quotes),
      ),
      passagesInMemory(quoting.map((answer) => answer.id)),
    ]);
    for (const { id, key, quotes } of pending) {
      // The passages this answer was written from are the likeliest sources.
      const held = inMemory.get(id);
      const isHeld = (source: QuoteSource) =>
        source.passageId !== undefined && held?.has(source.passageId) === true;
      const ordered = [
        ...sources.filter(isHeld),
        ...sources.filter((source) => !isHeld(source)),
      ];
      remember(
        key,
        quotes.flatMap((quote) => matchQuote(quote, ordered) ?? []),
      );
    }
  }

  return Object.fromEntries(answers.map(({ id, key }) => [id, cache.get(key) ?? []]));
}

/** Passages each answer cited or had in its prompt. */
async function passagesInMemory(messageIds: string[]): Promise<Map<string, Set<string>>> {
  const byMessage = new Map<string, Set<string>>();
  if (messageIds.length === 0) return byMessage;
  const rows = await Promise.all(
    [schema.messageProvenance, schema.messageContextPassages].map((table) =>
      db
        .select({ messageId: table.messageId, passageId: table.passageId })
        .from(table)
        .where(inArray(table.messageId, messageIds)),
    ),
  );
  for (const { messageId, passageId } of rows.flat()) {
    const ids = byMessage.get(messageId) ?? new Set();
    byMessage.set(messageId, ids.add(passageId));
  }
  return byMessage;
}

/**
 * A pattern that finds texts able to contain the quotation: a few words in a
 * row, with anything but letters between them. It only narrows the scan;
 * matchQuote decides. Words with accents are skipped, because databases differ
 * in how they fold them.
 */
export function probePattern(quote: string): string | null {
  const WORDS = 5;
  let best: string[] = [];
  for (const fragment of quoteFragments(quote)) {
    const words = fragment.split(" ");
    for (let i = 0; i < words.length; i++) {
      const run = words.slice(i, i + WORDS);
      const plain = run.findIndex((word) => !/^[a-z0-9]+$/.test(word));
      const usable = plain === -1 ? run : run.slice(0, plain);
      if (usable.join("").length > best.join("").length) best = usable;
    }
  }
  return best.length > 0 ? best.join("[^a-z0-9]+") : null;
}

/** Every text in the pack that could contain one of the quotations. */
async function findSources(packId: string, quotes: string[]): Promise<QuoteSource[]> {
  const probes = [...new Set(quotes.flatMap((quote) => probePattern(quote) ?? []))];
  if (probes.length === 0) return [];
  const pattern = probes.join("|");
  const place = {
    passageId: schema.passages.id,
    ordinal: schema.passages.ordinal,
    workTitle: schema.works.title,
  };
  const [passages, summaries, cards] = await Promise.all([
    db
      .select({ ...place, text: schema.passages.text })
      .from(schema.passages)
      .innerJoin(schema.works, eq(schema.works.id, schema.passages.workId))
      .where(and(eq(schema.works.packId, packId), sql`lower(${schema.passages.text}) ~ ${pattern}`))
      .limit(CANDIDATE_LIMIT),
    db
      .select({ ...place, text: schema.summaries.text })
      .from(schema.summaries)
      .innerJoin(schema.passages, eq(schema.passages.id, schema.summaries.passageId))
      .innerJoin(schema.works, eq(schema.works.id, schema.passages.workId))
      .where(and(eq(schema.works.packId, packId), sql`lower(${schema.summaries.text}) ~ ${pattern}`))
      .limit(CANDIDATE_LIMIT),
    db
      .select({ title: schema.conceptCards.title, text: schema.conceptCards.body })
      .from(schema.conceptCards)
      .where(
        and(
          eq(schema.conceptCards.packId, packId),
          sql`lower(${schema.conceptCards.body}) ~ ${pattern}`,
        ),
      )
      .limit(CANDIDATE_LIMIT),
  ]);
  const located = (kind: QuoteSource["kind"]) => (row: (typeof passages)[number]) => ({
    kind,
    label: `${row.workTitle} §${row.ordinal}`,
    passageId: row.passageId,
    normalised: normaliseForMatch(row.text),
  });
  return [
    ...passages.map(located("passage")),
    ...summaries.map(located("note")),
    ...cards.map((card) => ({
      kind: "note" as const,
      label: card.title,
      normalised: normaliseForMatch(card.text),
    })),
  ];
}
