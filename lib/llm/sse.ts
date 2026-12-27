/**
 * Reads the model's streamed reply: OpenAI-style SSE, one JSON object per
 * `data:` line. Network chunks can split a line anywhere, so text is held
 * until its line is complete.
 */

interface Usage {
  inputTokens: number;
  outputTokens: number;
}

interface Frame {
  choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } };
  error?: { message?: string };
}

export class CompletionStream {
  usage: Usage | null = null;
  finishReason: string | null = null;
  sawDone = false;
  /** An error the provider reported inside the stream. */
  error: string | null = null;
  private rest = "";

  /** Feed raw text; returns the pieces of the answer it completed. */
  push(text: string): string[] {
    const lines = (this.rest + text).split("\n");
    this.rest = lines.pop() ?? "";
    return lines.flatMap((line) => this.readLine(line));
  }

  /** Call once the stream closes: the last line may lack its newline. */
  end(): string[] {
    const line = this.rest;
    this.rest = "";
    return this.readLine(line);
  }

  private readLine(line: string): string[] {
    if (!line.startsWith("data:")) return [];
    const data = line.slice("data:".length).trim();
    if (data === "[DONE]") {
      this.sawDone = true;
      return [];
    }
    let frame: Frame;
    try {
      frame = JSON.parse(data) as Frame;
    } catch {
      return []; // cut off mid-line; the missing finish reason reports it
    }
    if (frame.error) this.error = frame.error.message ?? "unknown";
    const usage = frame.usage ?? frame.x_groq?.usage;
    if (usage) {
      this.usage = {
        inputTokens: usage.prompt_tokens ?? 0,
        outputTokens: usage.completion_tokens ?? 0,
      };
    }
    const choice = frame.choices?.[0];
    if (choice?.finish_reason) this.finishReason = choice.finish_reason;
    return choice?.delta?.content ? [choice.delta.content] : [];
  }
}
