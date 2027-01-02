import { describe, expect, it } from "vitest";
import { formatDuration, formatTimingSummary, StageTimer } from "../packages/cli/src/timings.js";

describe("build timings", () => {
  it("formats durations with appropriate precision", () => {
    expect(formatDuration(12)).toBe("12ms");
    expect(formatDuration(1234)).toBe("1.23s");
    expect(formatDuration(12_345)).toBe("12.3s");
  });

  it("records named stages in order", async () => {
    const timer = new StageTimer();
    await timer.measure("first", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
    });
    timer.start("second");
    timer.end("second");

    expect(timer.getEntries().map((entry) => entry.label)).toEqual(["first", "second"]);
    expect(timer.getEntries()[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("can be disabled and formats a total row", () => {
    const timer = new StageTimer(false);
    timer.start("ignored");
    timer.end("ignored");
    expect(timer.getEntries()).toEqual([]);

    const summary = formatTimingSummary(
      [
        { label: "configuration", durationMs: 4 },
        { label: "Rspress build", durationMs: 1520 },
      ],
      1530,
    );
    expect(summary).toContain("Timing summary:");
    expect(summary).toContain("configuration");
    expect(summary).toContain("4ms");
    expect(summary).toContain("Rspress build");
    expect(summary).toContain("1.52s");
    expect(summary).toContain("Total");
    expect(summary).toContain("1.53s");
  });
});
