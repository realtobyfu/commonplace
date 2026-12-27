import { NextResponse } from "next/server";
import { isUuid } from "@/lib/validation";
import { checkWorkspaceQuotes } from "@/lib/workspace/quoteChecks";

/**
 * GET /api/w/:id/quotes — for each answer, whether its quotations are the
 * author's words, a model-written summary's, or in neither. Read-only.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params;
  if (!isUuid(workspaceId)) {
    return NextResponse.json({ error: "Invalid workspace id" }, { status: 400 });
  }
  const quotes = await checkWorkspaceQuotes(workspaceId);
  if (!quotes) {
    return NextResponse.json({ error: "Unknown workspace" }, { status: 404 });
  }
  return NextResponse.json({ quotes });
}
