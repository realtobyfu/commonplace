import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { manualEvict, manualHydrate, pin, unpin } from "@/lib/memory";
import { memoryBody, readBody, rejectBadId } from "@/lib/validation";
import { retryOnConflict, WorkingMemoryConflictError } from "@/lib/workspace/conflict";
import { buildRequiredItem, loadWorkingSet, persistPlan } from "@/lib/workspace/memoryStore";
import { resolveSettings } from "@/lib/workspace/settings";

/**
 * POST /api/w/:id/memory (§12) — user memory ops. Pins are inviolable to the
 * agent; manual evict/hydrate go through the same pure module the agent
 * uses, so the audit log and panel feed stay uniform. If the agent commits a
 * plan in between, the op is applied again to the newer set.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params;
  const badId = rejectBadId("workspace", workspaceId);
  if (badId) return badId;
  const body = await readBody(request, memoryBody);
  if (body.error) return body.error;
  const { op, itemType, itemId } = body.data;
  const target = { itemType, itemId };

  const requiredItem = op === "hydrate" ? await buildRequiredItem(itemType, itemId) : null;
  if (op === "hydrate" && !requiredItem) {
    return NextResponse.json({ error: "Unknown item" }, { status: 404 });
  }

  const apply = async () => {
    // The revision is read before the set, so a later change is noticed.
    const workspace = await db.query.workspaces.findFirst({
      where: eq(schema.workspaces.id, workspaceId),
    });
    if (!workspace) {
      return NextResponse.json({ error: "Unknown workspace" }, { status: 404 });
    }
    const currentSet = await loadWorkingSet(workspaceId);
    const save = (result: Pick<Parameters<typeof persistPlan>[0], "nextSet" | "ops">) =>
      persistPlan({
        workspaceId,
        expectedMemoryRevision: workspace.memoryRevision,
        nextSet: result.nextSet,
        ops: result.ops,
        actor: "user",
      });

    if (requiredItem) {
      const settings = resolveSettings(workspace.settings);
      const turnRows = await db
        .select({ count: sql<number>`count(*)` })
        .from(schema.messages)
        .where(
          and(
            eq(schema.messages.workspaceId, workspaceId),
            eq(schema.messages.role, "user"),
          ),
        );
      const result = manualHydrate({
        currentSet,
        target: requiredItem,
        budgetTokens: settings.tokenBudget,
        currentTurn: Number(turnRows[0]?.count ?? 0),
        stalenessWeight: settings.stalenessWeight,
      });
      await save(result);
      return NextResponse.json({ ops: result.ops, overBudget: result.overBudget });
    }

    const result =
      op === "pin"
        ? pin(currentSet, target)
        : op === "unpin"
          ? unpin(currentSet, target)
          : manualEvict(currentSet, target);
    const ops = result.op ? [result.op] : [];
    await save({ nextSet: result.nextSet, ops });
    return NextResponse.json({ ops });
  };

  try {
    return await retryOnConflict(apply);
  } catch (err) {
    if (err instanceof WorkingMemoryConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
}
