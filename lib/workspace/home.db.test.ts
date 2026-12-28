import { afterEach, beforeEach, expect, it } from "vitest";
import { db, schema } from "@/lib/db";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";
import { loadReplayCandidates } from "./home";

describeWithDb("loadReplayCandidates", () => {
  let fixture: Fixture;
  beforeEach(async () => {
    fixture = await createFixture();
  });
  afterEach(() => fixture.cleanup());

  it("counts what happened between a question and its answer", async () => {
    const { workspaceId, card, passages } = fixture;
    const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds));
    const message = (role: "user" | "assistant", content: string, seconds: number) => ({
      workspaceId,
      role,
      content,
      createdAt: at(seconds),
    });
    // Stored out of order, with a question that never got an answer.
    const stored = await db
      .insert(schema.messages)
      .values([
        message("assistant", "Two.", 40),
        message("user", "Unanswered?", 20),
        message("user", "First?", 0),
        message("user", "Second?", 30),
        message("assistant", "One.", 10),
      ])
      .returning();
    const answer = stored.find((row) => row.content === "Two.")!;
    await db
      .insert(schema.messageProvenance)
      .values(passages.map((passage) => ({ messageId: answer.id, passageId: passage.id })));
    const op = (kind: "evict" | "hydrate", actor: "agent" | "user", seconds: number) => ({
      workspaceId,
      op: kind,
      actor,
      itemType: "card" as const,
      itemId: card.id,
      reason: "test",
      createdAt: at(seconds),
    });
    await db.insert(schema.memoryOps).values([
      op("evict", "agent", 15), // after the first answer: a reader's change
      op("evict", "agent", 30),
      op("hydrate", "agent", 31),
      op("evict", "user", 32),
      op("evict", "agent", 40),
      op("evict", "agent", 41), // after the last answer: a reader's change
    ]);

    const candidates = (await loadReplayCandidates())
      .filter((candidate) => candidate.workspaceId === workspaceId)
      .sort((a, b) => a.questionNumber - b.questionNumber);
    const common = { workspaceId, workspaceCreatedAt: expect.any(Number), questionCount: 3 };
    expect(candidates).toEqual([
      { ...common, questionNumber: 1, question: "First?", citations: 0, compressions: 0 },
      { ...common, questionNumber: 3, question: "Second?", citations: 2, compressions: 2 },
    ]);
  });
});
