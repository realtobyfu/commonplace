import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { readBody, rejectBadId, settingsBody } from "@/lib/validation";
import { resolveSettings } from "@/lib/workspace/settings";

/**
 * PATCH /api/w/:id/settings — update the H3/H5 tunables (token budget,
 * staleness weighting, ask-before-large-load threshold). Values are merged
 * over current settings and clamped by resolveSettings before persisting.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params;
  const badId = rejectBadId("workspace", workspaceId);
  if (badId) return badId;
  const body = await readBody(request, settingsBody);
  if (body.error) return body.error;
  const workspace = await db.query.workspaces.findFirst({
    where: eq(schema.workspaces.id, workspaceId),
  });
  if (!workspace) {
    return NextResponse.json({ error: "Unknown workspace" }, { status: 404 });
  }

  const current = resolveSettings(workspace.settings);
  const next = resolveSettings({ ...current, ...body.data });

  await db
    .update(schema.workspaces)
    .set({ settings: next })
    .where(eq(schema.workspaces.id, workspaceId));

  return NextResponse.json({ settings: next });
}
