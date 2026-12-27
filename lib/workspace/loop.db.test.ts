import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";
import { answerStream, stubGroq } from "@/lib/testing/groq";
import { runConversationTurn, type LoopEvent } from "./loop";

describeWithDb("a conversation turn", () => {
  let fixture: Fixture;
  let events: LoopEvent[];

  beforeEach(async () => {
    fixture = await createFixture();
    events = [];
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await fixture.cleanup();
  });

  const ask = (message: string) =>
    runConversationTurn({
      workspaceId: fixture.workspaceId,
      message,
      emit: (event) => void events.push(event),
    });
  const pickCard = () =>
    JSON.stringify({ items: [{ type: "card", id: fixture.card.id }] });

  it("carries the earlier question into the router, the search and the prompt", async () => {
    const requests = stubGroq({ router: pickCard, synthesis: () => answerStream("Measure.") });
    await ask(`What does ${fixture.tag} say about measure?`);
    await ask("Which of these three matters most?");

    const [firstRouter, firstAnswer, router, answer] = requests.map(
      (request) => request.messages.at(-1)!.content,
    );
    expect(firstRouter).not.toContain("Previous question");
    expect(firstAnswer).not.toContain("EARLIER IN THIS CONVERSATION");
    // The fixture's works match only through the earlier question's words.
    expect(router).toContain(fixture.works[0]!.id);
    expect(router).toContain(`Previous question: What does ${fixture.tag} say about measure?`);
    expect(answer).toContain(`Reader: What does ${fixture.tag} say about measure?\nAnswer: Measure.`);
    expect((await fixture.messages()).map((m) => m.content)).toContain(
      "Which of these three matters most?",
    );
  });

  it("says which held items did not fit the prompt", async () => {
    await db
      .update(schema.passages)
      .set({ text: "measure ".repeat(3_000) })
      .where(eq(schema.passages.id, fixture.passages[0]!.id));
    await db
      .update(schema.workspaces)
      .set({ settings: { tokenBudget: 4_000 } })
      .where(eq(schema.workspaces.id, fixture.workspaceId));
    stubGroq({ router: pickCard, synthesis: () => answerStream("Nothing to read.") });
    await ask(`What does ${fixture.tag} say?`);

    const note = `Held but not read this time: *${fixture.card.title}*. It did not fit the budget.`;
    const rows = await db.query.events.findMany({
      where: eq(schema.events.workspaceId, fixture.workspaceId),
    });
    expect(rows.find((row) => row.kind === "left_out")?.domainMessage).toBe(note);
    expect(events).toContainEqual({ type: "status", message: note });
  });
});
