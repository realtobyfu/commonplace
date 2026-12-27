"use client";

import { useEffect, useState } from "react";
import { ReplayControls } from "@/components/workspace/ReplayControls";
import { RichText } from "@/components/workspace/RichText";
import type { MemoryStep, MemoryStepItem } from "@/lib/workspace/memoryReplay";
import { CITATION_RE } from "@/lib/workspace/provenance";
import { stripSummaryPreamble } from "@/lib/workspace/summaryText";
import { formatRelativeTime } from "@/lib/workspace/time";

/**
 * The memory panel (§13.2) — the signature surface. Budget meter, cards in
 * three visual states, drill-down (card → underlying passages → exact text),
 * the op feed, and the condense/unfold choreography: hydration unfolds a
 * card over ~400ms, eviction condenses it on the same curve, and a
 * simultaneous swap reads as one motion. Drop target for drag-from-shelf.
 * The panel can also show memory as it was at an earlier question. That view is
 * rebuilt from the activity log and cannot be changed.
 * Reduced motion falls back to a crossfade (global rule in globals.css).
 */

export interface WorkingMemoryCard {
  id: string;
  itemType: string;
  title: string;
  state: "hydrated" | "compressed";
  pinned: boolean;
  inContextCount: number;
  linkedCount: number;
  tokenCost: number;
}

interface RecentOp {
  op: string;
  reason: string;
  createdAt: string;
}

interface DrillPassage {
  passageId: string;
  ordinal: number;
  heading: string | null;
  workTitle: string;
  author: string;
  text: string;
}

interface MemoryPanelProps {
  cards: WorkingMemoryCard[];
  budget: { used: number; total: number };
  recentOps: RecentOp[];
  /** Memory at each question, or null when the log cannot show it. */
  steps: MemoryStep[] | null;
  /** The step on view; null is the present. */
  replayStep: number | null;
  onReplayStep: (step: number | null) => void;
  /** A question is being answered. */
  busy: boolean;
  /** The time that ages in the op feed are counted from. */
  now: string;
  onOp: (
    op: "pin" | "unpin" | "evict" | "hydrate",
    itemType: string,
    itemId: string,
  ) => void;
  onOpenSettings: () => void;
  onOpenTimeline: () => void;
  onOpenLibrary: () => void;
  /** Set briefly when a provenance chip names a card in the working set. */
  flashItemId: string | null;
  /** Layout classes: on a narrow screen one surface shows at a time. */
  className: string;
}

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/** Plain-text preview: scaffolding preamble out, citation tokens out,
 *  markdown syntax chars out. */
function previewText(text: string): string {
  return stripSummaryPreamble(text)
    .replace(CITATION_RE, "")
    .replace(/[`*_#]|^>\s?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function memoryPercent(budget: { used: number; total: number }): number {
  return Math.min(100, Math.round((budget.used / budget.total) * 100));
}

/** What a loaded item puts in the prompt: "8 of 40 passages", "6 passages". */
function loadedCount(card: WorkingMemoryCard): string {
  const { inContextCount, linkedCount } = card;
  const noun = card.itemType === "work_summary" ? "section" : "passage";
  const counts =
    inContextCount === linkedCount ? `${linkedCount}` : `${inContextCount} of ${linkedCount}`;
  return `${counts} ${noun}${linkedCount === 1 ? "" : "s"}`;
}

/** What an earlier step did with an item. */
function PastNote({ item }: { item: MemoryStepItem }) {
  if (!item.change && item.state === "compressed") return null;
  const tone =
    item.change === "loaded"
      ? "text-verdigris"
      : item.change === "compressed"
        ? "text-ink"
        : "text-ink-faint";
  return (
    <p className={`mt-1 font-mono text-[10px] ${tone}`}>
      {item.change
        ? // The reader's own change was not made for the question.
          `${item.change}${item.byReader ? "" : " for this question"}`
        : "already loaded"}
    </p>
  );
}

/** Render *emphasis* in op reasons as italics — reasons name works/cards. */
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

/** 12px stroke icon wrapper — card ops and affordance chevrons share it. */
function Icon({
  size = 12,
  className,
  children,
}: {
  size?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

function PinGlyph({ filled = false }: { filled?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M6 3h12v18l-6-4.5L6 21z" />
    </svg>
  );
}

/** One card op. A compressed card gives its width to its name, so there the op
 *  is an icon whose name says what it does, and to which card. */
function OpButton({
  word,
  verb,
  again = false,
  cardTitle,
  iconOnly,
  onClick,
  className = "",
  children,
}: {
  word: string;
  verb: string;
  again?: boolean;
  cardTitle: string;
  iconOnly: boolean;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const name = iconOnly ? `${verb} ${cardTitle}${again ? " again" : ""}` : undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      title={name}
      className={`btn-ghost ${iconOnly ? "h-7 w-7 justify-center p-0" : ""} ${className}`}
    >
      <Icon>{children}</Icon>
      {!iconOnly && word}
    </button>
  );
}

function GhostCards() {
  return (
    <div className="space-y-3 pt-1">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="h-16 rounded-lg border border-dashed border-structure-strong bg-ink/[0.025]"
          style={{ opacity: 0.85 - i * 0.2 }}
        />
      ))}
      <p className="pt-2 text-xs leading-relaxed text-ink-muted">
        Concepts appear here as the model reads.
      </p>
    </div>
  );
}

function Card({
  card,
  isNew,
  flashing,
  expanded,
  onToggleExpand,
  onOp,
  past,
}: {
  card: WorkingMemoryCard;
  isNew: boolean;
  flashing: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onOp: MemoryPanelProps["onOp"];
  /** Read-only: the item as it was at an earlier question. */
  past: MemoryStepItem | null;
}) {
  const isCompressed = (past ?? card).state === "compressed";
  const isPinned = (past ?? card).pinned;
  const [passages, setPassages] = useState<DrillPassage[] | null>(null);
  const [openPassage, setOpenPassage] = useState<string | null>(null);

  useEffect(() => {
    if (!expanded || passages !== null) return;
    let cancelled = false;
    fetch(`/api/items/${card.itemType}/${card.id}/passages`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { items: DrillPassage[] } | null) => {
        if (!cancelled && data) setPassages(data.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [expanded, passages, card.itemType, card.id]);

  // Compressed collapses to its title, two lines at most; hydrated/pinned
  // carry a second row (count + ops), so the collapsed clip is taller.
  const maxHeight = expanded ? "26rem" : isCompressed && !past ? "4rem" : "6rem";
  const titleTip = `${card.title} — ${expanded ? "collapse" : "show the passages underneath"}`;

  // Ops are ALWAYS rendered (discoverable without hovering), at full strength
  // so that they can be read.
  const opsClass = "flex shrink-0 items-center gap-1";

  const pinMark = isPinned && (
    <span className="shrink-0 text-pin-amber" role="img" aria-label="Pinned">
      <PinGlyph filled />
    </span>
  );

  const opProps = { iconOnly: isCompressed, cardTitle: card.title };
  const pinOp = isPinned ? (
    <OpButton
      {...opProps}
      word="unpin"
      verb="Unpin"
      onClick={() => onOp("unpin", card.itemType, card.id)}
    >
      <path d="M6 3h12v18l-6-4.5L6 21z" />
      <path d="M4 4l16 16" />
    </OpButton>
  ) : (
    <OpButton
      {...opProps}
      word="pin"
      verb="Pin"
      onClick={() => onOp("pin", card.itemType, card.id)}
      className="hover:text-pin-amber"
    >
      <path d="M6 3h12v18l-6-4.5L6 21z" />
    </OpButton>
  );

  const stateOp = isCompressed ? (
    <OpButton
      {...opProps}
      word="hydrate"
      verb="Load"
      again
      onClick={() => onOp("hydrate", card.itemType, card.id)}
    >
      {/* chevrons-out — the card re-expands into the working set */}
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </OpButton>
  ) : !isPinned ? (
    <OpButton
      {...opProps}
      word="compress"
      verb="Compress"
      onClick={() => onOp("evict", card.itemType, card.id)}
    >
      {/* chevrons-in — the card condenses to its title */}
      <path d="m7 20 5-5 5 5" />
      <path d="m7 4 5 5 5-5" />
    </OpButton>
  ) : null;

  const expandChevron = (
    <Icon
      className={`shrink-0 text-ink-faint transition-transform duration-200 ${
        expanded ? "rotate-180" : ""
      }`}
    >
      <path d="m6 9 6 6 6-6" />
    </Icon>
  );

  return (
    <div
      className={`group border ${
        isCompressed
          ? "rounded-lg border-dashed border-structure bg-transparent"
          : isPinned
            ? "rounded-lg border-structure-strong border-l-2 border-l-pin-amber bg-white shadow-sm"
            : "rounded-lg border-structure-strong bg-white shadow-sm"
      } ${flashing ? "ring-2 ring-verdigris" : ""} ${isNew ? "card-unfold" : ""}`}
      style={{
        maxHeight,
        overflow: "hidden",
        transition: `max-height 400ms ${EASE}, opacity 400ms ${EASE}, box-shadow 300ms ease`,
      }}
    >
      {past ? (
        /* No ops and no counts: what is sampled from an item has changed
           since, and sizes were never logged. */
        <div className="px-3.5 py-2.5">
          <div className="flex items-start gap-1.5" title={card.title}>
            {pinMark && <span className="pt-1">{pinMark}</span>}
            <span
              className={`line-clamp-2 min-w-0 flex-1 font-corpus text-[15px] leading-snug ${
                isCompressed ? "text-ink-muted" : "text-ink"
              }`}
            >
              {card.title}
            </span>
          </div>
          <PastNote item={past} />
        </div>
      ) : isCompressed ? (
        /* Compressed (§13.2): a stub that keeps its whole name. */
        <div className="flex items-center gap-1.5 px-3.5 py-2">
          <button
            type="button"
            onClick={onToggleExpand}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            title={titleTip}
            aria-expanded={expanded}
          >
            {pinMark}
            <span className="line-clamp-2 min-w-0 flex-1 font-corpus text-[15px] leading-snug text-ink-muted">
              {card.title}
            </span>
            {expandChevron}
          </button>
          <span className={opsClass}>
            {pinOp}
            {stateOp}
          </span>
        </div>
      ) : (
        /* Hydrated (§13.2): title row + count-and-ops row. */
        <div className="px-3.5 pt-2.5 pb-2">
          <button
            type="button"
            onClick={onToggleExpand}
            className="flex w-full items-start gap-1.5 text-left"
            title={titleTip}
            aria-expanded={expanded}
          >
            {pinMark && <span className="pt-1">{pinMark}</span>}
            {/* Wrap instead of truncate — one clipped line turned every long
                work title into "…Will and Idea (Vo". Two lines covers the
                longest shelf titles. */}
            <span className="line-clamp-2 min-w-0 flex-1 font-corpus text-[15px] leading-snug text-ink">
              {card.title}
            </span>
            <span className="pt-1">{expandChevron}</span>
          </button>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {card.linkedCount > 0 && (
              <span
                className="font-mono text-[10px] text-ink-faint"
                title={`≈${card.tokenCost.toLocaleString()} tokens in context`}
              >
                {loadedCount(card)}
              </span>
            )}
            <span className={`ml-auto ${opsClass}`}>
              {pinOp}
              {stateOp}
            </span>
          </div>
        </div>
      )}

      {expanded && (
        <div className="max-h-[21rem] overflow-y-auto border-t border-structure px-3.5 py-2.5">
          {passages === null ? (
            <p className="text-xs text-ink-faint">Opening…</p>
          ) : openPassage !== null ? (
            (() => {
              const p = passages.find((x) => x.passageId === openPassage);
              if (!p) return null;
              return (
                <div>
                  <button
                    type="button"
                    onClick={() => setOpenPassage(null)}
                    className="btn-ghost -ml-1.5"
                  >
                    <Icon>
                      <path d="m15 6-6 6 6 6" />
                    </Icon>
                    passages
                  </button>
                  <p className="mt-1.5 font-mono text-[10px] text-ink-faint">
                    {p.workTitle} §{p.ordinal}
                    {p.heading ? ` · ${p.heading}` : ""}
                  </p>
                  <RichText
                    text={stripSummaryPreamble(p.text)}
                    className="mt-2 font-corpus text-[13.5px] leading-relaxed text-ink"
                  />
                </div>
              );
            })()
          ) : (
            <ul className="space-y-0.5">
              {passages.map((p) => (
                <li key={p.passageId}>
                  <button
                    type="button"
                    onClick={() => setOpenPassage(p.passageId)}
                    className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-start gap-2 rounded px-1.5 py-1.5 text-left transition-colors hover:bg-paper-recessed"
                  >
                    <span className="shrink-0 pt-px font-mono text-[10px] text-verdigris">
                      §{p.ordinal}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 font-corpus text-[13px] leading-snug text-ink-muted">
                      {previewText(p.text)}
                    </span>
                    <Icon className="mt-0.5 shrink-0 text-ink-faint">
                      <path d="m9 6 6 6-6 6" />
                    </Icon>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function MemoryPanel({
  cards,
  budget,
  recentOps,
  steps,
  replayStep,
  onReplayStep,
  busy,
  now,
  onOp,
  onOpenSettings,
  onOpenTimeline,
  onOpenLibrary,
  flashItemId,
  className,
}: MemoryPanelProps) {
  const pct = memoryPercent(budget);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // A step holds states, the present cards hold the titles. Every item in the
  // log is still in the working set, because rows are compressed, not deleted.
  const step = replayStep === null ? null : (steps?.[replayStep] ?? null);
  const shown: Array<{ card: WorkingMemoryCard; past: MemoryStepItem | null }> = step
    ? step.items.flatMap((past) => {
        const card = cards.find((c) => c.itemType === past.itemType && c.id === past.itemId);
        return card ? [{ card, past }] : [];
      })
    : cards.map((card) => ({ card, past: null }));
  const shownKeys = shown.map(({ card }) => `${card.itemType}:${card.id}`);

  // Track which keys were present before this render so a newly hydrated
  // card plays the unfold entrance exactly once. Uses React's sanctioned
  // adjust-state-during-render pattern (no refs read in render); `fresh`
  // persists as state until the next membership change, so the 400ms
  // animation isn't cut short by re-renders.
  const [keyState, setKeyState] = useState<{ known: string; fresh: Set<string> }>(
    () => ({
      known: [...shownKeys].sort().join("|"),
      fresh: new Set<string>(),
    }),
  );
  const currentKnown = [...shownKeys].sort().join("|");
  if (currentKnown !== keyState.known) {
    const previous = new Set(keyState.known.split("|"));
    setKeyState({
      known: currentKnown,
      fresh: new Set(shownKeys.filter((k) => !previous.has(k))),
    });
  }
  const newKeys = keyState.fresh;

  const ordered = [...shown].sort((a, b) => {
    const rank = ({ card, past }: (typeof shown)[number]) => {
      const { pinned, state } = past ?? card;
      return pinned ? 0 : state === "hydrated" ? 1 : 2;
    };
    return rank(a) - rank(b);
  });

  return (
    <aside
      className={`relative flex-col border-structure-strong bg-paper-recessed transition-colors lg:w-[340px] lg:shrink-0 lg:border-l ${className} ${
        dragOver ? "bg-verdigris-wash" : ""
      }`}
      onDragOver={(e) => {
        // The past takes no drops.
        if (step) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (step) return;
        try {
          const data = JSON.parse(e.dataTransfer.getData("application/json")) as {
            itemType?: string;
            itemId?: string;
          };
          if (data.itemType && data.itemId) {
            onOp("hydrate", data.itemType, data.itemId);
          }
        } catch {
          // not one of ours
        }
      }}
    >
      <div className="px-5 pt-5 pb-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold tracking-[0.08em] text-ink-muted uppercase">
            {step && replayStep !== null ? `Memory at question ${replayStep + 1}` : "Working memory"}
          </h2>
          <span className="flex items-center gap-1">
            {!step && (
              <span className="mr-1 font-mono text-[11px] font-medium text-ink-muted">
                {pct}%
              </span>
            )}
            <button
              type="button"
              onClick={onOpenTimeline}
              aria-label="Activity timeline"
              title="Activity"
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-paper hover:text-ink"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            </button>
            <button
              type="button"
              onClick={onOpenLibrary}
              aria-label="Browse concept library"
              title="Browse concepts"
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-paper hover:text-ink"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z" />
                <path d="M4 5.5v16" />
                <path d="M8 7h8M8 11h7" />
              </svg>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Memory settings"
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-paper hover:text-ink"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </span>
        </div>
        {step ? (
          <>
            {/* On a narrow screen the conversation is on another surface. */}
            <p className="mt-2 line-clamp-2 font-corpus text-[15px] leading-snug text-ink lg:hidden">
              {step.question}
            </p>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-muted">
              Rebuilt from the activity log. Sizes were not recorded.
            </p>
          </>
        ) : (
          <>
            <div
              className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-structure-strong/60"
              title={`${budget.used.toLocaleString()} / ${budget.total.toLocaleString()} tokens`}
            >
              <div
                className="h-full min-w-[3px] rounded-full bg-verdigris transition-all duration-500"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="mt-1.5 font-mono text-[10.5px] text-ink-faint">
              {budget.used.toLocaleString()} / {budget.total.toLocaleString()} tokens
            </p>
          </>
        )}
        {steps && steps.length > 0 && !busy && (
          <div className="mt-2.5">
            <ReplayControls step={replayStep} stepCount={steps.length} onStep={onReplayStep} />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-5">
        {ordered.length === 0 && step ? (
          <p className="text-xs leading-relaxed text-ink-muted">Nothing was in memory.</p>
        ) : ordered.length === 0 ? (
          <GhostCards />
        ) : (
          <div className="space-y-2.5 pb-4">
            {ordered.map(({ card: c, past }) => {
              const key = `${c.itemType}:${c.id}`;
              return (
                <Card
                  key={key}
                  card={c}
                  isNew={newKeys.has(key)}
                  flashing={flashItemId === c.id}
                  expanded={!past && expandedKey === key}
                  onToggleExpand={() =>
                    setExpandedKey((k) => (k === key ? null : key))
                  }
                  onOp={onOp}
                  past={past}
                />
              );
            })}
          </div>
        )}
      </div>

      <div className="border-t border-structure-strong px-5 py-4">
        <p className="mb-2 font-mono text-[10px] tracking-wide text-ink-faint uppercase">
          {step ? "What changed" : "Recent activity"}
        </p>
        {step ? (
          step.changes.length === 0 ? (
            <p className="text-xs leading-relaxed text-ink-muted">
              Memory did not change for this question.
            </p>
          ) : (
            <ul className="max-h-44 space-y-2 overflow-y-auto">
              {step.changes.map((change, i) => (
                <li key={i} className="text-xs text-ink-muted">
                  <Emphasized text={change.reason} />
                </li>
              ))}
            </ul>
          )
        ) : recentOps.length === 0 ? (
          <p className="text-xs leading-relaxed text-ink-muted">
            No memory has moved yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {recentOps.map((op, i) => (
              <li
                key={`${op.createdAt}-${i}`}
                className="flex items-baseline justify-between gap-3 text-xs text-ink-muted"
              >
                <span className="line-clamp-2 min-w-0" title={op.reason.replace(/\*/g, "")}>
                  <Emphasized text={op.reason} />
                </span>
                <span className="shrink-0 font-mono text-[10px] text-ink-faint">
                  {formatRelativeTime(op.createdAt, now)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
