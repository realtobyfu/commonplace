"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_QUESTION_CHARS } from "@/lib/limits";
import { displayAuthor } from "@/lib/workspace/displayText";
import { describeStep, type MemoryStep } from "@/lib/workspace/memoryReplay";
import { stripProvenanceMarkers } from "@/lib/workspace/provenance";
import { stripSummaryPreamble } from "@/lib/workspace/summaryText";
import type { QuoteCheck } from "@/lib/workspace/quotes";
import { QuoteChecks } from "./QuoteChecks";
import { RichText } from "./RichText";

/**
 * The conversation surface (§13.3) and empty state (§13.4). Streaming
 * answers with provenance chips clustered at message end; while the router
 * and memory plan run, the composer shows a one-line status in domain
 * language — never "thinking…".
 */

export interface ProvenanceChipData {
  passageId: string;
  author: string;
  workTitle: string;
  ordinal: number;
}

export interface ChatMessage {
  id: string;
  role: string;
  content: string;
  provenance: ProvenanceChipData[];
  streaming: boolean;
  /** The turn ended without a finished answer; `content` is what arrived. */
  failure?: { notice: string; question: string; userMsgId: string };
}

export interface StarterPrompt {
  prompt: string;
  behavior: string;
}

/** H5: a large load waiting for the user's go-ahead. */
export interface PendingInterrupt {
  text: string;
  userMsgId: string;
  idempotencyKey: string;
  /** Number of the interrupt frame; the approved turn continues after it. */
  sequence: number;
  label: string;
  itemCount: number;
  incomingTokens: number;
}

/** A question to bring to the top. */
export interface ScrollTarget {
  messageId: string;
  /** The page opens there, so there is nothing to scroll from. */
  instant?: boolean;
}

interface ConversationProps {
  promiseLine: string;
  starterPrompts: StarterPrompt[];
  messages: ChatMessage[];
  /** Quotation checks by message id. Missing until, or unless, they load. */
  quotes: Record<string, QuoteCheck[]>;
  ingestionDone: boolean;
  statusLine: string | null;
  busy: boolean;
  onSend: (text: string) => void;
  onRetry: (failed: ChatMessage) => void;
  pendingInterrupt: PendingInterrupt | null;
  onApproveInterrupt: () => void;
  onCancelInterrupt: () => void;
  onChipClick: (passageId: string) => void;
  /** Memory at each question, and which step belongs to which message. */
  memorySteps: MemoryStep[] | null;
  stepByMessage: Map<string, number>;
  replayStep: number | null;
  onShowStep: (step: number) => void;
  scrollTarget: ScrollTarget | null;
  /** Layout classes: on a narrow screen one surface shows at a time. */
  className: string;
}

/** This close to the end counts as being there. */
const NEAR_END_PX = 120;

/** A scroll that the page started has ended after this long without an event. */
const JUMP_SETTLE_MS = 150;

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

const BEHAVIOR_LABEL: Record<string, string> = {
  "cross-thinker": "side-by-side hydration",
  sequential: "cards accumulate",
  "deep-dive": "one work unfolds",
};

/** Render *emphasis* (work titles in status lines / op reasons) as italics. */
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

/** What `/api/passages/:id` returns — enough for a hover preview. */
interface PassagePreview {
  passageId: string;
  ordinal: number;
  heading: string | null;
  text: string;
  /** Ingestion-time 1–3 sentence summary; null for unsummarized passages. */
  summary: string | null;
  workTitle: string;
  author: string;
  cardIds: string[];
}

// Hover previews are immutable per session — cache at module level so a
// citation hovered in one message never refetches from another. `null`
// records a failed/404 lookup so we don't hammer the API for ids the
// model hallucinated.
const previewCache = new Map<string, PassagePreview | null>();

/**
 * A citation chip (§13.3): click opens the passage overlay and flashes the
 * parent card; hover (or keyboard focus) shows a floating preview of the
 * passage so the reader can check a source without leaving the answer.
 * `inline` renders the compact superscript "§" glyph used mid-prose; the
 * default renders the full "workTitle §ordinal" chip for the end-of-message
 * provenance row. Rendered entirely with <span>s so it can legally sit
 * inside the <p> elements RichText produces.
 */
function CitationChip({
  passageId,
  label,
  inline = false,
  onOpen,
}: {
  passageId: string;
  label?: string;
  inline?: boolean;
  onOpen: (passageId: string) => void;
}) {
  const [preview, setPreview] = useState<PassagePreview | null | undefined>(
    previewCache.get(passageId),
  );
  const [open, setOpen] = useState(false);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = () => {
    if (previewCache.has(passageId)) {
      setPreview(previewCache.get(passageId));
      return;
    }
    fetch(`/api/passages/${passageId}`)
      .then((res) => (res.ok ? (res.json() as Promise<PassagePreview>) : null))
      .catch(() => null)
      .then((data) => {
        previewCache.set(passageId, data);
        setPreview(data);
      });
  };

  // Small delay on hover so skimming across prose doesn't spray popovers;
  // keyboard focus opens immediately (delay 0) — a deliberate act.
  const show = (delay: number) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      setOpen(true);
      load();
    }, delay);
  };
  const hide = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    setOpen(false);
  };
  useEffect(
    () => () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    },
    [],
  );

  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => show(250)}
      onMouseLeave={hide}
    >
      <button
        type="button"
        onClick={() => onOpen(passageId)}
        onFocus={() => show(0)}
        onBlur={hide}
        title={label ? `${label} — open the passage` : "Open the passage"}
        className={
          inline
            ? "mx-0.5 inline-flex items-center rounded-full bg-verdigris-wash px-1.5 py-0.5 align-baseline font-mono text-[10px] leading-none text-verdigris transition-colors hover:bg-verdigris hover:text-white"
            : "chip-cite"
        }
      >
        {inline ? "§" : label}
      </button>
      {/* Too wide for a small screen, where a tap opens the passage anyway. */}
      {open && (
        <span className="absolute bottom-full left-0 z-30 mb-2 hidden w-80 lg:block max-w-sm rounded-lg border border-structure-strong bg-white p-3 text-left shadow-lg">
          <span className="block font-mono text-[10px] text-ink-faint">
            {preview
              ? `${displayAuthor(preview.author)} · ${preview.workTitle} §${preview.ordinal}`
              : preview === null
                ? "passage unavailable"
                : "fetching passage…"}
          </span>
          {preview && (
            // The summary, not the passage: a hover check should read in a
            // glance. The full text stays behind the click-through overlay.
            <span className="mt-1.5 line-clamp-6 block font-corpus text-[13px] leading-relaxed text-ink">
              {preview.summary ? stripSummaryPreamble(preview.summary) : preview.text}
            </span>
          )}
          <span className="mt-2 block font-ui text-[10px] text-ink-faint">
            click to open the full passage
          </span>
        </span>
      )}
    </span>
  );
}

/** End-of-message source row (§13.3): every passage the answer cites, by name.
 *  The same citations also stay inline as § chips. */
function ProvenanceChips({
  chips,
  onChipClick,
}: {
  chips: ProvenanceChipData[];
  onChipClick: (passageId: string) => void;
}) {
  if (chips.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {chips.map((chip) => (
        <CitationChip
          key={chip.passageId}
          passageId={chip.passageId}
          label={`${chip.workTitle} §${chip.ordinal}`}
          onOpen={onChipClick}
        />
      ))}
    </div>
  );
}

/** What a question did to memory; opens the panel at that question. */
function StepButton({
  steps,
  index,
  selected,
  disabled,
  onShow,
}: {
  steps: MemoryStep[] | null;
  index: number | undefined;
  selected: number | null;
  disabled: boolean;
  onShow: (step: number) => void;
}) {
  const step = index === undefined ? undefined : steps?.[index];
  if (index === undefined || !step) return null;
  const isSelected = selected === index;
  return (
    <button
      type="button"
      onClick={() => onShow(index)}
      disabled={disabled}
      aria-pressed={isSelected}
      title="See memory at this question"
      className={`btn-ghost mt-1.5 h-7 disabled:pointer-events-none ${
        isSelected
          ? "border-structure-strong bg-paper-recessed text-ink"
          : "underline decoration-structure-strong underline-offset-4"
      }`}
    >
      {describeStep(step)}
    </button>
  );
}

export function Conversation({
  promiseLine,
  starterPrompts,
  messages,
  quotes,
  ingestionDone,
  statusLine,
  busy,
  onSend,
  onRetry,
  pendingInterrupt,
  onApproveInterrupt,
  onCancelInterrupt,
  onChipClick,
  memorySteps,
  stepByMessage,
  replayStep,
  onShowStep,
  scrollTarget,
  className,
}: ConversationProps) {
  const [draft, setDraft] = useState("");
  // Keep the empty state compact while still letting the generated prompt set
  // rotate between visits. The first three are also the SSR-safe fallback;
  // the client samples the full set once after mounting.
  const [visibleStarterPrompts, setVisibleStarterPrompts] = useState(() =>
    starterPrompts.slice(0, 3),
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastScrollTop = useRef(0);
  // A conversation opens at its first question. The view follows new text only
  // once the reader asks something, and stops when they scroll up.
  const following = useRef(false);
  const [endInView, setEndInView] = useState(true);
  // While the page scrolls to a question by itself, reaching the end does not
  // mean that the reader wants to follow.
  const jumpEnd = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reachedTarget = useRef<ConversationProps["scrollTarget"]>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const shuffled = [...starterPrompts];
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const item = shuffled[i]!;
        shuffled[i] = shuffled[j]!;
        shuffled[j] = item;
      }
      setVisibleStarterPrompts(shuffled.slice(0, 3));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [starterPrompts]);

  useEffect(() => {
    if (following.current) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    }
  }, [messages, pendingInterrupt, quotes]);

  const hasMessages = messages.length > 0;
  useEffect(() => {
    if (!endRef.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setEndInView(entry?.isIntersecting ?? true),
      { root: scrollRef.current, rootMargin: `0px 0px ${NEAR_END_PX}px 0px` },
    );
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [hasMessages]);

  const holdJump = () => {
    if (jumpEnd.current) clearTimeout(jumpEnd.current);
    jumpEnd.current = setTimeout(() => (jumpEnd.current = null), JUMP_SETTLE_MS);
  };

  useEffect(() => {
    const box = scrollRef.current;
    // On a narrow screen this surface can be hidden. Then the jump waits until
    // it is shown, which changes className.
    if (!box?.offsetParent || !scrollTarget || reachedTarget.current === scrollTarget) return;
    reachedTarget.current = scrollTarget;
    following.current = false;
    holdJump();
    box
      .querySelector(`[data-message="${CSS.escape(scrollTarget.messageId)}"]`)
      ?.scrollIntoView({
        block: "start",
        behavior: scrollTarget.instant ? "auto" : scrollBehavior(),
      });
  }, [scrollTarget, className]);

  const onScroll = () => {
    const box = scrollRef.current;
    if (!box) return;
    if (jumpEnd.current) {
      holdJump();
      lastScrollTop.current = box.scrollTop;
      return;
    }
    const toEnd = box.scrollHeight - box.clientHeight - box.scrollTop;
    // Direction matters: text that arrives also moves the end further away,
    // and that must not count as the reader leaving it.
    if (box.scrollTop < lastScrollTop.current && toEnd > 1) following.current = false;
    else if (toEnd <= NEAR_END_PX) following.current = true;
    lastScrollTop.current = box.scrollTop;
  };

  const goToEnd = () => {
    endRef.current?.scrollIntoView({ block: "end", behavior: scrollBehavior() });
  };

  const ask = (text: string) => {
    following.current = true;
    onSend(text);
  };

  const questions = messages.filter((m) => m.role === "user");

  const canSend = ingestionDone && !busy;
  const submit = () => {
    const text = draft.trim();
    if (!text || !canSend) return;
    ask(text);
    setDraft("");
  };

  return (
    <main className={`relative min-h-0 min-w-0 flex-1 flex-col bg-paper ${className}`}>
      {questions[0] && <h1 className="sr-only">{questions[0].content}</h1>}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto px-5 py-8 sm:px-10 sm:py-12"
      >
        {messages.length === 0 ? (
          <div className="flex min-h-full min-w-0 justify-center">
            <div className="flex min-h-full min-w-0 max-w-xl flex-1 flex-col items-center pt-10 text-center sm:pt-14">
              <div className="mx-auto mb-6 h-px w-10 bg-structure-strong" />
              <h1 className="shrink-0 font-corpus text-[1.75rem] leading-[1.25] font-normal text-ink sm:text-[2.25rem]">
                {promiseLine}
              </h1>
              <div className="mx-auto mt-6 h-px w-10 bg-structure-strong" />

              <div className="mt-10 min-h-0 w-full flex-1 overflow-y-auto pb-8 text-left sm:mt-12">
                {starterPrompts.length === 0 ? (
                  <div className="space-y-4 pt-1">
                    {[0, 1, 2].map((i) => (
                      <div
                        key={i}
                        className="h-14 rounded-lg border border-dashed border-structure-strong bg-ink/[0.02]"
                        style={{ opacity: 0.8 - i * 0.18 }}
                      />
                    ))}
                    <p className="pt-2 text-center text-xs leading-relaxed text-ink-muted">
                      Starter prompts appear once the shelf finishes filling.
                    </p>
                  </div>
                ) : (
                  visibleStarterPrompts.map((p, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => canSend && ask(p.prompt)}
                      className="mb-4 block w-full rounded-lg border border-structure-strong bg-white px-4 py-3.5 text-left shadow-[0_1px_0_0_rgba(31,35,40,0.03)] transition-all hover:border-ink-faint hover:shadow-sm last:mb-0"
                    >
                      <RichText
                        text={p.prompt}
                        className="font-corpus text-[15px] text-ink"
                      />
                      <span className="mt-1.5 block font-mono text-[10px] tracking-wide text-ink-faint uppercase">
                        {BEHAVIOR_LABEL[p.behavior] ?? p.behavior}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-9">
            {messages.map((m, i) =>
              m.role === "user" ? (
                // The contained right-aligned block marks the speaker on its
                // own — no "You" label needed. User text is verbatim, never
                // markdown.
                <div
                  key={m.id}
                  data-message={m.id}
                  className="flex scroll-mt-8 flex-col items-end sm:scroll-mt-12"
                >
                  <div className="max-w-[85%] rounded-xl bg-paper-recessed px-4 py-2.5 font-corpus text-[15.5px] leading-relaxed whitespace-pre-wrap text-ink">
                    {m.content}
                  </div>
                  {!messages[i + 1]?.streaming && (
                    <StepButton
                      steps={memorySteps}
                      index={stepByMessage.get(m.id)}
                      selected={replayStep}
                      disabled={busy}
                      onShow={onShowStep}
                    />
                  )}
                </div>
              ) : (
                <div key={m.id}>
                  <p className="text-[11px] font-semibold tracking-[0.08em] text-ink-faint uppercase">
                    Commonplace
                  </p>
                  {m.streaming && m.content === "" ? (
                    <p className="mt-2 font-corpus text-[16.5px] leading-relaxed text-ink-faint">
                      …
                    </p>
                  ) : (
                    // While streaming, a marker may name a passage that was not
                    // in memory. The `done` frame swaps in checked text that
                    // keeps only the citations the server could confirm.
                    <RichText
                      text={m.content}
                      renderCitation={(passageId) => (
                        <CitationChip
                          passageId={passageId}
                          inline
                          onOpen={onChipClick}
                        />
                      )}
                      className="mt-2 font-corpus text-[16.5px] leading-relaxed text-ink"
                    />
                  )}
                  <ProvenanceChips
                    chips={m.provenance}
                    onChipClick={onChipClick}
                  />
                  {!m.streaming && !m.failure && m.content.trim() !== "" && (
                    <>
                      {/* The oldest answers cite inline without stored sources. */}
                      {m.provenance.length === 0 &&
                        stripProvenanceMarkers(m.content).passageIds.length === 0 && (
                          <p className="mt-3 text-[12px] text-ink-faint">No passages cited.</p>
                        )}
                      <QuoteChecks checks={quotes[m.id] ?? []} onOpenPassage={onChipClick} />
                    </>
                  )}
                  {m.failure && (
                    <div className="mt-3 text-[14px] text-ink-muted" role="alert">
                      <p>{m.failure.notice}</p>
                      <button
                        type="button"
                        onClick={() => {
                          following.current = true;
                          onRetry(m);
                        }}
                        disabled={busy}
                        className="btn-secondary mt-2.5 disabled:cursor-not-allowed"
                      >
                        Try again
                      </button>
                    </div>
                  )}
                </div>
              ),
            )}
            <div ref={endRef} aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="relative border-t border-structure-strong px-5 py-4 sm:px-10 sm:py-5">
        {questions.length > 1 && !endInView && (
          <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center pb-3">
            <button
              type="button"
              onClick={goToEnd}
              className="pointer-events-auto rounded-full border border-structure-strong bg-paper px-3 py-1.5 text-[12px] font-medium text-ink-muted transition-colors hover:text-ink"
            >
              Latest answer
            </button>
          </div>
        )}
        <div className="mx-auto max-w-2xl">
          {pendingInterrupt && (
            <div className="mb-3 rounded-lg border border-verdigris/40 bg-verdigris-wash px-4 py-3">
              <p className="text-sm text-ink">
                Bringing{" "}
                <em className="font-corpus">
                  {pendingInterrupt.label}
                </em>{" "}
                into memory adds{" "}
                <span className="font-mono text-xs text-verdigris">
                  ~{pendingInterrupt.incomingTokens.toLocaleString()} tokens
                </span>
                {pendingInterrupt.itemCount > 1
                  ? ` (${pendingInterrupt.itemCount} items).`
                  : "."}{" "}
                Load it?
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    following.current = true;
                    onApproveInterrupt();
                  }}
                  className="btn-primary"
                >
                  Bring it in
                </button>
                <button
                  type="button"
                  onClick={onCancelInterrupt}
                  className="btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          {statusLine && (
            <p
              className="flex items-center gap-2 pb-2.5 text-[12px] text-verdigris"
              aria-live="polite"
            >
              <span
                className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-verdigris"
                aria-hidden
              />
              <span>
                <Emphasized text={statusLine} />
              </span>
            </p>
          )}
          <div className="input-shell">
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              maxLength={MAX_QUESTION_CHARS}
              disabled={!ingestionDone}
              placeholder={
                ingestionDone
                  ? "Ask across the shelf…"
                  : "The shelf is still filling — hang tight."
              }
              className="min-w-0 flex-1 bg-transparent font-corpus text-[15px] text-ink outline-none placeholder:text-ink-faint disabled:cursor-not-allowed"
            />
            <button
              type="button"
              onClick={submit}
              disabled={!canSend || !draft.trim()}
              aria-label="Send"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink text-white transition-colors hover:bg-[#2b3138] disabled:cursor-not-allowed disabled:bg-structure-strong"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
