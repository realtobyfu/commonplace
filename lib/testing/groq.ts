import { vi } from "vitest";

/** What the app sent to the model, as the stub received it. */
export interface GroqRequest {
  stream?: boolean;
  messages: Array<{ role: string; content: string }>;
}

export const encodeFrame = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

/** SSE text for an answer that ends normally, with usage in the last frame. */
export function answerStream(...deltas: string[]): string {
  return [
    ...deltas.map((content) => encodeFrame({ choices: [{ delta: { content } }] })),
    encodeFrame({ choices: [{ delta: {}, finish_reason: "stop" }] }),
    encodeFrame({ choices: [], x_groq: { usage: { prompt_tokens: 100, completion_tokens: 20 } } }),
    "data: [DONE]\n\n",
  ].join("");
}

/**
 * Replaces fetch: embeddings are unreachable, as on the hosted demo, and the
 * model answers from the handlers. Nothing leaves the process.
 */
export function stubGroq(handlers: {
  /** Raw text of the router's reply, or a thrown error for an outage. */
  router: (request: GroqRequest) => string | Promise<string>;
  /** Raw SSE body of the synthesis reply. */
  synthesis: (request: GroqRequest) => BodyInit | Promise<BodyInit>;
}): GroqRequest[] {
  const requests: GroqRequest[] = [];
  vi.stubEnv("GROQ_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
    if (!String(url).startsWith("https://api.groq.com/")) throw new Error("offline");
    const request = JSON.parse(String(init?.body)) as GroqRequest;
    requests.push(request);
    if (request.stream) return new Response(await handlers.synthesis(request));
    return Response.json({
      choices: [{ message: { content: await handlers.router(request) } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  });
  return requests;
}
