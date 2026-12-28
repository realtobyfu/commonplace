import { describe, expect, it } from "vitest";
import { MAX_QUESTION_CHARS } from "./limits";
import {
  isUuid,
  memoryBody,
  messageBody,
  readBody,
  rejectBadId,
  settingsBody,
} from "./validation";

const ID = "473e3a15-cfaa-4560-9fde-40f36274bbec";
const request = (body: string) => new Request("http://test/", { method: "POST", body });
const post = (body: unknown) => request(JSON.stringify(body));

async function errorOf(response: Response | undefined | null) {
  expect(response?.status).toBe(400);
  return ((await response!.json()) as { error: string }).error;
}

describe("ids", () => {
  it("accepts a uuid and nothing else", () => {
    expect(isUuid(ID)).toBe(true);
    expect(isUuid(ID.toUpperCase())).toBe(true);
    for (const bad of ["nope", "", `${ID} `, `${ID}0`, null, 7]) expect(isUuid(bad)).toBe(false);
    expect(rejectBadId("workspace", ID)).toBeNull();
  });

  it("answers 400 to a bad one", async () => {
    expect(await errorOf(rejectBadId("workspace", "nope"))).toBe("Invalid workspace id");
  });
});

describe("bodies", () => {
  it.each(["null", "[]", '"text"', "7", "", "{broken"])("rejects %j", async (body) => {
    expect(await errorOf((await readBody(request(body), messageBody)).error)).toBe(
      "Expected a JSON object",
    );
  });

  it("trims a question and limits its length", async () => {
    const longest = "a".repeat(MAX_QUESTION_CHARS);
    expect((await readBody(post({ content: ` ${longest} ` }), messageBody)).data?.content).toBe(
      longest,
    );
    const errors = await Promise.all(
      [`${longest}a`, "   ", 7, undefined].map(async (content) =>
        errorOf((await readBody(post({ content }), messageBody)).error),
      ),
    );
    expect(errors).toEqual([
      "A question can have at most 2000 characters",
      "Empty message",
      "content must be text",
      "content must be text",
    ]);
  });

  it("checks memory ops and settings", async () => {
    const op = { op: "pin", itemType: "card", itemId: ID };
    expect((await readBody(post(op), memoryBody)).data).toEqual(op);
    for (const bad of [{ ...op, op: "drop" }, { ...op, itemType: "x" }, { ...op, itemId: "x" }]) {
      await errorOf((await readBody(post(bad), memoryBody)).error);
    }
    expect((await readBody(post({ tokenBudget: 9_000 }), settingsBody)).data).toEqual({
      tokenBudget: 9_000,
    });
    expect(await errorOf((await readBody(post({ tokenBudget: "x" }), settingsBody)).error)).toBe(
      "Settings must be numbers",
    );
  });
});
