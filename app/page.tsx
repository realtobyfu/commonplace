import Link from "next/link";
import { loadHome, loadReplayCandidates, type HomePack } from "@/lib/workspace/home";
import { pickReplay } from "@/lib/workspace/memoryReplay";
import { NewWorkspaceButton } from "@/components/home/NewWorkspaceButton";
import { formatDate } from "@/lib/workspace/time";
import { isReadOnlyDemo } from "@/lib/env";

/**
 * The front door, set as a book's front matter: a title page, then each
 * pack as a table of contents — workspaces are the entries, leader dots
 * run out to their marginalia (message count, working-memory load, date).
 * The § ornament is the same glyph the workspace uses for passage
 * ordinals; verdigris appears only where it means "in memory" (§13.5).
 * A pack with nothing read yet is an invitation, not an error.
 */

export const dynamic = "force-dynamic";

/** A contents entry: question, dotted leader, marginalia. On a phone the
 * marginalia go beneath the question, without a leader. A workspace whose
 * ingest is still running routes to its reading screen, not the workspace. */
function WorkspaceRow({ ws, now }: { ws: HomePack["workspaces"][number]; now: string }) {
  return (
    <li>
      <Link
        href={ws.reading ? `/ingest/${ws.id}` : `/w/${ws.id}`}
        className="group flex flex-col gap-1 py-2.5 sm:flex-row sm:items-end"
      >
        <span
          className={`line-clamp-3 min-w-0 shrink font-corpus text-[16px] leading-snug sm:line-clamp-2 ${
            ws.firstQuestion
              ? "text-ink underline-offset-2 group-hover:underline group-hover:decoration-structure-strong"
              : "text-ink-faint italic"
          }`}
        >
          {ws.firstQuestion ??
            (ws.reading
              ? "Being read now — watch the shelf fill"
              : "Nothing asked yet — open it and ask")}
        </span>
        <span
          aria-hidden="true"
          className="mx-2 mb-1.5 hidden min-w-8 flex-1 border-b border-dotted border-structure-strong sm:block"
        />
        <span className="flex shrink-0 flex-wrap items-baseline gap-x-3 font-mono text-[11px] leading-[22px] text-ink-faint">
          {ws.reading && <span className="text-verdigris">reading…</span>}
          {ws.messageCount > 0 && <span>{ws.messageCount} messages</span>}
          {ws.hydratedCount > 0 && (
            <span className="text-verdigris">{ws.hydratedCount} in memory</span>
          )}
          {ws.compressedCount > 0 && <span>{ws.compressedCount} compressed</span>}
          <span>{formatDate(ws.createdAt, now)}</span>
        </span>
      </Link>
    </li>
  );
}

function PackSection({
  pack,
  readOnly,
  now,
}: {
  pack: HomePack;
  readOnly: boolean;
  now: string;
}) {
  const ingested = pack.ingestedWorks > 0;
  const reading = pack.readingWorkspaceId !== null;
  return (
    <section aria-label={pack.name}>
      <div className="flex items-baseline justify-between gap-6 border-b-2 border-ink/80 pb-2.5">
        <h2 className="text-[14px] font-semibold tracking-[0.1em] text-ink uppercase">
          {pack.name}
        </h2>
        {/* Collation line — the shelf described the way a bibliography
            would describe a volume. */}
        <p className="hidden font-mono text-[11px] text-ink-muted sm:block">
          {reading ? (
            <>
              reading — {pack.ingestedWorks} of {pack.totalWorks}{" "}
              {pack.workLabel.toLowerCase()}s in
            </>
          ) : ingested ? (
            <>
              {pack.ingestedWorks} {pack.workLabel.toLowerCase()}s ·{" "}
              {pack.passages.toLocaleString()} passages
              {pack.conceptCards > 0 && <> · {pack.conceptCards} concept cards</>}
            </>
          ) : (
            "nothing read yet"
          )}
        </p>
      </div>

      <div className="mt-5 flex items-baseline justify-between gap-8">
        <p className="max-w-[52ch] font-corpus text-[15px] leading-snug text-ink-muted italic">
          {pack.promiseLine}
        </p>
        <span className="shrink-0 whitespace-nowrap">
          {/* Mid-read there is no second read to start — the one action is
              rejoining the ingest screen already in flight. */}
          {pack.readingWorkspaceId ? (
            <Link
              href={`/ingest/${pack.readingWorkspaceId}`}
              className="btn-secondary"
            >
              Reading the corpus…
            </Link>
          ) : readOnly ? (
            // The hosted demo has no ingestion worker behind it (§lib/env) —
            // starting a fresh read on this shelf isn't possible here, so the
            // one action that needs it is simply absent rather than a button
            // that fails.
            null
          ) : (
            <NewWorkspaceButton packId={pack.id} ingested={ingested} />
          )}
        </span>
      </div>

      {pack.workspaces.length > 0 && (
        <ul className="mt-4">
          {pack.workspaces.map((ws) => (
            <WorkspaceRow key={ws.id} ws={ws} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function Home() {
  const [packs, candidates] = await Promise.all([loadHome(), loadReplayCandidates()]);
  const readOnly = isReadOnlyDemo();
  const now = new Date().toISOString();
  const replay = pickReplay(candidates);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-5 pt-16 pb-12 sm:px-8 sm:pt-24">
      {/* Title page — centered the way front matter is, even though the
          workspace itself reads left-to-right like any working page. */}
      <header className="flex flex-col items-center text-center">
        <p className="font-mono text-[11px] font-medium tracking-[0.22em] text-ink-muted uppercase">
          Commonplace
        </p>
        <div
          aria-hidden="true"
          className="mt-7 flex w-44 items-center gap-3 text-ink-faint"
        >
          <span className="h-px flex-1 bg-structure-strong" />
          <span className="font-corpus text-[15px]">§</span>
          <span className="h-px flex-1 bg-structure-strong" />
        </div>
        <h1 className="mt-7 font-corpus text-[36px] leading-[1.12] font-normal text-ink sm:text-[52px]">
          A commonplace book
          <br />
          that <em className="pr-1">reads</em> for you.
        </h1>
        <p className="mt-6 max-w-[44ch] text-[14px] leading-relaxed text-ink-muted">
          Pick a shelf below. The model reads all of it, then answers with a
          working memory you can watch: what it holds, what it lets go, and
          why.
        </p>
        {replay && (
          <Link
            href={`/w/${replay.workspaceId}?replay=${replay.questionNumber}`}
            className="group mt-5 max-w-[46ch]"
          >
            <span className="text-[14px] font-medium text-ink underline decoration-structure-strong underline-offset-4 group-hover:decoration-ink">
              Watch memory change for one question
            </span>
            <span className="mt-2 line-clamp-2 font-corpus text-[15px] leading-snug text-ink-muted italic">
              {replay.question}
            </span>
          </Link>
        )}
      </header>

      <div className="mt-20 flex flex-col gap-16">
        {packs.map((pack) => (
          <PackSection key={pack.id} pack={pack} readOnly={readOnly} now={now} />
        ))}
      </div>

      {/* Colophon. */}
      <footer className="mt-auto pt-20 text-center">
        <p
          aria-hidden="true"
          className="font-corpus text-[13px] text-ink-faint"
        >
          §
        </p>
        <p className="mt-3 font-mono text-[10.5px] tracking-[0.02em] text-ink-faint">
          Set in Newsreader, Inter &amp; JetBrains Mono · public-domain and
          openly licensed sources · answers link to the passages they cite
        </p>
        <p className="mt-2 font-mono text-[10.5px] tracking-[0.02em] text-ink-faint">
          <a
            href="https://github.com/realtobyfu/commonplace"
            className="underline underline-offset-4 hover:text-ink"
          >
            Source on GitHub
          </a>
        </p>
      </footer>
    </main>
  );
}
