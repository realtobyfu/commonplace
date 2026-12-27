import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { extractTerms, rankCards, rankPassages, rankWorks } from "./lexical";

/**
 * Keyword queries for routing and retrieval, used when embeddings are
 * unavailable. Postgres scores and bounds the candidates; lexical.ts gives
 * the final order. Shared with eval/retrieval.ts so the eval measures what
 * the app runs.
 */

const CANDIDATE_LIMIT = 200;

/** Terms are [a-z0-9] only (extractTerms), so they are safe inside a regex. */
function distinctHits(column: SQL, terms: readonly string[]): SQL {
  const cases = terms.map(
    (term) => sql`case when ${column} ~* ('\\m' || ${term}::text) then 1 else 0 end`,
  );
  return sql`(${sql.join(cases, sql` + `)})`;
}

const WORK_NAME = sql`(w.author || ' ' || w.title)`;

/**
 * Cards and works for the router to choose from. The router sees card titles
 * only, so a short match list is filled up with the pack's other cards.
 */
export async function lexicalShortlist(input: {
  packId: string;
  text: string;
  cardLimit: number;
  workLimit: number;
}): Promise<{
  cards: Array<{ id: string; title: string; authorScope: string[] }>;
  works: Array<{ id: string; title: string; author: string }>;
}> {
  const terms = extractTerms(input.text);
  const [cards, works] = await Promise.all([
    cardShortlist(input.packId, terms, input.cardLimit),
    terms.length === 0 ? [] : workShortlist(input.packId, terms, input.workLimit),
  ]);
  return { cards, works };
}

async function cardShortlist(packId: string, terms: string[], limit: number) {
  const titleHits = terms.length ? distinctHits(sql`c.title`, terms) : sql`0`;
  const bodyHits = terms.length ? distinctHits(sql`c.body`, terms) : sql`0`;
  const rows = await db.execute<{
    id: string;
    title: string;
    authorScope: string[];
    titleHits: number;
    bodyHits: number;
  }>(sql`
    select * from (
      select c.id, c.title, c.author_scope as "authorScope",
             ${titleHits} as "titleHits", ${bodyHits} as "bodyHits"
      from concept_cards c
      where c.pack_id = ${packId}
    ) scored
    order by 3 * "titleHits" + "bodyHits" desc, title, id
    limit ${CANDIDATE_LIMIT}
  `);
  // Unmatched cards score 0, so ranking puts them after every match, by title.
  return rankCards([...rows])
    .slice(0, limit)
    .map(({ id, title, authorScope }) => ({ id, title, authorScope }));
}

async function workShortlist(packId: string, terms: string[], limit: number) {
  const rows = await db.execute<{
    id: string;
    title: string;
    author: string;
    nameHits: number;
    bestSectionHits: number;
    sectionsAtBest: number;
  }>(sql`
    with sections as (
      select p.work_id, ${distinctHits(sql`s.text`, terms)} as hits
      from summaries s
      join passages p on p.id = s.passage_id
      join works w on w.id = p.work_id
      where w.pack_id = ${packId} and w.status = 'ingested'
    ), best as (
      select distinct on (work_id) work_id, hits, count(*)::int as sections
      from sections
      where hits > 0
      group by work_id, hits
      order by work_id, hits desc
    ), scored as (
      select w.id, w.title, w.author, ${distinctHits(WORK_NAME, terms)} as "nameHits",
             coalesce(b.hits, 0) as "bestSectionHits",
             coalesce(b.sections, 0) as "sectionsAtBest"
      from works w
      left join best b on b.work_id = w.id
      where w.pack_id = ${packId} and w.status = 'ingested'
    )
    select * from scored
    where "nameHits" + "bestSectionHits" > 0
    order by 3 * "nameHits" + "bestSectionHits" desc, "sectionsAtBest" desc, title, id
    limit ${CANDIDATE_LIMIT}
  `);
  return rankWorks([...rows])
    .slice(0, limit)
    .map(({ id, title, author }) => ({ id, title, author }));
}

/** Passage ids whose summary, author or work title best match the text. */
export async function keywordPassages(input: {
  packId: string;
  text: string;
  limit: number;
}): Promise<string[]> {
  const terms = extractTerms(input.text);
  if (terms.length === 0) return [];
  const anyTerm = `\\m(${terms.join("|")})`;
  const rows = await db.execute<{
    passageId: string;
    summaryHits: number;
    nameHits: number;
    occurrences: number;
  }>(sql`
    select * from (
      select s.passage_id as "passageId",
             ${distinctHits(sql`s.text`, terms)} as "summaryHits",
             ${distinctHits(WORK_NAME, terms)} as "nameHits",
             (select count(*)::int from regexp_matches(s.text, ${anyTerm}, 'gi')) as occurrences
      from summaries s
      join passages p on p.id = s.passage_id
      join works w on w.id = p.work_id
      where w.pack_id = ${input.packId}
    ) scored
    where "summaryHits" + "nameHits" > 0
    order by "summaryHits" + 2 * "nameHits" desc, occurrences desc, "passageId"
    limit ${CANDIDATE_LIMIT}
  `);
  return rankPassages([...rows])
    .slice(0, input.limit)
    .map((row) => row.passageId);
}
