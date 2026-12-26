import { describe, expect, it, vi } from "vitest";
import { withSpinner } from "../packages/cli/src/spinner.js";

function createWriter() {
  const output: string[] = [];
  return { output, write: (text: string) => (output.push(text), true) };
}

describe("build spinner", () => {
  it("shows a completion state and returns the task result", async () => {
    const writer = createWriter();
    const result = await withSpinner(
      "Step 1/2: Building static site",
      async () => 42,
      true,
      writer,
    );

    expect(result).toBe(42);
    expect(writer.output.join("")).toContain("Step 1/2: Building static site");
    expect(writer.output.join("")).toContain("✔");
    expect(writer.output.join("")).toMatch(/\d+\.\d+s/);
  });

  it("shows a failure state and rethrows the original error", async () => {
    const writer = createWriter();
    const failure = new Error("Build failed");
    const task = vi.fn(async () => {
      throw failure;
    });

    await expect(withSpinner("Building static site", task, true, writer)).rejects.toBe(failure);
    expect(writer.output.join("")).toContain("✖");
  });

  it("does not write animation output when disabled", async () => {
    const writer = createWriter();
    const result = await withSpinner("Building static site", async () => "done", false, writer);

    expect(result).toBe("done");
    expect(writer.output).toEqual([]);
  });
});
