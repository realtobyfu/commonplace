import { after } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { messageBody, readBody, rejectBadId } from "@/lib/validation";
import { runConversationTurn, type LoopEvent } from "@/lib/workspace/loop";
import { readerError } from "@/lib/workspace/readerError";
import {
  appendTurnEvent,
  claimTurn,
  createOrGetTurn,
  linkTurnMessage,
  TurnIdempotencyConflictError,
  turnEventsAfter,
  updateTurnStatus,
} from "@/lib/workspace/turnStore";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/w/:id/messages — an idempotent, replayable SSE turn. Frames are
 * persisted before they cross the wire; their `id:` is the resume cursor.
 * The turn does not depend on the connection: if the reader leaves, it runs
 * to the end and its frames wait at /turns/:turnId/events.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await params;
  const badId = rejectBadId("workspace", workspaceId);
  if (badId) return badId;
  const body = await readBody(request, messageBody);
  if (body.error) return body.error;
  const { content, approveLargeLoads = false } = body.data;

  // Existing API consumers still work, but clients that want retry safety
  // should provide this value (WorkspaceShell does).
  const idempotencyKey =
    request.headers.get("idempotency-key") ?? body.data.idempotencyKey ?? crypto.randomUUID();
  if (idempotencyKey.length > 200) {
    return Response.json({ error: "Invalid idempotency key" }, { status: 400 });
  }

  const workspace = await db.query.workspaces.findFirst({
    where: eq(schema.workspaces.id, workspaceId),
    columns: { id: true },
  });
  if (!workspace) return Response.json({ error: "Unknown workspace" }, { status: 404 });

  let turn;
  try {
    ({ turn } = await createOrGetTurn({
      workspaceId,
      idempotencyKey,
      requestContent: content,
      approveLargeLoads,
    }));
  } catch (err) {
    if (err instanceof TurnIdempotencyConflictError) {
      return Response.json({ error: err.message }, { status: 409 });
    }
    throw err;
  }
  const turnId = turn.id;
  const claimed = await claimTurn(turnId);

  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    cancel() {
      closed = true;
    },
  });

  const encoder = new TextEncoder();
  /** Send to the reader, if there still is one. Never throws. */
  const write = (event: LoopEvent, sequence: number, attempt: number) => {
    if (closed) return;
    const data = JSON.stringify({ ...event, sequence, attempt, turnId });
    try {
      controller.enqueue(
        encoder.encode(`id: ${sequence}\nevent: ${event.type}\ndata: ${data}\n\n`),
      );
    } catch {
      closed = true;
    }
  };

  const lastEventId = request.headers.get("last-event-id");
  // Approval continues an interrupted turn. Its old interrupt frame is
  // history, not a new request to interrupt the just-approved client.
  const cursor =
    approveLargeLoads && !lastEventId ? turn.nextEventSeq - 1 : Number(lastEventId ?? 0) || 0;

  const run = async () => {
    // A retry first sees everything it missed. If another request already
    // owns execution, this is a bounded replay rather than duplicate work.
    for (const event of await turnEventsAfter(turnId, cursor)) {
      write(event.payload as LoopEvent, event.sequence, claimed?.attempt ?? turn.attempt);
    }
    if (!claimed) return;

    let streamingMarked = false;
    const emit = async (event: LoopEvent) => {
      if (event.type === "interrupt") {
        await updateTurnStatus(turnId, "awaiting_approval");
      } else if (event.type === "answer_delta" && !streamingMarked) {
        streamingMarked = true;
        await updateTurnStatus(turnId, "streaming");
      } else if (event.type === "done") {
        await updateTurnStatus(turnId, "completed", { assistantMessageId: event.messageId });
      } else if (event.type === "error") {
        await updateTurnStatus(turnId, "failed", { error: event.message });
      }
      const persisted = await appendTurnEvent(turnId, event);
      write(event, persisted.sequence, persisted.attempt);
    };

    try {
      await runConversationTurn({
        workspaceId,
        message: content,
        approveLargeLoads,
        emit,
        onUserMessage: (messageId) => linkTurnMessage(turnId, "userMessageId", messageId),
        onAssistantMessage: (messageId) =>
          linkTurnMessage(turnId, "assistantMessageId", messageId),
      });
    } catch (err) {
      console.error("[messages] turn failed:", err);
      await emit({ type: "error", message: readerError(err) });
    }
  };

  const finished = run()
    .catch((err: unknown) => {
      // Not even the failure could be stored. Nothing is left to tell anyone.
      console.error("[messages] turn could not be recorded:", err);
    })
    .finally(() => {
      if (closed) return;
      closed = true;
      controller.close();
    });
  // A serverless host may stop the function once the response has ended.
  after(finished);

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-conversation-turn-id": turnId,
    },
  });
}
