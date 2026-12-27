/** Failures the conversation loop has a specific sentence for (readerError.ts). */

export class SpendCapError extends Error {
  constructor(totalUsd: number, capUsd: number) {
    super(
      `Spend cap reached: $${totalUsd.toFixed(2)} of $${capUsd} — paid calls refused (MAX_SPEND_USD)`,
    );
    this.name = "SpendCapError";
  }
}

/** The stream closed before the model said it had finished. */
export class StreamInterruptedError extends Error {
  constructor(detail = "The model's stream ended early.") {
    super(detail);
    this.name = "StreamInterruptedError";
  }
}

/** The model finished without writing anything a reader could see. */
export class EmptyAnswerError extends Error {
  constructor() {
    super("The model returned an empty answer.");
    this.name = "EmptyAnswerError";
  }
}
