"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { matchSteps } from "@/lib/workspace/memoryReplay";
import type { QuoteCheck } from "@/lib/workspace/quotes";
import { GENERIC_ANSWER_ERROR } from "@/lib/workspace/readerError";
import type { WorkspaceState } from "@/lib/workspace/state";
import type { WorkspaceSettings } from "@/lib/workspace/settings";
import { followTurn, type TurnFrame } from "@/lib/workspace/turnStream";
import { HomeMark } from "@/components/BrandMark";
import { ActivityTimeline } from "./ActivityTimeline";
import {
  Conversation,
  type ChatMessage,
  type PendingInterrupt,
  type ScrollTarget,
} from "./Conversation";
import { ConceptLibrary } from "./ConceptLibrary";
import { MemoryPanel, memoryPercent } from "./MemoryPanel";
import { PassageOverlay, type PassageDetail } from "./PassageOverlay";
import { SettingsDrawer } from "./SettingsDrawer";
import { Shelf } from "./Shelf";
import { WorkOverlay } from "./WorkOverlay";
import type { ShelfWork } from "@/lib/workspace/state";

/**
 * The three-surface workspace (§13.1). Client-side owner of live state:
 * consumes the one SSE wire from POST /api/w/:id/messages and fans events
 * out — answer_delta to the conversation, memory_op to the panel feed —
 * then re-syncs the working set from the server when the turn ends.
 */

interface WorkspaceShellProps {
  state: WorkspaceState;
  workLabel: string;
  /** Open on memory at this question (an index) instead of the present. */
  startStep: number | null;
}

type Surface = "conversation" | "memory" | "shelf";
type Drawer = "library" | "settings" | "activity";

const MEMORY_OP_FAILED = "That change did not save. Try again.";

export function WorkspaceShell({ state, workLabel, startStep }: WorkspaceShellProps) {
  const [messages, setMessages] = useState<ChatMessage[]>(
    state.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      provenance: m.provenance,
      streaming: false,
    })),
  );
  const [quotes, setQuotes] = useState<Record<string, QuoteCheck[]>>({});
  const [workingSet, setWorkingSet] = useState(state.workingSet);
  const [budget, setBudget] = useState(state.budget);
  const [recentOps, setRecentOps] = useState(state.recentOps);
  const [now, setNow] = useState(state.now);
  const [memorySteps, setMemorySteps] = useState(state.memorySteps);
  // The question whose memory the panel shows; null is the present.
  const [replayStep, setReplayStep] = useState(startStep);
  // A new object each time, so that asking for the same question scrolls again.
  // A conversation opens at its first question anyway.
  const [scrollTarget, setScrollTarget] = useState<ScrollTarget | null>(() => {
    const start = startStep ? state.memorySteps?.[startStep] : undefined;
    return start ? { messageId: start.questionId, instant: true } : null;
  });
  // Below 1024px one surface shows at a time. All three stay mounted, so
  // nothing is lost by switching. From 1024px this has no effect.
  const [surface, setSurface] = useState<Surface>(
    replayStep === null ? "conversation" : "memory",
  );
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState<WorkspaceSettings>(state.settings);
  // One at a time: they share a place, so a second would hide the first.
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [pendingInterrupt, setPendingInterrupt] = useState<PendingInterrupt | null>(null);
  const [flashItemId, setFlashItemId] = useState<string | null>(null);
  const [openPassage, setOpenPassage] = useState<PassageDetail | null>(null);
  const [openWork, setOpenWork] = useState<ShelfWork | null>(null);
  // Counts requests for a passage. One that arrives late, after another was asked
  // for or the layer it was asked from has closed, must not open.
  const passageRequest = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshState = useCallback(async () => {
    const res = await fetch(`/api/w/${state.workspace.id}/state`).catch(() => null);
    if (!res?.ok) return;
    const fresh = (await res.json()) as WorkspaceState;
    setWorkingSet(fresh.workingSet);
    setBudget(fresh.budget);
    setRecentOps(fresh.recentOps);
    setNow(fresh.now);
    setMemorySteps(fresh.memorySteps);
  }, [state.workspace.id]);

  // An extra under each answer: if it fails, the page simply does without it.
  const loadQuotes = useCallback(
    () =>
      fetch(`/api/w/${state.workspace.id}/quotes`)
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { quotes: Record<string, QuoteCheck[]> } | null) => {
          if (body) setQuotes(body.quotes);
        })
        .catch(() => undefined),
    [state.workspace.id],
  );

  const hasMessages = state.messages.length > 0;
  useEffect(() => {
    if (hasMessages) void loadQuotes();
  }, [hasMessages, loadQuotes]);

  /**
   * §11 step 2: the panel animates while the answer streams. memory_op
   * frames arrive in a burst before the first answer_delta; a short debounce
   * coalesces them into one working-set refresh so cards unfold/condense
   * mid-stream instead of at turn end.
   */
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      void refreshState();
    }, 150);
  }, [refreshState]);

  const send = useCallback(
    async (
      text: string,
      opts: {
        /** The question is already on screen as this message. */
        userMsgId?: string;
        /** The reader approved a large load; continues the same turn. */
        approved?: { idempotencyKey: string; sequence: number };
      } = {},
    ) => {
      if (busy) return;
      setBusy(true);
      setReplayStep(null);
      setPendingInterrupt(null);
      const { approved } = opts;
      const idempotencyKey = approved?.idempotencyKey ?? crypto.randomUUID();
      const userMsgId = opts.userMsgId ?? `local-${Date.now()}`;
      const draftId = `draft-${Date.now()}`;
      const updateDraft = (change: (draft: ChatMessage) => ChatMessage) =>
        setMessages((prev) => prev.map((m) => (m.id === draftId ? change(m) : m)));
      const fail = (notice: string) =>
        updateDraft((m) => ({
          ...m,
          streaming: false,
          failure: { notice, question: text, userMsgId },
        }));

      setMessages((prev) => [
        ...prev,
        ...(opts.userMsgId
          ? []
          : [{ id: userMsgId, role: "user", content: text, provenance: [], streaming: false }]),
        { id: draftId, role: "assistant", content: "", provenance: [], streaming: true },
      ]);

      const applyFrame = (frame: TurnFrame) => {
        switch (frame.type) {
          case "interrupt":
            // H5 pause-and-ask: nothing was persisted. Drop the empty
            // draft and surface a confirm affordance referencing this
            // same question, which the user can approve or cancel.
            setStatusLine(null);
            setMessages((prev) => prev.filter((m) => m.id !== draftId));
            setPendingInterrupt({
              text,
              userMsgId,
              idempotencyKey,
              sequence: Number(frame.sequence ?? 0),
              label: String(frame.label ?? "a large load"),
              itemCount: Number(frame.itemCount ?? 1),
              incomingTokens: Number(frame.incomingTokens ?? 0),
            });
            break;
          case "status":
            setStatusLine(String(frame.message ?? ""));
            break;
          case "memory_op":
            setRecentOps((prev) =>
              [
                {
                  op: String(frame.op),
                  reason: String(frame.reason),
                  createdAt: new Date().toISOString(),
                },
                ...prev,
              ].slice(0, 6),
            );
            scheduleRefresh(); // cards unfold/condense while the answer streams
            break;
          case "answer_delta":
            setStatusLine(null);
            updateDraft((m) => ({ ...m, content: m.content + String(frame.text ?? "") }));
            break;
          case "done":
            // Replace the raw streamed accumulation with the server's
            // checked text: its citation markers are in one shape and name
            // only passages that were in memory.
            updateDraft((m) => ({
              ...m,
              id: String(frame.messageId ?? draftId),
              content: String(frame.content ?? m.content),
              provenance: (frame.provenance ?? []) as ChatMessage["provenance"],
              streaming: false,
            }));
            break;
          case "error":
            fail(String(frame.message ?? GENERIC_ANSWER_ERROR));
            break;
        }
      };

      try {
        const response = await fetch(`/api/w/${state.workspace.id}/messages`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": idempotencyKey,
          },
          body: JSON.stringify({ content: text, approveLargeLoads: approved !== undefined }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await followTurn({
          response,
          eventsUrl: (turnId, after) =>
            `/api/w/${state.workspace.id}/turns/${turnId}/events?after=${after}`,
          onFrame: applyFrame,
          onDisconnect: () => setStatusLine("The connection dropped. Waiting for the answer…"),
          after: approved?.sequence,
        });
      } catch {
        fail(GENERIC_ANSWER_ERROR);
      } finally {
        setStatusLine(null);
        setBusy(false);
        void refreshState();
        void loadQuotes();
      }
    },
    [busy, loadQuotes, refreshState, scheduleRefresh, state.workspace.id],
  );

  /** Ask again after a failure: a new turn, with the question kept in place. */
  const retry = useCallback(
    (failed: ChatMessage) => {
      if (busy || !failed.failure) return;
      setMessages((prev) => prev.filter((m) => m.id !== failed.id));
      void send(failed.failure.question, { userMsgId: failed.failure.userMsgId });
    },
    [busy, send],
  );

  /**
   * §13.3: clicking a provenance chip opens the passage and flashes its
   * parent card in the panel (when one of the citing cards is in memory).
   */
  const openChip = useCallback(
    async (passageId: string) => {
      const request = ++passageRequest.current;
      const res = await fetch(`/api/passages/${passageId}`).catch(() => null);
      if (!res?.ok) return;
      const detail = (await res.json()) as PassageDetail;
      if (request !== passageRequest.current) return;
      setOpenPassage(detail);
      const inMemory = workingSet.find(
        (i) =>
          (i.itemType === "card" && detail.cardIds.includes(i.itemId)) ||
          (i.itemType === "passage" && i.itemId === passageId),
      );
      if (inMemory) {
        setFlashItemId(inMemory.itemId);
        setTimeout(() => setFlashItemId(null), 1600);
      }
    },
    [workingSet],
  );

  const memoryOp = useCallback(
    async (op: "pin" | "unpin" | "evict" | "hydrate", itemType: string, itemId: string) => {
      setReplayStep(null);
      const res = await fetch(`/api/w/${state.workspace.id}/memory`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, itemType, itemId }),
      }).catch(() => null);
      if (!res?.ok) {
        setStatusLine(MEMORY_OP_FAILED);
        setTimeout(
          () => setStatusLine((line) => (line === MEMORY_OP_FAILED ? null : line)),
          5_000,
        );
      }
      void refreshState();
    },
    [refreshState, state.workspace.id],
  );

  const approveInterrupt = useCallback(() => {
    if (!pendingInterrupt) return;
    const { text, userMsgId, idempotencyKey, sequence } = pendingInterrupt;
    void send(text, { userMsgId, approved: { idempotencyKey, sequence } });
  }, [pendingInterrupt, send]);

  const cancelInterrupt = useCallback(() => {
    if (!pendingInterrupt) return;
    const userMsgId = pendingInterrupt.userMsgId;
    setMessages((prev) => prev.filter((m) => m.id !== userMsgId));
    setPendingInterrupt(null);
  }, [pendingInterrupt]);

  const stepByMessage = useMemo(() => matchSteps(memorySteps ?? [], messages), [memorySteps, messages]);

  /** Stepping in the panel brings the question to the top of the conversation. */
  const stepTo = (step: number | null) => {
    setReplayStep(step);
    const messageId = [...stepByMessage].find(([, index]) => index === step)?.[0];
    if (messageId) setScrollTarget({ messageId });
  };

  /** Closes that drawer only: settings that finish saving late must not close
   *  another one opened since. */
  const closeDrawer = (name: Drawer) => setDrawer((open) => (open === name ? null : open));

  const only = (name: Surface) =>
    surface === name ? "flex min-h-0 flex-1 lg:flex-none" : "hidden lg:flex";
  const tabs: Array<[Surface, React.ReactNode]> = [
    ["conversation", "Conversation"],
    [
      "memory",
      <>
        Memory <span className="font-mono text-verdigris">{memoryPercent(budget)}%</span>
      </>,
    ],
    ["shelf", "Shelf"],
  ];

  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      <nav
        aria-label="Workspace"
        className="flex shrink-0 items-center border-b border-structure-strong bg-paper-recessed px-2 lg:hidden"
      >
        <HomeMark collapsed />
        {tabs.map(([name, label]) => (
          <button
            key={name}
            type="button"
            aria-pressed={surface === name}
            onClick={() => setSurface(name)}
            className={`h-12 flex-1 border-b-2 text-[13px] font-medium ${
              surface === name ? "border-ink text-ink" : "border-transparent text-ink-muted"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
      {/* The status line belongs to the conversation; say this one here too. */}
      {surface !== "conversation" && statusLine === MEMORY_OP_FAILED && (
        <p role="status" className="bg-paper-recessed px-5 pt-3 text-[13px] text-ink lg:hidden">
          {statusLine}
        </p>
      )}
      <Shelf works={state.shelf} workLabel={workLabel} onOpenWork={setOpenWork} className={only("shelf")} />
      <Conversation
        promiseLine={state.workspace.promiseLine}
        starterPrompts={state.workspace.starterPrompts}
        messages={messages}
        quotes={quotes}
        ingestionDone={state.ingestion.done}
        statusLine={statusLine}
        busy={busy}
        onSend={(text) => void send(text)}
        onRetry={retry}
        pendingInterrupt={pendingInterrupt}
        onApproveInterrupt={approveInterrupt}
        onCancelInterrupt={cancelInterrupt}
        onChipClick={openChip}
        memorySteps={memorySteps}
        stepByMessage={stepByMessage}
        replayStep={replayStep}
        onShowStep={(step) => {
          setReplayStep(step);
          setSurface("memory");
        }}
        scrollTarget={scrollTarget}
        className={surface === "conversation" ? "flex" : "hidden lg:flex"}
      />
      <MemoryPanel
        cards={workingSet.map((i) => ({
          id: i.itemId,
          itemType: i.itemType,
          title: i.title,
          state: i.state as "hydrated" | "compressed",
          pinned: i.pinned,
          inContextCount: i.inContextCount,
          linkedCount: i.linkedCount,
          tokenCost: i.tokenCost,
        }))}
        budget={budget}
        recentOps={recentOps}
        steps={memorySteps}
        replayStep={replayStep}
        onReplayStep={stepTo}
        busy={busy}
        now={now}
        onOp={memoryOp}
        onOpenSettings={() => setDrawer("settings")}
        onOpenTimeline={() => setDrawer("activity")}
        onOpenLibrary={() => setDrawer("library")}
        flashItemId={flashItemId}
        className={only("memory")}
      />
      {drawer === "library" && (
        <div className="fixed top-0 right-0 z-20 h-dvh w-full max-w-[420px] border-l border-structure-strong shadow-xl">
          <ConceptLibrary
            workspaceId={state.workspace.id}
            workingSet={workingSet}
            onClose={() => {
              passageRequest.current++;
              closeDrawer("library");
            }}
            onOp={memoryOp}
            onOpenPassage={openChip}
          />
        </div>
      )}
      {drawer === "settings" && (
        <SettingsDrawerHost
          workspaceId={state.workspace.id}
          settings={settings}
          onClose={() => closeDrawer("settings")}
          onSaved={(s) => {
            setSettings(s);
            setBudget((b) => ({ ...b, total: s.tokenBudget }));
          }}
        />
      )}
      {drawer === "activity" && (
        <div className="fixed top-0 right-0 z-20 h-dvh w-full max-w-[340px] border-l border-structure-strong">
          <ActivityTimeline
            workspaceId={state.workspace.id}
            onClose={() => closeDrawer("activity")}
          />
        </div>
      )}
      {openWork && (
        <WorkOverlay
          workId={openWork.id}
          title={openWork.title}
          author={openWork.author}
          onClose={() => {
            passageRequest.current++;
            setOpenWork(null);
          }}
          onOpenPassage={openChip}
        />
      )}
      {openPassage && (
        <PassageOverlay passage={openPassage} onClose={() => setOpenPassage(null)} />
      )}
    </div>
  );
}

/**
 * The drawer overlays the memory panel; it's rendered as a fixed panel on the
 * right so it sits above the panel column without needing to thread props
 * through MemoryPanel's internals.
 */
function SettingsDrawerHost({
  workspaceId,
  settings,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  settings: WorkspaceSettings;
  onClose: () => void;
  onSaved: (s: WorkspaceSettings) => void;
}) {
  return (
    <div className="fixed top-0 right-0 z-20 h-dvh w-full max-w-[340px] border-l border-structure-strong">
      <SettingsDrawer
        workspaceId={workspaceId}
        settings={settings}
        onClose={onClose}
        onSaved={onSaved}
      />
    </div>
  );
}
