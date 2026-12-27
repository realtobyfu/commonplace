import { EmptyAnswerError, SpendCapError, StreamInterruptedError } from "@/lib/llm/errors";

/**
 * What a reader is told when a turn fails. Raw errors can name keys, hosts and
 * queries, so they go to the server log and never to the page.
 */
export const GENERIC_ANSWER_ERROR =
  "Something went wrong while answering. Try the question again.";

export function readerError(err: unknown): string {
  if (err instanceof SpendCapError) {
    return (
      "This demo has reached its spending limit, so it cannot answer new questions for now. " +
      "Past conversations stay readable."
    );
  }
  if (err instanceof EmptyAnswerError || err instanceof StreamInterruptedError) {
    return "The model stopped before finishing. Try the question again.";
  }
  return GENERIC_ANSWER_ERROR;
}
