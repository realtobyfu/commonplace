import { sum } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { SpendCapError } from "./errors";
import type { JobKind } from "./routing";

const DEFAULT_MAX_SPEND_USD = 25;

/**
 * MAX_SPEND_USD as a number. 0 means no paid calls. A value that is not a
 * plain amount ("$5") falls back to the default: read as NaN it would switch
 * the cap off, because no total is ever >= NaN.
 */
export function parseSpendCap(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DEFAULT_MAX_SPEND_USD;
  const cap = Number(value);
  if (Number.isFinite(cap) && cap >= 0) return cap;
  console.warn(
    `[cost] MAX_SPEND_USD is not an amount: ${JSON.stringify(value)}. Using ${DEFAULT_MAX_SPEND_USD}.`,
  );
  return DEFAULT_MAX_SPEND_USD;
}

export async function totalSpendUsd(): Promise<number> {
  const rows = await db
    .select({ total: sum(schema.costs.costUsd) })
    .from(schema.costs);
  return Number(rows[0]?.total ?? 0);
}

/** Throws before any paid call once the hard stop is hit. */
export async function assertUnderSpendCap(): Promise<void> {
  const cap = parseSpendCap(process.env.MAX_SPEND_USD);
  const total = await totalSpendUsd();
  if (total >= cap) throw new SpendCapError(total, cap);
}

export async function recordCost(entry: {
  workspaceId?: string | null;
  job: JobKind;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  costUsd: number;
}): Promise<void> {
  await db.insert(schema.costs).values({
    workspaceId: entry.workspaceId ?? null,
    job: entry.job,
    provider: entry.provider,
    model: entry.model,
    inputTokens: entry.inputTokens,
    outputTokens: entry.outputTokens,
    cacheReadTokens: entry.cacheReadTokens ?? 0,
    costUsd: entry.costUsd,
  });
}
