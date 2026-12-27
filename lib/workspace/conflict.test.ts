import { describe, expect, it, vi } from "vitest";
import { retryOnConflict, WorkingMemoryConflictError } from "./conflict";

describe("retryOnConflict", () => {
  it("tries again after a conflict", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new WorkingMemoryConflictError())
      .mockResolvedValue("saved");
    await expect(retryOnConflict(fn)).resolves.toBe("saved");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after the last attempt", async () => {
    const fn = vi.fn(() => Promise.reject(new WorkingMemoryConflictError()));
    await expect(retryOnConflict(fn)).rejects.toBeInstanceOf(WorkingMemoryConflictError);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("passes other errors through at once", async () => {
    const fn = vi.fn(() => Promise.reject(new Error("connection lost")));
    await expect(retryOnConflict(fn)).rejects.toThrow("connection lost");
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
