import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST as postMemory } from "@/app/api/w/[workspaceId]/memory/route";
import { POST as postMessage } from "@/app/api/w/[workspaceId]/messages/route";
import { GET as getEvents } from "@/app/api/w/[workspaceId]/turns/[turnId]/events/route";
import { db, schema } from "@/lib/db";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";
import { runConversationTurn } from "./loop";
import { parseFrames } from "./turnStream";

vi.mock("./loop", () => ({ runConversationTurn: vi.fn() }));

// Next runs these after the response; here the test waits for them instead.
const background = vi.hoisted((): { tasks: Promise<unknown>[] } => ({ tasks: [] }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: Promise<unknown>) => void background.tasks.push(task),
}));

const UNKNOWN = "00000000-0000-4000-8000-000000000000";

describeWithDb("workspace routes", () => {
  let fixture: Fixture;
  beforeEach(async () => {
    fixture = await createFixture();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await fixture.cleanup();
  });

  const call = (post: typeof postMessage, workspaceId: string, body: unknown) =>
    post(new Request("http://test/", { method: "POST", body: JSON.stringify(body) }), {
      params: Promise.resolve({ workspaceId }),
    });
  const turns = () =>
    db.query.conversationTurns.findMany({
      where: eq(schema.conversationTurns.workspaceId, fixture.workspaceId),
    });

  it("finishes a turn whose reader has left, and keeps its frames", async () => {
    let readerLeft!: () => void;
    const left = new Promise<void>((resolve) => (readerLeft = resolve));
    const [answer] = await db
      .insert(schema.messages)
      .values({ workspaceId: fixture.workspaceId, role: "assistant", content: "One two." })
      .returning();
    vi.mocked(runConversationTurn).mockImplementation(async ({ emit }) => {
      await emit({ type: "answer_delta", text: "One" });
      await left;
      await emit({ type: "answer_delta", text: " two." });
      await emit({ type: "done", messageId: answer!.id, content: "One two.", provenance: [] });
    });

    const response = await call(postMessage, fixture.workspaceId, { content: "Count." });
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    readerLeft();
    await Promise.all(background.tasks);

    const [turn] = await turns();
    expect(turn).toMatchObject({ status: "completed", error: null, assistantMessageId: answer!.id });
    const stored = await getEvents(new Request("http://test/?after=1"), {
      params: Promise.resolve({ workspaceId: fixture.workspaceId, turnId: turn!.id }),
    });
    expect(parseFrames(await stored.text()).frames.map((frame) => frame.type)).toEqual([
      "answer_delta",
      "done",
    ]);
  });

  it("stores and sends a fixed sentence when a turn fails", async () => {
    vi.mocked(runConversationTurn).mockRejectedValue(new Error("GROQ_API_KEY is not set"));
    const response = await call(postMessage, fixture.workspaceId, { content: "Why?" });
    const sent = await response.text();
    expect(sent).toContain("Something went wrong while answering. Try the question again.");
    const [turn] = await turns();
    expect(turn?.status).toBe("failed");
    expect(sent + turn?.error).not.toContain("GROQ");
  });

  it.each([
    ["null", null],
    ["an empty question", { content: " " }],
    ["a question that is too long", { content: "a".repeat(2_001) }],
  ])("refuses %s and creates nothing", async (_name, body) => {
    expect((await call(postMessage, fixture.workspaceId, body)).status).toBe(400);
    expect(await turns()).toEqual([]);
  });

  it("tells a bad id from an unknown workspace", async () => {
    const pin = { op: "pin", itemType: "card", itemId: fixture.card.id };
    expect((await call(postMessage, "nope", { content: "Why?" })).status).toBe(400);
    expect((await call(postMessage, UNKNOWN, { content: "Why?" })).status).toBe(404);
    expect((await call(postMemory, "nope", pin)).status).toBe(400);
    expect((await call(postMemory, UNKNOWN, pin)).status).toBe(404);
    expect((await call(postMemory, fixture.workspaceId, null)).status).toBe(400);
  });
});
