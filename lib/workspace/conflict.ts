/** Another change to working memory was committed after this one read it. */
export class WorkingMemoryConflictError extends Error {
  constructor() {
    super("Working memory changed while this change was being planned.");
    this.name = "WorkingMemoryConflictError";
  }
}

/**
 * Run a read-plan-write step again when another change got in between. `fn`
 * must read the revision and the working set itself, so that each attempt
 * starts from the newer state.
 */
export async function retryOnConflict<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof WorkingMemoryConflictError) || attempt >= attempts) throw err;
    }
  }
}
