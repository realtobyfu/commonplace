import { describe, expect, it } from "vitest";
import {
  buildMemorySteps,
  describeStep,
  matchSteps,
  pickReplay,
  replayStart,
  type MemoryStep,
  type ReplayCandidate,
} from "./memoryReplay";

type Op = Parameters<typeof buildMemorySteps>[1][number];
type Message = Parameters<typeof buildMemorySteps>[0][number];
type Current = Parameters<typeof buildMemorySteps>[2];

const at = (seconds: number) => new Date(Date.UTC(2026, 0, 1) + seconds * 1000);
const question = (id: string, seconds: number, content = `${id}?`): Message => ({
  id,
  role: "user",
  content,
  createdAt: at(seconds),
});
const answer = (seconds: number): Message => ({
  id: `answer-${seconds}`,
  role: "assistant",
  content: "An answer.",
  createdAt: at(seconds),
});
const op = (
  seconds: number,
  kind: Op["op"],
  itemId: string,
  actor: Op["actor"] = "agent",
): Op => ({
  op: kind,
  itemType: "card",
  itemId,
  actor,
  reason: `${kind} ${itemId}`,
  createdAt: at(seconds),
});
/** Written as "a", "a compressed", "a pinned", "a compressed pinned". */
const current = (...items: string[]): Current =>
  items.map((item) => ({
    itemType: "card",
    itemId: item.split(" ")[0]!,
    state: item.includes("compressed") ? "compressed" : "hydrated",
    pinned: item.includes("pinned"),
  }));
/** The same form for a step's items, with a change marked "+" or "-". */
const show = (step: MemoryStep | undefined) =>
  step?.items.map(
    (item) =>
      item.itemId +
      (item.state === "compressed" ? " compressed" : "") +
      (item.pinned ? " pinned" : "") +
      (item.change === "loaded" ? " +" : item.change === "compressed" ? " -" : "") +
      (item.byReader ? " by reader" : ""),
  );

describe("buildMemorySteps", () => {
  const messages = [
    question("q1", 0),
    answer(10),
    question("q2", 20),
    answer(30),
    question("q3", 40),
    answer(50),
    question("q4", 60),
    answer(70),
  ];
  const ops = [
    op(1, "hydrate", "republic"),
    op(2, "hydrate", "critique"),
    op(3, "hydrate", "world"),
    op(15, "evict", "republic", "user"),
    op(21, "hydrate", "thing"),
    op(22, "evict", "world"),
    op(23, "evict", "critique"),
    op(41, "hydrate", "justice"),
    op(42, "hydrate", "republic"),
    op(43, "evict", "thing"),
    op(61, "hydrate", "will"),
    op(62, "hydrate", "world"),
    op(63, "evict", "justice"),
    op(64, "evict", "republic"),
  ];
  const now = current(
    "will",
    "world",
    "republic compressed",
    "critique compressed",
    "thing compressed",
    "justice compressed",
  );

  it("shows memory as it was for each of four questions", () => {
    const steps = buildMemorySteps(messages, ops, now);
    expect(steps?.map((step) => step.questionId)).toEqual(["q1", "q2", "q3", "q4"]);
    expect(steps?.map(show)).toEqual([
      ["republic +", "critique +", "world +"],
      ["republic compressed - by reader", "critique compressed -", "world compressed -", "thing +"],
      [
        "republic +",
        "critique compressed",
        "world compressed",
        "thing compressed -",
        "justice +",
      ],
      [
        "republic compressed -",
        "critique compressed",
        "world +",
        "thing compressed",
        "justice compressed -",
        "will +",
      ],
    ]);
    expect(steps?.map(describeStep)).toEqual([
      "Memory: 3 loaded",
      "Memory: 1 loaded, 3 compressed",
      "Memory: 2 loaded, 1 compressed",
      "Memory: 2 loaded, 2 compressed",
    ]);
  });

  it("gives a reader's change between two questions to the later one", () => {
    const steps = buildMemorySteps(messages, ops, now);
    expect(steps?.[0]?.changes).toHaveLength(3);
    expect(steps?.[1]?.changes.map((change) => change.reason)).toEqual([
      "evict republic",
      "hydrate thing",
      "evict world",
      "evict critique",
    ]);
  });

  it("leaves a change after the last answer to the present", () => {
    const steps = buildMemorySteps(
      [question("q1", 0), answer(10)],
      [op(1, "hydrate", "a"), op(11, "evict", "a", "user")],
      current("a compressed"),
    );
    expect(steps?.map(show)).toEqual([["a +"]]);
    expect(steps?.[0]?.changes).toHaveLength(1);
  });

  it("does not depend on the order of rows with one timestamp", () => {
    const together = [
      op(1, "evict", "a"),
      op(1, "pin", "b", "user"),
      op(1, "hydrate", "b"),
      op(1, "hydrate", "a"),
    ];
    const run = (rows: Op[]) =>
      buildMemorySteps([question("q1", 0), answer(10)], rows, current("a compressed", "b pinned"));
    const steps = run(together);
    expect(steps?.map(show)).toEqual([["a compressed", "b pinned +"]]);
    expect(steps?.[0]?.changes.map((change) => change.reason)).toEqual([
      "hydrate a",
      "hydrate b",
      "evict a",
      "pin b",
    ]);
    expect(run([...together].reverse())).toEqual(steps);
  });

  it("ends an unanswered question where the next one starts", () => {
    const steps = buildMemorySteps(
      [question("q1", 0), question("q2", 20), answer(30), question("q3", 40)],
      [op(1, "hydrate", "a"), op(20, "hydrate", "b"), op(41, "hydrate", "c")],
      current("a", "b", "c"),
    );
    expect(steps?.map(show)).toEqual([["a +"], ["a", "b +"], ["a", "b", "c +"]]);
  });

  it("keeps the same question asked twice apart", () => {
    const steps = buildMemorySteps(
      [question("q1", 0, "Why?"), answer(10), question("q2", 20, "Why?"), answer(30)],
      [op(1, "hydrate", "a"), op(21, "hydrate", "b")],
      current("a", "b"),
    );
    expect(steps?.map((step) => [step.questionId, step.question])).toEqual([
      ["q1", "Why?"],
      ["q2", "Why?"],
    ]);
    expect(steps?.map(describeStep)).toEqual(["Memory: 1 loaded", "Memory: 1 loaded"]);
  });

  it("follows pins, which are not a change of what is loaded", () => {
    const steps = buildMemorySteps(
      [question("q1", 0), answer(10), question("q2", 20), answer(30), question("q3", 40), answer(50)],
      [op(1, "hydrate", "a"), op(11, "pin", "a", "user"), op(31, "unpin", "a", "user")],
      current("a"),
    );
    expect(steps?.map(show)).toEqual([["a +"], ["a pinned"], ["a"]]);
    expect(describeStep(steps![1]!)).toBe("Memory: no change");
  });

  it.each([
    ["a state differs", current("a compressed")],
    ["a pin differs", current("a pinned")],
    ["an item is missing from the log", current("a", "b")],
    ["an item is missing from memory", []],
    ["another item is there", current("b")],
  ])("shows no history when %s", (_name, set) => {
    expect(
      buildMemorySteps([question("q1", 0), answer(10)], [op(1, "hydrate", "a")], set),
    ).toBeNull();
  });

  it("shows no history without questions or without ops", () => {
    expect(buildMemorySteps([], [op(1, "hydrate", "a")], current("a"))).toBeNull();
    expect(buildMemorySteps([question("q1", 0), answer(10)], [], [])).toBeNull();
  });
});

describe("matchSteps", () => {
  const step = (questionId: string, text: string): MemoryStep => ({
    questionId,
    question: text,
    items: [],
    changes: [],
  });
  const shown = (id: string, content: string) => ({ id, role: "user", content });

  it("matches stored questions by id and new ones by text", () => {
    expect([
      ...matchSteps(
        [step("s1", "Why?"), step("s2", "How?"), step("s3", "Why?")],
        [shown("s1", "Why?"), shown("s2", "How?"), shown("local-1", "Why?")],
      ),
    ]).toEqual([
      ["s1", 0],
      ["s2", 1],
      ["local-1", 2],
    ]);
  });

  it("takes the last try of a retried question", () => {
    const steps = [step("s1", "Why?"), step("s2", "Why?")];
    expect(matchSteps(steps, [shown("local-1", "Why?")]).get("local-1")).toBe(1);
  });

  it("keeps two new questions with the same text in order", () => {
    const steps = [step("s1", "Why?"), step("s2", "Why?")];
    const matches = matchSteps(steps, [shown("local-1", "Why?"), shown("local-2", "Why?")]);
    expect([matches.get("local-1"), matches.get("local-2")]).toEqual([0, 1]);
  });

  it("leaves out a question that has no step yet", () => {
    const messages = [shown("s1", "Why?"), shown("local-1", "Why?")];
    expect([...matchSteps([step("s1", "Why?")], messages).keys()]).toEqual(["s1"]);
  });
});

describe("pickReplay", () => {
  const candidate = (overrides: Partial<ReplayCandidate> = {}): ReplayCandidate => ({
    workspaceId: "a",
    workspaceCreatedAt: 1,
    questionNumber: 1,
    question: "Why?",
    questionCount: 4,
    citations: 1,
    compressions: 1,
    ...overrides,
  });

  it.each<[string, Partial<ReplayCandidate>, Partial<ReplayCandidate>]>([
    ["citations over compressions", { citations: 3 }, { citations: 2, compressions: 9 }],
    ["then compressions", { compressions: 2 }, { workspaceCreatedAt: 5 }],
    ["then the newest conversation", { workspaceCreatedAt: 2 }, { questionNumber: 3 }],
    ["then the later question", { questionNumber: 2 }, {}],
  ])("prefers %s", (_name, better, worse) => {
    const [best, other] = [candidate(better), candidate(worse)];
    expect(pickReplay([best, other])).toBe(best);
    expect(pickReplay([other, best])).toBe(best);
  });

  it("takes only a cited answer with a compression, in a conversation", () => {
    expect(pickReplay([])).toBeNull();
    expect(
      pickReplay([
        candidate({ citations: 0, compressions: 9 }),
        candidate({ citations: 9, compressions: 0 }),
        candidate({ citations: 9, compressions: 9, questionCount: 1 }),
      ]),
    ).toBeNull();
  });
});

describe("replayStart", () => {
  it.each([
    ["1", 0],
    ["3", 2],
    ["99", 3],
    ["0", null],
    ["-1", null],
    ["2.5", null],
    ["abc", null],
    ["", null],
    [["1", "2"], null],
    [undefined, null],
  ])("reads %j as step %j of four", (param, step) => {
    expect(replayStart(param, 4)).toBe(step);
  });

  it("opens the present when there are no steps", () => {
    expect(replayStart("1", 0)).toBeNull();
  });
});
