import { describe, expect, it } from "vitest";
import { EmptyAnswerError, SpendCapError, StreamInterruptedError } from "@/lib/llm/errors";
import { readerError } from "./readerError";

describe("readerError", () => {
  it("has a sentence for each known failure", () => {
    expect(readerError(new SpendCapError(25, 25))).toContain("spending limit");
    expect(readerError(new EmptyAnswerError())).toContain("stopped before finishing");
    expect(readerError(new StreamInterruptedError())).toContain("stopped before finishing");
  });

  it.each([
    new Error("GROQ_API_KEY is not set"),
    new Error("Groq 401: {\"error\":\"invalid key gsk_123\"}"),
    new SpendCapError(25.31, 25),
    new StreamInterruptedError("Provider error: org_123 over quota"),
    "connect ECONNREFUSED 10.0.0.4:5432",
    undefined,
  ])("never repeats the original: %s", (err) => {
    const shown = readerError(err);
    const raw = err instanceof Error ? err.message : String(err);
    expect(shown).not.toContain(raw);
    expect(shown).not.toMatch(/GROQ|gsk_|org_|MAX_SPEND|\d/);
  });
});
