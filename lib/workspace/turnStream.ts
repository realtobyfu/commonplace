/**
 * The browser's side of a turn. The server finishes a turn whether or not the
 * reader stays connected, and keeps its frames. So when the stream drops, the
 * rest of the answer can be fetched instead of being given up as lost.
 */

export interface TurnFrame {
  type: string;
  sequence?: number;
  [key: string]: unknown;
}

const TERMINAL_TYPES = new Set(["done", "error", "interrupt"]);
const POLL_INTERVAL_MS = 1_500;
const POLL_LIMIT_MS = 120_000;

export function parseFrames(buffer: string): { frames: TurnFrame[]; rest: string } {
  const frames: TurnFrame[] = [];
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    const dataLine = part.split("\n").find((line) => line.startsWith("data:"));
    if (!dataLine) continue;
    try {
      frames.push(JSON.parse(dataLine.slice(5).trim()) as TurnFrame);
    } catch {
      // not a frame of ours — ignore
    }
  }
  return { frames, rest };
}

export class TurnLostError extends Error {}

/**
 * Hand every frame of a turn to `onFrame`, once and in order, until the turn
 * ends. Reads the live response first, then the stored frames.
 */
export async function followTurn(input: {
  response: Response;
  /** Stored frames after a sequence number: /api/w/:id/turns/:turnId/events */
  eventsUrl: (turnId: string, after: number) => string;
  onFrame: (frame: TurnFrame) => void;
  onDisconnect?: () => void;
  /** Frames up to this number are already on screen. */
  after?: number;
  fetchEvents?: (url: string) => Promise<Response>;
  sleep?: (ms: number) => Promise<void>;
}): Promise<void> {
  const {
    response,
    eventsUrl,
    onFrame,
    onDisconnect,
    fetchEvents = (url) => fetch(url),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = input;
  let seen = input.after ?? 0;
  let ended = false;
  const apply = (frames: TurnFrame[]) => {
    for (const frame of frames) {
      if (ended) return;
      if (typeof frame.sequence === "number") {
        if (frame.sequence <= seen) continue;
        seen = frame.sequence;
      }
      ended = TERMINAL_TYPES.has(frame.type);
      onFrame(frame);
    }
  };

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (reader && !ended) {
    const chunk = await reader.read().catch(() => null);
    if (!chunk || chunk.done) break;
    const { frames, rest } = parseFrames(buffer + decoder.decode(chunk.value, { stream: true }));
    buffer = rest;
    apply(frames);
  }
  if (ended) return;

  const turnId = response.headers.get("x-conversation-turn-id");
  if (!turnId) throw new TurnLostError();
  onDisconnect?.();
  for (let waited = 0; waited < POLL_LIMIT_MS; waited += POLL_INTERVAL_MS) {
    await sleep(POLL_INTERVAL_MS);
    const text = await fetchEvents(eventsUrl(turnId, seen))
      .then((res) => (res.ok ? res.text() : ""))
      .catch(() => "");
    apply(parseFrames(text).frames);
    if (ended) return;
  }
  throw new TurnLostError();
}
