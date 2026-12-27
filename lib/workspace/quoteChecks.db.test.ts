import { afterEach, beforeEach, expect, it } from "vitest";
import { GET } from "@/app/api/w/[workspaceId]/quotes/route";
import { db, schema } from "@/lib/db";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";

describeWithDb("GET /api/w/:id/quotes", () => {
  let fixture: Fixture;
  beforeEach(async () => {
    fixture = await createFixture();
  });
  afterEach(() => fixture.cleanup());

  const get = (workspaceId: string) =>
    GET(new Request("http://test/"), { params: Promise.resolve({ workspaceId }) });

  it("labels the author's words, a summary's words and invented words", async () => {
    const { tag, workspaceId } = fixture;
    const quotes = [
      `The ${tag} author holds that measure 1 is the first`,
      `A stand-in summary about ${tag} measure 1`,
      `The ${tag} author holds that measure is worthless`,
    ];
    const [message] = await db
      .insert(schema.messages)
      .values({
        workspaceId,
        role: "assistant",
        content: quotes.map((quote) => `He writes “${quote}”.`).join(" "),
      })
      .returning();

    const response = await get(workspaceId);
    const body = (await response.json()) as { quotes: Record<string, unknown> };
    expect(body.quotes[message!.id]).toEqual([
      {
        quote: quotes[0],
        status: "verbatim",
        label: `${tag} two §0`,
        passageId: fixture.passages[1]!.id,
      },
      {
        quote: quotes[1],
        status: "summary",
        label: `${tag} two §0`,
        passageId: fixture.passages[1]!.id,
      },
      { quote: quotes[2], status: "not_found" },
    ]);
  });

  it("rejects a malformed id and an unknown workspace", async () => {
    expect((await get("nope")).status).toBe(400);
    expect((await get("00000000-0000-4000-8000-000000000000")).status).toBe(404);
  });
});
