import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerStream, encodeFrame, stubGroq } from "@/lib/testing/groq";
import { recordCost } from "./cost";
import { EmptyAnswerError, StreamInterruptedError } from "./errors";
import { chatStream } from "./index";

vi.mock("./cost", () => ({
  assertUnderSpendCap: vi.fn(async () => undefined),
  recordCost: vi.fn(async () => undefined),
}));

const delta = (content: string) => encodeFrame({ choices: [{ delta: { content } }] });
const finish = (finish_reason: string) => encodeFrame({ choices: [{ delta: {}, finish_reason }] });

const unhandled = vi.fn();
beforeEach(() => void process.on("unhandledRejection", unhandled));
afterEach(async () => {
  await new Promise((resolve) => setImmediate(resolve));
  process.off("unhandledRejection", unhandled);
  expect(unhandled).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(recordCost).mockReset();
});

/** Read a stubbed stream; `error` is what reading it threw. */
async function read(body: string) {
  stubGroq({ router: () => "", synthesis: () => body });
  const stream = await chatStream("synthesis", { prompt: "What is duty?" });
  let text = "";
  let error: unknown;
  try {
    for await (const piece of stream.deltas) text += piece;
  } catch (err) {
    error = err;
  }
  return { text, error, result: stream.result };
}

describe("chatStream", () => {
  it("returns the text and the provider's own token counts", async () => {
    const { text, error, result } = await read(answerStream("Duty ", "is."));
    expect(error).toBeUndefined();
    expect(text).toBe("Duty is.");
    expect(await result).toMatchObject({
      text: "Duty is.",
      inputTokens: 100,
      outputTokens: 20,
      cutShort: false,
    });
  });

  it("reports a stream that stops early, and still records what it cost", async () => {
    const { text, error } = await read(delta("Duty is"));
    expect(text).toBe("Duty is");
    expect(error).toBeInstanceOf(StreamInterruptedError);
    const [entry] = vi.mocked(recordCost).mock.calls[0]!;
    expect(entry.inputTokens).toBeGreaterThan(0);
    expect(entry.outputTokens).toBeGreaterThan(0);
    expect(entry.costUsd).toBeGreaterThan(0);
  });

  it("rejects an answer with nothing in it", async () => {
    const { error } = await read(delta(" \n") + finish("stop"));
    expect(error).toBeInstanceOf(EmptyAnswerError);
    expect(recordCost).toHaveBeenCalledTimes(1);
  });

  it("keeps an answer that reached the length limit and says so", async () => {
    const { error, result } = await read(delta("Duty is") + finish("length"));
    expect(error).toBeUndefined();
    expect((await result).cutShort).toBe(true);
  });

  it("does not let a metering failure replace the outcome", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(recordCost).mockRejectedValue(new Error("database gone"));
    expect((await read(delta("Duty"))).error).toBeInstanceOf(StreamInterruptedError);
    expect((await read(answerStream("Duty."))).error).toBeUndefined();
  });

  it("records the cost when the caller stops reading", async () => {
    stubGroq({ router: () => "", synthesis: () => answerStream("Duty ", "is.") });
    const stream = await chatStream("synthesis", { prompt: "What is duty?" });
    for await (const piece of stream.deltas) {
      expect(piece).toBe("Duty ");
      break;
    }
    expect(recordCost).toHaveBeenCalledTimes(1);
    await expect(stream.result).rejects.toBeInstanceOf(StreamInterruptedError);
  });
});
