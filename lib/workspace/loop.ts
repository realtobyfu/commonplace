import { and, cosineDistance, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { trace } from "@opentelemetry/api";
import { getPack } from "@/domain-packs";
import { db, schema } from "@/lib/db";
import { chat, chatStream, embed } from "@/lib/llm";
import { orderForContext, plan, type RequiredItem } from "@/lib/memory";
import {
  buildRequiredItem,
  contextPassageIdsForItems,
  loadWorkingSet,
  persistPlan,
  relevanceForItems,
  renderWorkingSetItem,
} from "./memoryStore";
import {
  completedExchanges,
  HISTORY_EXCHANGES,
  renderHistory,
  resolveSearchText,
} from "./history";
import { retryOnConflict } from "./conflict";
import { keywordPassages, lexicalShortlist } from "./lexicalSearch";
import {
  citationsInContext,
  normalizeProvenanceMarkers,
  parseRouterPicks,
  stripProvenanceMarkers,
} from "./provenance";
import { readerError } from "./readerError";
import { interruptsEnabled, resolveSettings } from "./settings";
import {
  leftOutMessage,
  leftOutTitles,
  planSynthesisPrompt,
  type ContextBlock,
} from "./promptBudget";

/**
 * The per-message conversation loop (§11):
 * route → plan memory → synthesize (streaming) → provenance → touch.
 * Emits typed events so the API route can interleave memory_op and
 * answer_delta frames on one SSE wire (§12).
 *
 * H5 interrupt policy: act-and-narrate by default. When the workspace's
 * `askAboveTokens` setting is finite, a turn whose new hydration exceeds it
 * pauses and asks first (the "pause and ask" alternative). See
 * lib/workspace/settings.ts.
 */

export interface ProvenanceChip {
  passageId: string;
  author: string;
  workTitle: string;
  ordinal: number;
}

export type LoopEvent =
  | { type: "status"; message: string }
  | { type: "memory_op"; op: string; itemType: string; itemId: string; reason: string }
  | { type: "answer_delta"; text: string }
  | { type: "done"; messageId: string; content: string; provenance: ProvenanceChip[] }
  // H5 pause-and-ask: the turn wants to load a large amount and is waiting
  // for the user to approve before anything is persisted or hydrated.
  | { type: "interrupt"; label: string; itemCount: number; incomingTokens: number }
  | { type: "error"; message: string };

const ROUTER_PICK_CAP = 4;
const RETRIEVAL_TOP_K = 6;
// Two-stage routing (retrieve-then-rerank): a cheap embedding pass shortlists
// candidates, then the LLM picks from the shortlist. These bound the router
// prompt regardless of how large the corpus grows — the flat "every card and
// work" index it replaced grew linearly with the shelf.
const CARD_SHORTLIST = 12;
const WORK_SHORTLIST = 6;
// Without embeddings the shortlist is a keyword guess, so the router gets more
// card titles to choose from. They are one short line each.
const LEXICAL_CARD_SHORTLIST = 20;

/** Timeline rows (§14): meaningful loop steps mirror into `events`. */
async function emitTimelineEvent(
  workspaceId: string,
  kind: string,
  domainMessage: string,
): Promise<void> {
  await db.insert(schema.events).values({
    workspaceId,
    kind,
    domainMessage,
    otelTraceId: trace.getActiveSpan()?.spanContext().traceId ?? null,
  });
}

/**
 * Stage 1 of routing: shortlist candidates by embedding similarity. Cards are
 * ranked by cosine to the query; works by their single nearest passage (works
 * carry no embedding of their own). Returns null when embeddings aren't
 * available — the query couldn't be embedded, or nothing in the pack is
 * embedded yet — so the caller uses a bounded lexical candidate search.
 */
async function shortlistCandidates(input: {
  packId: string;
  queryVec: number[] | null;
}): Promise<{
  cards: Array<{ id: string; title: string; authorScope: string[] }>;
  works: Array<{ id: string; title: string; author: string }>;
} | null> {
  const { queryVec } = input;
  if (!queryVec) return null;

  const cards = await db
    .select({
      id: schema.conceptCards.id,
      title: schema.conceptCards.title,
      authorScope: schema.conceptCards.authorScope,
    })
    .from(schema.conceptCards)
    .where(
      and(
        eq(schema.conceptCards.packId, input.packId),
        isNotNull(schema.conceptCards.embedding),
      ),
    )
    .orderBy(cosineDistance(schema.conceptCards.embedding, queryVec))
    .limit(CARD_SHORTLIST);

  // Rank works by their closest passage — min cosine distance across the
  // work's embedded passages — so a work surfaces when any part of it is
  // on-topic, not only when its average is.
  const nearest = sql<number>`min(${cosineDistance(schema.passages.embedding, queryVec)})`;
  const works = await db
    .select({
      id: schema.works.id,
      title: schema.works.title,
      author: schema.works.author,
    })
    .from(schema.works)
    .innerJoin(schema.passages, eq(schema.passages.workId, schema.works.id))
    .where(
      and(
        eq(schema.works.packId, input.packId),
        eq(schema.works.status, "ingested"),
        isNotNull(schema.passages.embedding),
      ),
    )
    .groupBy(schema.works.id, schema.works.title, schema.works.author)
    .orderBy(nearest)
    .limit(WORK_SHORTLIST);

  if (cards.length === 0 && works.length === 0) return null;
  return { cards, works };
}

/** §11 step 1 — the router decides what the answer needs. */
async function routeMessage(input: {
  packId: string;
  workspaceId: string;
  message: string;
  /** The question before this one, so "which of these" can be resolved. */
  previousQuestion: string | null;
  searchText: string;
  queryVec: number[] | null;
}): Promise<Array<{ type: "card" | "work"; id: string }>> {
  // Stage 1: embedding shortlist (scalable). Stage 2: the LLM picks from it.
  // Falls back to a bounded lexical candidate search when embeddings are
  // unavailable. Never hand the router an unbounded corpus-sized index.
  const shortlist = await shortlistCandidates({
    packId: input.packId,
    queryVec: input.queryVec,
  });
  const { cards, works } =
    shortlist ??
    (await lexicalShortlist({
      packId: input.packId,
      text: input.searchText,
      cardLimit: LEXICAL_CARD_SHORTLIST,
      workLimit: WORK_SHORTLIST,
    }));

  const index = [
    "CONCEPT CARDS:",
    ...cards.map((c) => `- card ${c.id} :: ${c.title} [${c.authorScope.join(", ")}]`),
    "WORKS:",
    ...works.map((w) => `- work ${w.id} :: ${w.title} (${w.author})`),
  ].join("\n");

  const result = await chat("router", {
    system:
      "You route a reader's question to source material. From the index, pick the entries the answer needs — " +
      `at most ${ROUTER_PICK_CAP}, fewer is better. Prefer cards over whole works. ` +
      'Reply with strict JSON only: {"items":[{"type":"card"|"work","id":"<id from the index>"}]}. ' +
      'If nothing in the index covers the question, reply {"items":[]}.',
    prompt: [
      `${index}\n`,
      ...(input.previousQuestion ? [`Previous question: ${input.previousQuestion}`] : []),
      `Question: ${input.message}`,
    ].join("\n"),
    json: true,
    // gpt-oss-20b is a reasoning model — it spends tokens on hidden
    // reasoning before emitting the JSON answer. At 300 this reliably
    // produced empty output, which Groq's strict json mode then rejects
    // as a 400 (verified live: the router silently "failed" on every
    // single call and every answer fell back to keyword retrieval).
    maxTokens: 1500,
    temperature: 0,
    workspaceId: input.workspaceId,
  });

  const validIds = new Set([...cards.map((c) => c.id), ...works.map((w) => w.id)]);
  return parseRouterPicks(result.text)
    .filter((p) => validIds.has(p.id))
    .slice(0, ROUTER_PICK_CAP);
}

/**
 * §11.4 retrieval fallback — no card coverage. pgvector over summaries when
 * embeddings + the local embed model exist; otherwise a ranked keyword search
 * so answers stay grounded even before embeddings are backfilled.
 */
async function retrievalFallback(input: {
  packId: string;
  searchText: string;
  queryVec: number[] | null;
}): Promise<string[]> {
  // Scope everything to the workspace's pack — the eval harness
  // (eval/retrieval.ts) caught the unscoped version pulling the *other*
  // pack's passages into a philosophy answer's top-K.
  if (input.queryVec) {
    const rows = await db
      .select({ passageId: schema.summaries.passageId })
      .from(schema.summaries)
      .innerJoin(
        schema.passages,
        eq(schema.passages.id, schema.summaries.passageId),
      )
      .innerJoin(schema.works, eq(schema.works.id, schema.passages.workId))
      .where(
        and(
          eq(schema.works.packId, input.packId),
          isNotNull(schema.passages.embedding),
        ),
      )
      .orderBy(cosineDistance(schema.passages.embedding, input.queryVec))
      .limit(RETRIEVAL_TOP_K);
    // No rows means that nothing in the pack is embedded yet.
    if (rows.length > 0) return rows.map((r) => r.passageId);
  }

  return await keywordPassages({
    packId: input.packId,
    text: input.searchText,
    limit: RETRIEVAL_TOP_K,
  });
}

export async function runConversationTurn(input: {
  workspaceId: string;
  message: string;
  emit: (event: LoopEvent) => void | Promise<void>;
  /** Durable turn bookkeeping is owned by the API adapter, not the planner. */
  onUserMessage?: (messageId: string) => void | Promise<void>;
  onAssistantMessage?: (messageId: string) => void | Promise<void>;
  /** H5: set on the follow-up request after the user approves a large load. */
  approveLargeLoads?: boolean;
}): Promise<void> {
  const {
    workspaceId,
    message,
    emit,
    approveLargeLoads = false,
    onUserMessage,
    onAssistantMessage,
  } = input;
  const workspace = await db.query.workspaces.findFirst({
    where: eq(schema.workspaces.id, workspaceId),
  });
  if (!workspace) {
    await emit({ type: "error", message: "Unknown workspace." });
    return;
  }
  const pack = getPack(workspace.packId);
  const settings = resolveSettings(workspace.settings);

  // The turn clock is the count of user messages *including* this one. The
  // message isn't persisted until we clear the H5 interrupt gate (below), so
  // an interrupted-and-abandoned turn leaves no orphaned row.
  const priorTurns = await db
    .select({ count: sql<number>`count(*)` })
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.workspaceId, workspaceId),
        eq(schema.messages.role, "user"),
      ),
    );
  const currentTurn = Number(priorTurns[0]?.count ?? 0) + 1;

  // Earlier turns settle what a follow-up refers to. Two rows per exchange
  // would be enough if every question had an answer; read a few more.
  const recentMessages = await db
    .select({ role: schema.messages.role, content: schema.messages.content })
    .from(schema.messages)
    .where(eq(schema.messages.workspaceId, workspaceId))
    .orderBy(desc(schema.messages.createdAt))
    .limit(HISTORY_EXCHANGES * 6);
  const exchanges = completedExchanges(recentMessages.reverse());
  const previousQuestion = exchanges.at(-1)?.question ?? null;
  const searchText = resolveSearchText(message, previousQuestion);

  // Embed the question once per turn and reuse the vector for both routing
  // (the candidate shortlist), retrieval and eviction (per-item relevance).
  // Null when Ollama is unavailable — each consumer then works without
  // embeddings rather than failing the turn.
  const queryVec = (await embed([searchText]))?.[0] ?? null;

  // 1. route
  await emit({ type: "status", message: "Consulting the shelf…" });
  let picks: Array<{ type: "card" | "work"; id: string }> = [];
  let routerFailed = false;
  try {
    picks = await routeMessage({
      packId: workspace.packId,
      workspaceId,
      message,
      previousQuestion,
      searchText,
      queryVec,
    });
  } catch (err) {
    // Falls back to retrieval, same as a legitimate "nothing matched" —
    // but log server-side so a real router outage is diagnosable instead
    // of looking identical to a router that correctly found no coverage.
    console.error("[loop] router call failed, falling back to retrieval:", err);
    routerFailed = true;
  }

  const required: RequiredItem[] = [];
  for (const pick of picks) {
    const item = await buildRequiredItem(
      pick.type === "card" ? "card" : "work_summary",
      pick.id,
      pick.type === "card" ? 2 : 1,
    );
    if (item) required.push(item);
  }

  let retrieved = false;
  if (required.length === 0) {
    const retrievalStartedAt = performance.now();
    const passageIds = await retrievalFallback({
      packId: workspace.packId,
      searchText,
      queryVec,
    });
    trace.getActiveSpan()?.setAttribute(
      "retrieval.latency_ms",
      performance.now() - retrievalStartedAt,
    );
    trace.getActiveSpan()?.setAttribute("retrieval.selected_passages", passageIds.length);
    for (const id of passageIds) {
      const item = await buildRequiredItem("passage", id, 1);
      if (item) required.push(item);
    }
    retrieved = required.length > 0;
  }
  // An outage says nothing about what the cards cover, so do not claim it does.
  const retrievalReason = routerFailed
    ? "the router was unavailable"
    : "no concept card covered this";

  // Routing took seconds, and the reader can pin or evict meanwhile, so memory
  // is read only now. The revision comes first: a change made between the two
  // reads is then caught when the plan is saved.
  const readMemory = async () => {
    const row = await db.query.workspaces.findFirst({
      where: eq(schema.workspaces.id, workspaceId),
      columns: { memoryRevision: true },
    });
    if (!row) throw new Error("Workspace disappeared during a turn.");
    const currentSet = await loadWorkingSet(workspaceId);
    // Tag each held item with its relevance to *this* question so eviction can
    // spare a stale-but-on-topic card. Recomputed every turn; skipped wholesale
    // when the query couldn't be embedded (relevance then stays neutral).
    if (queryVec) {
      const relevance = await relevanceForItems(queryVec, currentSet);
      for (const item of currentSet) {
        item.relevance = relevance.get(`${item.itemType}:${item.itemId}`) ?? 0;
      }
    }
    return { revision: row.memoryRevision, currentSet };
  };

  // H5 interrupt policy. Sum the tokens this turn would newly hydrate (items
  // not already hydrated). If that swing exceeds the threshold and the user
  // hasn't already approved, pause and ask — nothing is persisted or loaded.
  if (!approveLargeLoads && interruptsEnabled(settings)) {
    const { currentSet } = await readMemory();
    const hydratedKeys = new Set(
      currentSet
        .filter((i) => i.state === "hydrated")
        .map((i) => `${i.itemType}:${i.itemId}`),
    );
    const incoming = required.filter(
      (r) => !hydratedKeys.has(`${r.itemType}:${r.itemId}`),
    );
    const incomingTokens = incoming.reduce((sum, r) => sum + r.hydratedTokenCost, 0);
    if (incomingTokens > settings.askAboveTokens && incoming[0]) {
      await emit({
        type: "interrupt",
        label: incoming[0].title,
        itemCount: incoming.length,
        incomingTokens,
      });
      return;
    }
  }

  const insertedUser = await db
    .insert(schema.messages)
    .values({ workspaceId, role: "user", content: message })
    .returning({ id: schema.messages.id });
  if (insertedUser[0]?.id) await onUserMessage?.(insertedUser[0].id);

  await emitTimelineEvent(
    workspaceId,
    "router",
    required.length === 0
      ? routerFailed
        ? "The router was unavailable, and a search found nothing."
        : "Looked over the shelf — nothing there covers this."
      : retrieved
        ? `Retrieved ${required.length} passage${required.length === 1 ? "" : "s"} — ${retrievalReason}.`
        : `Chose ${required.length} source${required.length === 1 ? "" : "s"} from the shelf, starting with *${required[0]?.title}*.`,
  );

  if (required[0]) {
    await emit({
      type: "status",
      message: `Bringing *${required[0].title}* into memory…`,
    });
  }

  // 2. plan memory + persist + narrate
  const { nextSet, ops } = await retryOnConflict(async () => {
    const { revision, currentSet } = await readMemory();
    const planned = plan({
      currentSet,
      required,
      budgetTokens: settings.tokenBudget,
      currentTurn,
      stalenessWeight: settings.stalenessWeight,
      relevanceWeight: settings.relevanceWeight,
    });
    const ops = retrieved
      ? planned.ops.map((op) =>
          op.op === "hydrate"
            ? { ...op, reason: `${op.reason.replace(/\.$/, "")} — retrieved; ${retrievalReason}.` }
            : op,
        )
      : planned.ops;
    await persistPlan({
      workspaceId,
      expectedMemoryRevision: revision,
      nextSet: planned.nextSet,
      ops,
      actor: "agent",
    });
    return { nextSet: planned.nextSet, ops };
  });
  for (const op of ops) {
    await emit({ type: "memory_op", ...op });
  }

  // 3. synthesize (streaming)
  const ordered = orderForContext(nextSet);
  const renderedItems: Array<{ item: (typeof ordered)[number]; block: ContextBlock }> = [];
  for (const item of ordered) {
    const text = await renderWorkingSetItem(item);
    if (text) {
      renderedItems.push({
        item,
        block: { kind: item.state === "hydrated" ? "evidence" : "orientation", text },
      });
    }
  }
  // The planner selects from exact rendered blocks under separate evidence and
  // orientation caps, then counts the whole request (system + separators +
  // question) against the route's provider context window.
  const promptPlan = planSynthesisPrompt({
    system: pack.prompts.answerSystem,
    question: message,
    history: renderHistory(exchanges),
    blocks: renderedItems.map((entry) => entry.block),
    detailedEvidenceBudgetTokens: settings.tokenBudget,
  });
  const selectedBlocks = new Set(promptPlan.blocks);
  const contextPassageIds = await contextPassageIdsForItems(
    renderedItems.filter((entry) => selectedBlocks.has(entry.block)).map((entry) => entry.item),
  );
  const leftOut = leftOutTitles(renderedItems, promptPlan.blocks);
  if (leftOut.length > 0) {
    const note = leftOutMessage(leftOut);
    await emitTimelineEvent(workspaceId, "left_out", note);
    await emit({ type: "status", message: note });
  }
  const prompt = promptPlan.prompt;
  // This is a preflight observability value. The provider's input-token count
  // is recorded by chatStream and is the billable/authoritative measurement.
  trace.getActiveSpan()?.setAttribute("synthesis.prompt_chars", prompt.length);
  trace.getActiveSpan()?.setAttribute(
    "synthesis.planned_input_tokens",
    promptPlan.budget.renderedInputTokens,
  );

  let fullText = "";
  let cutShort = false;
  try {
    const stream = await chatStream("synthesis", {
      system: pack.prompts.answerSystem,
      prompt,
      // gpt-oss-120b's reasoning tokens count against this same budget —
      // verified live: at 1500 with reasoning_format hidden and a large
      // working set, reasoning alone consumed the whole budget and the
      // visible answer came back completely empty. Generous headroom here.
      maxTokens: 4096,
      workspaceId,
    });
    for await (const delta of stream.deltas) {
      fullText += delta;
      await emit({ type: "answer_delta", text: delta });
    }
    ({ cutShort } = await stream.result);
  } catch (err) {
    // An empty or interrupted answer is not stored: it would look finished.
    console.error("[loop] synthesis failed:", err);
    await emit({ type: "error", message: readerError(err) });
    return;
  }

  // 4. provenance
  // The stored answer keeps its citations inline, each checked against what was
  // in memory, so a sentence stays linked to its passage after a reload.
  const checkedText = normalizeProvenanceMarkers(fullText, contextPassageIds);
  const content = cutShort ? `${checkedText}\n\n*This answer was cut short.*` : checkedText;
  const passageIds = citationsInContext(
    stripProvenanceMarkers(fullText).passageIds,
    contextPassageIds,
  );
  const inserted = await db
    .insert(schema.messages)
    .values({ workspaceId, role: "assistant", content })
    .returning({ id: schema.messages.id });
  const messageId = inserted[0]?.id;
  if (!messageId) throw new Error("Failed to store the answer.");
  await onAssistantMessage?.(messageId);

  for (const passageId of contextPassageIds) {
    await db.insert(schema.messageContextPassages).values({ messageId, passageId });
  }

  let provenance: ProvenanceChip[] = [];
  if (passageIds.length > 0) {
    const rows = await db
      .select({
        passageId: schema.passages.id,
        ordinal: schema.passages.ordinal,
        author: schema.works.author,
        workTitle: schema.works.title,
      })
      .from(schema.passages)
      .innerJoin(schema.works, eq(schema.works.id, schema.passages.workId))
      .where(inArray(schema.passages.id, passageIds));
    const byId = new Map(rows.map((r) => [r.passageId, r]));
    provenance = passageIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => r !== undefined);
    for (const chip of provenance) {
      await db.insert(schema.messageProvenance).values({
        messageId,
        passageId: chip.passageId,
      });
    }
  }

  await emitTimelineEvent(
    workspaceId,
    "synthesis",
    `Answered with ${provenance.length} citation${provenance.length === 1 ? "" : "s"}.`,
  );

  await emit({ type: "done", messageId, content, provenance });
}
