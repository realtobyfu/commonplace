import { itemKey, type ItemState, type ItemType, type MemoryOpKind } from "@/lib/memory/types";

/**
 * Memory question by question, rebuilt from the activity log. The log holds
 * every op but no snapshots, so the past is replayed. If the replay does not
 * end at the working set that is stored now, the log is incomplete and no
 * history is shown. Pure: no database, no clock.
 */

export interface MemoryStepItem {
  itemType: ItemType;
  itemId: string;
  state: ItemState;
  pinned: boolean;
  /** Net difference from the step before; null when there is none. */
  change: "loaded" | "compressed" | null;
  /** The reader, not the model, made that change. */
  byReader: boolean;
}

export interface MemoryStep {
  questionId: string;
  question: string;
  items: MemoryStepItem[];
  /** What happened since the answer before this one, in order. */
  changes: Array<{ op: MemoryOpKind; reason: string }>;
}

interface ReplayMessage {
  id: string;
  role: string;
  content: string;
  createdAt: Date;
}

interface ReplayOp {
  op: MemoryOpKind;
  itemType: ItemType;
  itemId: string;
  actor: "agent" | "user";
  reason: string;
  createdAt: Date;
}

interface CurrentItem {
  itemType: ItemType;
  itemId: string;
  state: ItemState;
  pinned: boolean;
}

type Held = Omit<MemoryStepItem, "change" | "byReader">;

const OP_ORDER: MemoryOpKind[] = ["hydrate", "evict", "pin", "unpin"];

/** Ops written in one transaction share a timestamp, so time alone would
 *  leave their order to the database. */
function compareOps(a: ReplayOp, b: ReplayOp): number {
  const [keyA, keyB] = [itemKey(a), itemKey(b)];
  return (
    a.createdAt.getTime() - b.createdAt.getTime() ||
    OP_ORDER.indexOf(a.op) - OP_ORDER.indexOf(b.op) ||
    (keyA < keyB ? -1 : keyA > keyB ? 1 : 0)
  );
}

/** Apply one op. An item exists only once it has been hydrated. */
function applyOp(memory: Map<string, Held>, op: ReplayOp): void {
  const key = itemKey(op);
  const held = memory.get(key);
  if (op.op === "hydrate") {
    memory.set(key, {
      itemType: op.itemType,
      itemId: op.itemId,
      pinned: held?.pinned ?? false,
      state: "hydrated",
    });
  } else if (held) {
    memory.set(
      key,
      op.op === "evict" ? { ...held, state: "compressed" } : { ...held, pinned: op.op === "pin" },
    );
  }
}

function sameMemory(memory: Map<string, Held>, current: CurrentItem[]): boolean {
  return (
    memory.size === current.length &&
    current.every((item) => {
      const held = memory.get(itemKey(item));
      return held?.state === item.state && held.pinned === item.pinned;
    })
  );
}

/** Whether an op happened by the time the question at `index` was answered. */
function cutOff(messages: ReplayMessage[], index: number): (op: ReplayOp) => boolean {
  const next = messages[index + 1];
  if (!next) return () => true;
  const end = next.createdAt.getTime();
  // No answer: the question's share ends where the next question starts.
  return next.role === "assistant"
    ? (op) => op.createdAt.getTime() <= end
    : (op) => op.createdAt.getTime() < end;
}

/**
 * One step per question: memory as it was for that question's answer. A change
 * the reader made between two questions belongs to the later one. One made
 * after the last answer belongs to no step, only to the present.
 */
export function buildMemorySteps(
  messages: ReplayMessage[],
  ops: ReplayOp[],
  currentSet: CurrentItem[],
): MemoryStep[] | null {
  const ordered = [...messages].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const log = [...ops].sort(compareOps);
  const memory = new Map<string, Held>();
  const steps: MemoryStep[] = [];
  let applied = 0;

  ordered.forEach((message, index) => {
    if (message.role !== "user") return;
    const before = new Map(memory);
    const isInStep = cutOff(ordered, index);
    const start = applied;
    for (let op = log[applied]; op && isInStep(op); op = log[applied]) {
      applyOp(memory, op);
      applied += 1;
    }
    const stepOps = log.slice(start, applied);
    steps.push({
      questionId: message.id,
      question: message.content,
      items: [...memory].map(([key, held]) => {
        const wasLoaded = before.get(key)?.state === "hydrated";
        const change =
          held.state === "hydrated"
            ? wasLoaded
              ? null
              : "loaded"
            : wasLoaded
              ? "compressed"
              : null;
        const cause = change === "loaded" ? "hydrate" : "evict";
        const last = stepOps.findLast((op) => op.op === cause && itemKey(op) === key);
        return { ...held, change, byReader: change !== null && last?.actor === "user" };
      }),
      changes: stepOps.map(({ op, reason }) => ({ op, reason })),
    });
  });

  if (steps.length === 0 || log.length === 0) return null;
  for (const op of log.slice(applied)) applyOp(memory, op);
  return sameMemory(memory, currentSet) ? steps : null;
}

/** "Memory: 2 loaded, 1 compressed", from the net changes of a step. */
export function describeStep(step: MemoryStep): string {
  const counts = (["loaded", "compressed"] as const)
    .map((change) => ({
      change,
      count: step.items.filter((item) => item.change === change).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ change, count }) => `${count} ${change}`);
  return `Memory: ${counts.join(", ") || "no change"}`;
}

/**
 * Which step belongs to which question on screen, by message id. A question
 * asked during this visit has a local id until a reload, so it is paired by its
 * text with the newest step that no other question on screen has. The newest,
 * because a retried question is stored once per try and shown once.
 */
export function matchSteps(
  steps: MemoryStep[],
  messages: Array<{ id: string; role: string; content: string }>,
): Map<string, number> {
  const questions = messages.filter((m) => m.role === "user");
  const matches = new Map<string, number>();
  const taken = new Set<number>();
  for (const { id } of questions) {
    const index = steps.findIndex((step) => step.questionId === id);
    if (index === -1) continue;
    matches.set(id, index);
    taken.add(index);
  }
  for (const { id, content } of [...questions].reverse()) {
    if (matches.has(id) || !id.startsWith("local-")) continue;
    const index = steps.findLastIndex((step, i) => !taken.has(i) && step.question === content);
    if (index === -1) continue;
    matches.set(id, index);
    taken.add(index);
  }
  return matches;
}

/** A question that the home page could send a visitor to. */
export interface ReplayCandidate {
  workspaceId: string;
  /** Milliseconds, when the conversation was started. */
  workspaceCreatedAt: number;
  /** 1-based among the conversation's questions, as in buildMemorySteps. */
  questionNumber: number;
  question: string;
  questionCount: number;
  /** Stored citations on the answer that directly follows. */
  citations: number;
  /** Items the model compressed between the question and its answer. */
  compressions: number;
}

/**
 * The question that shows the most: its answer cites passages, and the model
 * let something go to make room for it. Stored citations stand in for how good
 * the answer is.
 */
export function pickReplay(candidates: ReplayCandidate[]): ReplayCandidate | null {
  return (
    candidates
      .filter((c) => c.questionCount >= 2 && c.compressions > 0 && c.citations > 0)
      .sort(
        (a, b) =>
          b.citations - a.citations ||
          b.compressions - a.compressions ||
          b.workspaceCreatedAt - a.workspaceCreatedAt ||
          b.questionNumber - a.questionNumber,
      )[0] ?? null
  );
}

/**
 * The step that `?replay=N` asks for, as an index. N counts from 1, and a number
 * past the last question means the last one. Null is the present.
 */
export function replayStart(
  param: string | string[] | undefined,
  stepCount: number,
): number | null {
  if (typeof param !== "string" || !/^\d+$/.test(param)) return null;
  const number = Number(param);
  return number >= 1 && stepCount >= 1 ? Math.min(number, stepCount) - 1 : null;
}
