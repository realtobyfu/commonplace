import { z } from "zod";
import { MAX_QUESTION_CHARS } from "./limits";

/** Checks on what the API routes receive, before anything reaches the database. */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Postgres rejects a malformed uuid with an error, so check before querying. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** A 400 response when an id from the URL is malformed, otherwise null. */
export function rejectBadId(name: string, value: string): Response | null {
  return isUuid(value) ? null : badRequest(`Invalid ${name} id`);
}

function badRequest(error: string): Response {
  return Response.json({ error }, { status: 400 });
}

export const messageBody = z.object({
  content: z
    .string("content must be text")
    .trim()
    .min(1, "Empty message")
    .max(MAX_QUESTION_CHARS, `A question can have at most ${MAX_QUESTION_CHARS} characters`),
  approveLargeLoads: z.boolean("approveLargeLoads must be true or false").optional(),
  idempotencyKey: z.string("Invalid idempotency key").max(200, "Invalid idempotency key").optional(),
});

export const memoryBody = z.object({
  op: z.enum(["pin", "unpin", "evict", "hydrate"], "op must be pin, unpin, evict or hydrate"),
  itemType: z.enum(
    ["card", "passage", "work_summary"],
    "itemType must be card, passage or work_summary",
  ),
  itemId: z.string("itemId is required").refine(isUuid, "Invalid item id"),
});

const setting = z.number("Settings must be numbers").optional();
export const settingsBody = z.object({
  tokenBudget: setting,
  stalenessWeight: setting,
  relevanceWeight: setting,
  askAboveTokens: setting,
});

export const workspaceBody = z.object({
  packId: z.string("packId must be text").default("philosophy"),
});

/** Read and check a JSON body. A body that is missing or not an object fails. */
export async function readBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<{ data: T; error?: undefined } | { error: Response; data?: undefined }> {
  const raw: unknown = await request.json().catch(() => undefined);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { error: badRequest("Expected a JSON object") };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { data: parsed.data };
  return { error: badRequest(parsed.error.issues[0]?.message ?? "Invalid request") };
}
