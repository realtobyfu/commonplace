"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { CloseButton } from "./CloseButton";
import { useLayer } from "./useLayer";

/**
 * The activity timeline (§14) — "what did it just do": router decision →
 * memory ops → synthesis, styled like the rest of the app rather than a
 * debug dump. A row links to its trace when NEXT_PUBLIC_TRACE_BASE_URL says
 * where traces are kept. Domain language only: the message IS the row; kind
 * is shown only as a small mono label for orientation.
 */

interface TimelineEntry {
  source: "event" | "memory_op";
  kind: string;
  message: string;
  actor?: "agent" | "user";
  traceId: string | null;
  at: string;
}

interface ActivityTimelineProps {
  workspaceId: string;
  onClose: () => void;
}

const TRACE_BASE_URL = process.env.NEXT_PUBLIC_TRACE_BASE_URL?.replace(/\/$/, "");

function formatClock(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** The reader's own calendar day. Rows load after mount, so local time is safe. */
function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** Newest first, as they arrive, in one group per day. */
function groupByDay(entries: TimelineEntry[]): Array<{ day: string; entries: TimelineEntry[] }> {
  const groups: Array<{ day: string; entries: TimelineEntry[] }> = [];
  for (const entry of entries) {
    const day = formatDay(entry.at);
    const last = groups.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

/** Render *emphasis* segments in the corpus font, matching MemoryPanel. */
function Emphasized({ text }: { text: string }) {
  const parts = text.split(/\*([^*]+)\*/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <em key={i} className="font-corpus">
            {part}
          </em>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function Row({ entry, latest }: { entry: TimelineEntry; latest: boolean }) {
  return (
    <li
      className={`flex items-start justify-between gap-3 border-b border-structure px-5 py-3 text-sm ${
        latest ? "text-ink" : "text-ink-muted"
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="leading-relaxed">
          <Emphasized text={entry.message} />
        </p>
        <div className="mt-1 flex items-center gap-3">
          <span className="font-mono text-[10px] text-ink-faint">
            {formatClock(entry.at)}
          </span>
          {entry.traceId && TRACE_BASE_URL && (
            <a
              href={`${TRACE_BASE_URL}/trace/${entry.traceId}`}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[10px] text-ink-faint underline decoration-structure-strong underline-offset-2 hover:text-ink"
            >
              trace ↗
            </a>
          )}
        </div>
      </div>
      <span className="shrink-0 font-mono text-[10px] text-ink-faint uppercase">
        {entry.kind}
      </span>
    </li>
  );
}

export function ActivityTimeline({ workspaceId, onClose }: ActivityTimelineProps) {
  const layerRef = useLayer<HTMLDivElement>({ onClose, trapTab: false });
  const headingId = useId();
  const [entries, setEntries] = useState<TimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/w/${workspaceId}/timeline`).catch(() => null);
    if (res?.ok) {
      const data = (await res.json()) as { entries: TimelineEntry[] };
      setEntries(data.entries);
    }
    setLoading(false);
  }, [workspaceId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const res = await fetch(`/api/w/${workspaceId}/timeline`).catch(() => null);
      if (cancelled) return;
      if (res?.ok) {
        const data = (await res.json()) as { entries: TimelineEntry[] };
        if (!cancelled) setEntries(data.entries);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  return (
    <div
      ref={layerRef}
      tabIndex={-1}
      role="dialog"
      aria-labelledby={headingId}
      className="flex h-full flex-col bg-paper-recessed outline-none"
    >
      <div className="flex items-center justify-between border-b border-structure-strong px-5 py-4">
        <h2
          id={headingId}
          className="text-xs font-semibold tracking-[0.08em] text-ink-muted uppercase"
        >
          Activity
        </h2>
        <span className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => load()}
            aria-label="Refresh activity"
            className="font-mono text-[10px] text-ink-faint hover:text-ink"
          >
            refresh
          </button>
          <CloseButton label="Close activity timeline" onClick={onClose} className="-my-0.5 -mr-1.5" />
        </span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && entries.length === 0 ? (
          <p className="px-5 py-4 text-xs leading-relaxed text-ink-faint">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="px-5 py-4 text-xs leading-relaxed text-ink-faint">
            Nothing has happened yet.
          </p>
        ) : (
          groupByDay(entries).map((group) => (
            <section key={group.day}>
              <h3 className="sticky top-0 border-b border-structure bg-paper-recessed px-5 pt-4 pb-2 text-[11px] font-semibold text-ink-muted">
                {group.day}
              </h3>
              <ul>
                {group.entries.map((entry, i) => (
                  <Row
                    key={`${entry.source}-${entry.at}-${i}`}
                    entry={entry}
                    latest={entry === entries[0]}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
