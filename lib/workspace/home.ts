import { count, desc, eq, sql } from "drizzle-orm";
import { packs } from "@/domain-packs";
import { db, schema } from "@/lib/db";
import type { ReplayCandidate } from "./memoryReplay";

/**
 * The front door's data (app/page.tsx): every registered pack with its
 * shelf stats, and the workspaces already opened on it. Packs come from
 * the registry (a pack with nothing ingested still appears — that's the
 * invitation), counts come from the database.
 */

export interface HomeWorkspace {
  id: string;
  createdAt: string; // ISO
  messageCount: number;
  questionCount: number;
  /** Items in memory whole, and items reduced to a stub. */
  hydratedCount: number;
  compressedCount: number;
  /** First thing the user asked — the workspace's de facto topic. */
  firstQuestion: string | null;
  /** This workspace's ingest run is still reading the corpus. */
  reading: boolean;
}

export interface HomePack {
  id: string;
  name: string;
  promiseLine: string;
  workLabel: string;
  authorLabel: string;
  ingestedWorks: number;
  totalWorks: number;
  passages: number;
  conceptCards: number;
  /**
   * Workspace whose ingest workflow is mid-read (works in a non-terminal
   * status, no pack_ready yet) — the front door links to its /ingest screen
   * instead of offering to start a second read.
   */
  readingWorkspaceId: string | null;
  workspaces: HomeWorkspace[];
}

/** Non-terminal work statuses — the pack is being read right now. */
const READING_STATUSES = new Set(["pending", "chunking", "summarizing", "embedding"]);

export async function loadHome(): Promise<HomePack[]> {
  const [workRows, passageRows, cardRows, workspaceRows] = await Promise.all([
    db
      .select({
        packId: schema.works.packId,
        status: schema.works.status,
        works: count(),
      })
      .from(schema.works)
      .groupBy(schema.works.packId, schema.works.status),
    db
      .select({ packId: schema.works.packId, passages: count() })
      .from(schema.passages)
      .innerJoin(schema.works, eq(schema.passages.workId, schema.works.id))
      .groupBy(schema.works.packId),
    db
      .select({ packId: schema.conceptCards.packId, cards: count() })
      .from(schema.conceptCards)
      .groupBy(schema.conceptCards.packId),
    db
      .select({
        id: schema.workspaces.id,
        packId: schema.workspaces.packId,
        createdAt: schema.workspaces.createdAt,
        // The outer column must be spelled table-qualified by hand:
        // interpolating ${schema.workspaces.id} inside a subquery renders
        // the unqualified "id", which resolves against the subquery's own
        // table instead of correlating with the outer row.
        messageCount: sql<number>`(select count(*)::int from ${schema.messages} m where m.workspace_id = workspaces.id)`,
        questionCount: sql<number>`(select count(*)::int from ${schema.messages} m where m.workspace_id = workspaces.id and m.role = 'user')`,
        hydratedCount: sql<number>`(select count(*)::int from ${schema.workingMemoryItems} w where w.workspace_id = workspaces.id and w.state = 'hydrated')`,
        compressedCount: sql<number>`(select count(*)::int from ${schema.workingMemoryItems} w where w.workspace_id = workspaces.id and w.state = 'compressed')`,
        firstQuestion: sql<string | null>`(select m.content from ${schema.messages} m where m.workspace_id = workspaces.id and m.role = 'user' order by m.created_at asc limit 1)`,
        packReady: sql<boolean>`exists (select 1 from ${schema.events} e where e.workspace_id = workspaces.id and e.kind = 'pack_ready')`,
      })
      .from(schema.workspaces)
      .orderBy(desc(schema.workspaces.createdAt)),
  ]);

  const passagesByPack = new Map(passageRows.map((r) => [r.packId, r.passages]));
  const cardsByPack = new Map(cardRows.map((r) => [r.packId, r.cards]));

  return Object.values(packs).map((pack) => {
    const packWorks = workRows.filter((r) => r.packId === pack.id);
    const packWorkspaces = workspaceRows.filter((w) => w.packId === pack.id);
    // Same rule the worker's boot-resume note uses: a read is in flight when
    // works sit in a non-terminal status; the newest workspace that hasn't
    // seen pack_ready is the one running it (rows arrive newest-first).
    const readingWorkspaceId = packWorks.some((r) => READING_STATUSES.has(r.status))
      ? (packWorkspaces.find((w) => !w.packReady)?.id ?? null)
      : null;
    return {
      id: pack.id,
      name: pack.name,
      promiseLine: pack.promiseLine,
      workLabel: pack.vocabulary.workLabel,
      authorLabel: pack.vocabulary.authorLabel,
      ingestedWorks: packWorks
        .filter((r) => r.status === "ingested")
        .reduce((n, r) => n + r.works, 0),
      totalWorks: packWorks.reduce((n, r) => n + r.works, 0),
      passages: passagesByPack.get(pack.id) ?? 0,
      conceptCards: cardsByPack.get(pack.id) ?? 0,
      readingWorkspaceId,
      workspaces: packWorkspaces.map((w) => ({
        id: w.id,
        createdAt: w.createdAt.toISOString(),
        messageCount: w.messageCount,
        questionCount: w.questionCount,
        hydratedCount: w.hydratedCount,
        compressedCount: w.compressedCount,
        firstQuestion: w.firstQuestion,
        reading: w.id === readingWorkspaceId,
      })),
    };
  });
}

/**
 * Every answered question, with what pickReplay needs to choose one. Only the
 * time between a question and its answer counts: older log rows for a reader's
 * own changes are stored with actor 'agent', and those came after an answer.
 */
export async function loadReplayCandidates(): Promise<ReplayCandidate[]> {
  // Every column is qualified by hand, as in loadHome's subqueries.
  const rows = await db.execute<ReplayCandidate & Record<string, unknown>>(sql`
    with ordered as (
      select
        m.workspace_id, m.role, m.content, m.created_at,
        (row_number() over (partition by m.workspace_id, m.role order by m.created_at))::int as number,
        (count(*) over (partition by m.workspace_id, m.role))::int as total,
        lead(m.id) over (partition by m.workspace_id order by m.created_at) as next_id,
        lead(m.role) over (partition by m.workspace_id order by m.created_at) as next_role,
        lead(m.created_at) over (partition by m.workspace_id order by m.created_at) as next_at
      from ${schema.messages} m
    )
    select
      q.workspace_id as "workspaceId",
      (extract(epoch from w.created_at) * 1000)::float8 as "workspaceCreatedAt",
      q.number as "questionNumber",
      q.content as "question",
      q.total as "questionCount",
      (select count(*)::int from ${schema.messageProvenance} p
        where p.message_id = q.next_id) as "citations",
      (select count(*)::int from ${schema.memoryOps} o
        where o.workspace_id = q.workspace_id and o.op = 'evict' and o.actor = 'agent'
          and o.created_at between q.created_at and q.next_at) as "compressions"
    from ordered q
    join ${schema.workspaces} w on w.id = q.workspace_id
    where q.role = 'user' and q.next_role = 'assistant'
  `);
  return [...rows];
}
