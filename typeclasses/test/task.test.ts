import { describe, expect, it } from "vitest";
import { from_nullable_task } from "../src/task.ts";

describe("from_nullable_task", () => {
  it("defers work and wraps a resolved value in Just", async () => {
    let started = false;
    const task = from_nullable_task(async () => {
      started = true;
      return "credential";
    });

    expect(started).toBe(false);

    const result = await task.value()();

    expect(result.value()).toEqual(["Just", "credential"]);
    expect(started).toBe(true);
  });

  it("wraps a nullable boundary result in Nothing", async () => {
    const task = from_nullable_task(async () => null);
    const result = await task.value()();

    expect(result.value()).toEqual(["Nothing"]);
  });
});
