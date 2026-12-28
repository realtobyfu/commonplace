import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { db, schema } from "@/lib/db";
import { currentTokenCost, plan } from "@/lib/memory";
import { createFixture, describeWithDb, type Fixture } from "@/lib/testing/db";
import { buildRequiredItem, loadWorkingSet } from "./memoryStore";

describeWithDb("what a stored working set compresses first", () => {
  let fixture: Fixture;

  // The card's id sorts first, so a tie settled by id would compress the card.
  beforeEach(async () => {
    fixture = await createFixture({}, `00000000${randomUUID().slice(8)}`);
  });
  afterEach(() => fixture.cleanup());

  /** The types compressed when the budget is one token short at turn 5. */
  async function compressedFirst(cardTurn: number, workTurn: number, stalenessWeight?: number) {
    const { workspaceId, card, works } = fixture;
    const row = { workspaceId, state: "hydrated" as const, tokenCost: 1 };
    await db.insert(schema.workingMemoryItems).values([
      { ...row, itemType: "card", itemId: card.id, lastTouchedTurn: cardTurn },
      { ...row, itemType: "work_summary", itemId: works[0]!.id, lastTouchedTurn: workTurn },
    ]);
    const currentSet = await loadWorkingSet(workspaceId);
    const held = currentSet.reduce((sum, item) => sum + currentTokenCost(item), 0);
    const { ops } = plan({
      currentSet,
      required: [],
      budgetTokens: held - 1,
      currentTurn: 5,
      stalenessWeight,
    });
    return ops.map((op) => `${op.op} ${op.itemType}`);
  }

  it("gives a card more importance than a work or a passage", async () => {
    const { workspaceId, card, works, passages } = fixture;
    const items = [
      { itemType: "card" as const, itemId: card.id, weight: 2 },
      { itemType: "work_summary" as const, itemId: works[0]!.id, weight: 1 },
      { itemType: "passage" as const, itemId: passages[0]!.id, weight: 1 },
    ];
    await db.insert(schema.workingMemoryItems).values(
      items.map(({ itemType, itemId }) => ({
        workspaceId,
        itemType,
        itemId,
        state: "hydrated" as const,
        tokenCost: 1,
      })),
    );
    const loaded = await loadWorkingSet(workspaceId);
    for (const { itemType, itemId, weight } of items) {
      expect(loaded.find((item) => item.itemId === itemId)?.weight).toBe(weight);
      expect((await buildRequiredItem(itemType, itemId))?.weight).toBe(weight);
    }
  });

  it("compresses the work when a card is just as stale", async () => {
    expect(await compressedFirst(2, 2)).toEqual(["evict work_summary"]);
  });

  it("keeps a staler card over a fresher work when age has no weight", async () => {
    expect(await compressedFirst(1, 4, 0)).toEqual(["evict work_summary"]);
  });
});
