import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { db, schema } from "@/lib/db";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";
import { answerStream, stubGroq } from "@/lib/testing/groq";
import { POST } from "@/app/api/w/[workspaceId]/memory/route";
import { runConversationTurn, type LoopEvent } from "./loop";
import { persistPlan } from "./memoryStore";

// Lets one test change memory between a plan and its commit.
const race = vi.hoisted((): { before: ((revision: number) => Promise<unknown>) | null } => ({
  before: null,
}));
vi.mock("./memoryStore", async (original) => {
  const actual = await original<typeof import("./memoryStore")>();
  return {
    ...actual,
    persistPlan: vi.fn(async (input: Parameters<typeof actual.persistPlan>[0]) => {
      const change = race.before;
      race.before = null;
      await change?.(input.expectedMemoryRevision);
      return actual.persistPlan(input);
    }),
  };
});

describeWithDb("a conversation turn", () => {
  let fixture: Fixture;
  let events: LoopEvent[];

  beforeEach(async () => {
    fixture = await createFixture();
    events = [];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.mocked(console.error).mockRestore();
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

  it("stores only citations of passages that were in the prompt", async () => {
    const held = fixture.passages[0]!.id;
    const notHeld = fixture.passages[1]!.id;
    const requests = stubGroq({
      router: pickCard,
      // The first marker arrives split across two frames.
      synthesis: () =>
        answerStream(`Measure [[p:${held.slice(0, 8)}`, `${held.slice(8)}]], [[p:12]] is first [[${notHeld}]].`),
    });
    await ask(`What does ${fixture.tag} say?`);

    const content = `Measure [[p:${held}]] is first.`;
    expect((await fixture.messages()).at(-1)!.content).toBe(content);
    const done = events.find((event) => event.type === "done");
    expect(done).toMatchObject({ content, provenance: [{ passageId: held }] });
    expect(requests.at(-1)!.messages.at(-1)!.content).toContain(`[p:${held}]`);
  });

  it("answers, and keeps the pin, when a card is pinned during routing", async () => {
    stubGroq({ router: pickCard, synthesis: () => answerStream("First.") });
    await ask(`What does ${fixture.tag} say?`);

    const requests = stubGroq({
      router: async () => {
        const body = JSON.stringify({ op: "pin", itemType: "card", itemId: fixture.card.id });
        await POST(new Request("http://test/", { method: "POST", body }), {
          params: Promise.resolve({ workspaceId: fixture.workspaceId }),
        });
        return pickCard();
      },
      synthesis: () => answerStream("Second."),
    });
    await ask(`What does ${fixture.tag} say again?`);

    const [item] = await db.query.workingMemoryItems.findMany({
      where: eq(schema.workingMemoryItems.workspaceId, fixture.workspaceId),
    });
    expect(item).toMatchObject({ itemId: fixture.card.id, pinned: true, lastTouchedTurn: 2 });
    expect((await fixture.messages()).map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
    ]);
    expect(requests).toHaveLength(2); // one router call, one answer
  });

  it("plans again when memory changes while the plan is being saved", async () => {
    stubGroq({ router: pickCard, synthesis: () => answerStream("Answered.") });
    race.before = (revision) =>
      db
        .update(schema.workspaces)
        .set({ memoryRevision: revision + 1 })
        .where(eq(schema.workspaces.id, fixture.workspaceId));
    vi.mocked(persistPlan).mockClear();
    await ask(`What does ${fixture.tag} say?`);
    expect(persistPlan).toHaveBeenCalledTimes(2);
    expect(events.filter((event) => event.type === "memory_op")).toHaveLength(1);
    expect(await fixture.messages()).toHaveLength(2);
  });

  it.each([
    ["empty", ""],
    ["unfinished", 'data: {"choices":[{"delta":{"content":"Half an"}}]}\n\n'],
  ])("stores no answer from an %s stream, but records its cost", async (_name, body) => {
    stubGroq({ router: pickCard, synthesis: () => body });
    await ask(`What does ${fixture.tag} say?`);
    expect((await fixture.messages()).map((m) => m.role)).toEqual(["user"]);
    expect(events.at(-1)).toEqual({
      type: "error",
      message: "The model stopped before finishing. Try the question again.",
    });
    const costs = await db.query.costs.findMany({
      where: eq(schema.costs.workspaceId, fixture.workspaceId),
    });
    expect(costs.map((cost) => cost.job).sort()).toEqual(["router", "synthesis"]);
  });

  it("marks an answer that reached the length limit", async () => {
    stubGroq({
      router: pickCard,
      synthesis: () => 'data: {"choices":[{"delta":{"content":"Half an"},"finish_reason":"length"}]}\n\n',
    });
    await ask(`What does ${fixture.tag} say?`);
    expect((await fixture.messages()).at(-1)!.content).toBe(
      "Half an\n\n*This answer was cut short.*",
    );
  });

  it("does not blame the cards when the router is down", async () => {
    stubGroq({
      router: () => {
        throw new Error("router down");
      },
      synthesis: () => answerStream("Found."),
    });
    await ask(`What does ${fixture.tag} say?`);
    const reasons = events.flatMap((event) => (event.type === "memory_op" ? [event.reason] : []));
    expect(reasons.length).toBeGreaterThan(0);
    for (const reason of reasons) expect(reason).toContain("retrieved; the router was unavailable");
  });
});
