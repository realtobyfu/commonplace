import { describe, expect, it, vi } from "vitest";
import { followTurn, TurnLostError, type TurnFrame } from "./turnStream";

const text = (...frames: TurnFrame[]) =>
  frames.map((frame) => `id: ${frame.sequence}\ndata: ${JSON.stringify(frame)}\n\n`).join("");
const delta = (sequence: number) => ({ type: "answer_delta", sequence, text: `${sequence}` });
const done = (sequence: number) => ({ type: "done", sequence });

/** A response that sends some text and then ends, or breaks. */
function response(body: string, breaks = false) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      if (!breaks) controller.close();
    },
    pull(controller) {
      if (breaks) controller.error(new Error("network"));
    },
  });
  return new Response(stream, { headers: { "x-conversation-turn-id": "turn-1" } });
}

async function follow(live: Response, stored: string[], after?: number) {
  const seen: TurnFrame[] = [];
  const urls: string[] = [];
  const onDisconnect = vi.fn();
  const outcome = await followTurn({
    response: live,
    eventsUrl: (turnId, from) => `${turnId}?after=${from}`,
    onFrame: (frame) => void seen.push(frame),
    onDisconnect,
    after,
    fetchEvents: async (url) => {
      urls.push(url);
      return new Response(stored.shift() ?? "");
    },
    sleep: async () => undefined,
  }).catch((err: unknown) => err);
  return { sequences: seen.map((frame) => frame.sequence), urls, onDisconnect, outcome };
}

describe("followTurn", () => {
  it("reads a live turn to its end without asking for stored frames", async () => {
    const result = await follow(response(text(delta(1), delta(2), done(3))), []);
    expect(result.sequences).toEqual([1, 2, 3]);
    expect(result.urls).toEqual([]);
    expect(result.onDisconnect).not.toHaveBeenCalled();
  });

  it.each([false, true])("fetches the rest when the stream stops (broken: %s)", async (breaks) => {
    const live = response(text(delta(1), delta(2)), breaks);
    const result = await follow(live, ["", text(delta(2), delta(3)), text(done(4))]);
    expect(result.sequences).toEqual([1, 2, 3, 4]);
    expect(result.urls).toEqual(["turn-1?after=2", "turn-1?after=2", "turn-1?after=3"]);
    expect(result.onDisconnect).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBeUndefined();
  });

  it("does not replay an interrupt that was already answered", async () => {
    const stored = text({ type: "interrupt", sequence: 2 }, delta(3), done(4));
    expect((await follow(response(""), [stored], 2)).sequences).toEqual([3, 4]);
  });

  it("gives up after two minutes", async () => {
    const result = await follow(response(text(delta(1))), []);
    expect(result.outcome).toBeInstanceOf(TurnLostError);
    expect(result.urls).toHaveLength(80);
  });
});
