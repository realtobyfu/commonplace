import { describe, expect, it } from "vitest";
import { CompletionStream } from "./sse";

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const finish = (reason: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}\n\n`;

function read(chunks: string[]) {
  const stream = new CompletionStream();
  const text = [...chunks.flatMap((chunk) => stream.push(chunk)), ...stream.end()].join("");
  return { stream, text };
}

describe("CompletionStream", () => {
  it("reads events whatever the chunk boundaries are", () => {
    const raw = `${delta("Duty")}${delta(" is — necessity")}${finish("stop")}data: [DONE]\n\n`;
    for (const size of [1, 7, 40, raw.length]) {
      const chunks = raw.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!;
      const { stream, text } = read(chunks);
      expect(text).toBe("Duty is — necessity");
      expect(stream.finishReason).toBe("stop");
      expect(stream.sawDone).toBe(true);
    }
  });

  it("reads a last line that has no newline", () => {
    expect(read([delta("Duty"), finish("stop").trimEnd()]).stream.finishReason).toBe("stop");
  });

  it("shows an early end by the missing finish reason", () => {
    const { stream, text } = read([delta("Duty is"), 'data: {"choices":[{"del']);
    expect(text).toBe("Duty is");
    expect(stream.finishReason).toBeNull();
    expect(stream.sawDone).toBe(false);
  });

  it("reports an empty answer and one cut at the length limit", () => {
    expect(read([finish("stop")]).text).toBe("");
    expect(read([delta("Duty"), finish("length")]).stream.finishReason).toBe("length");
  });

  it("finds usage in either place, and an error sent inside the stream", () => {
    const usage = { prompt_tokens: 12, completion_tokens: 3 };
    const expected = { inputTokens: 12, outputTokens: 3 };
    const inGroq = { choices: [], x_groq: { usage } };
    expect(read([`data: ${JSON.stringify({ usage })}\n`]).stream.usage).toEqual(expected);
    expect(read([`data: ${JSON.stringify(inGroq)}\n`]).stream.usage).toEqual(expected);
    expect(read(['data: {"error":{"message":"overloaded"}}\n']).stream.error).toBe("overloaded");
  });
});
