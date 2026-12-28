import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { describe } from "vitest";
import { db, schema } from "@/lib/db";

/**
 * Fixtures for tests that need Postgres. They write rows, so they run only
 * against a database on this machine, and only when DATABASE_URL is set.
 */
function hasLocalDatabase(): boolean {
  try {
    const { hostname } = new URL(process.env.DATABASE_URL ?? "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false;
  }
}

export const describeWithDb = describe.skipIf(!hasLocalDatabase());

/** A workspace with two short works and one card, under names no corpus uses.
 *  A test that depends on the order of ids can choose the card's. */
export async function createFixture(settings: Record<string, unknown> = {}, cardId?: string) {
  const tag = `fixture${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const works = await db
    .insert(schema.works)
    .values(
      ["one", "two"].map((name) => ({
        packId: "philosophy",
        author: tag,
        title: `${tag} ${name}`,
        licenseNote: "test",
        sourceFile: "test",
        status: "ingested" as const,
      })),
    )
    .returning();
  const passages = await db
    .insert(schema.passages)
    .values(
      works.map((work, i) => ({
        workId: work.id,
        ordinal: 0,
        text: `The ${tag} author holds that measure ${i} is the first of the virtues.`,
        charStart: 0,
        charEnd: 1,
        tokenCount: 1,
      })),
    )
    .returning();
  await db.insert(schema.summaries).values(
    passages.map((passage, i) => ({
      passageId: passage.id,
      text: `A stand-in summary about ${tag} measure ${i}.`,
      model: "test",
    })),
  );
  const [card] = await db
    .insert(schema.conceptCards)
    .values({
      id: cardId,
      packId: "philosophy",
      title: `Card ${tag}`,
      body: "A note.",
      authorScope: [tag],
    })
    .returning();
  await db
    .insert(schema.cardPassages)
    .values({ cardId: card!.id, passageId: passages[0]!.id });
  const [workspace] = await db
    .insert(schema.workspaces)
    .values({ packId: "philosophy", promiseLine: "test", settings })
    .returning();
  const workspaceId = workspace!.id;

  return {
    tag,
    workspaceId,
    works,
    passages,
    card: card!,
    messages: () =>
      db.query.messages.findMany({
        where: eq(schema.messages.workspaceId, workspaceId),
        orderBy: schema.messages.createdAt,
      }),
    async cleanup() {
      const messageIds = db
        .select({ id: schema.messages.id })
        .from(schema.messages)
        .where(eq(schema.messages.workspaceId, workspaceId));
      const turnIds = db
        .select({ id: schema.conversationTurns.id })
        .from(schema.conversationTurns)
        .where(eq(schema.conversationTurns.workspaceId, workspaceId));
      const passageIds = passages.map((passage) => passage.id);
      await db
        .delete(schema.conversationTurnEvents)
        .where(inArray(schema.conversationTurnEvents.turnId, turnIds));
      await db
        .delete(schema.conversationTurns)
        .where(eq(schema.conversationTurns.workspaceId, workspaceId));
      for (const table of [schema.messageProvenance, schema.messageContextPassages]) {
        await db.delete(table).where(inArray(table.messageId, messageIds));
      }
      for (const table of [
        schema.messages,
        schema.workingMemoryItems,
        schema.memoryOps,
        schema.events,
        schema.costs,
      ]) {
        await db.delete(table).where(eq(table.workspaceId, workspaceId));
      }
      await db.delete(schema.workspaces).where(eq(schema.workspaces.id, workspaceId));
      await db.delete(schema.cardPassages).where(eq(schema.cardPassages.cardId, card!.id));
      await db.delete(schema.conceptCards).where(eq(schema.conceptCards.id, card!.id));
      await db.delete(schema.summaries).where(inArray(schema.summaries.passageId, passageIds));
      await db.delete(schema.passages).where(inArray(schema.passages.id, passageIds));
      await db.delete(schema.works).where(
        inArray(
          schema.works.id,
          works.map((work) => work.id),
        ),
      );
    },
  };
}

export type Fixture = Awaited<ReturnType<typeof createFixture>>;
