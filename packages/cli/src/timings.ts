import { performance } from "node:perf_hooks";

export interface TimingEntry {
  label: string;
  durationMs: number;
}

export class StageTimer {
  private readonly entries: TimingEntry[] = [];
  private readonly starts = new Map<string, number>();

  constructor(private readonly enabled = true) {}

  start(label: string): void {
    if (!this.enabled || this.starts.has(label)) return;
    this.starts.set(label, performance.now());
  }

  end(label: string): void {
    if (!this.enabled) return;
    const started = this.starts.get(label);
    if (started === undefined) return;
    this.starts.delete(label);
    this.entries.push({ label, durationMs: Math.max(0, performance.now() - started) });
  }

  async measure<T>(label: string, task: () => Promise<T>): Promise<T> {
    this.start(label);
    try {
      return await task();
    } finally {
      this.end(label);
    }
  }

  getEntries(): TimingEntry[] {
    return [...this.entries];
  }
}

export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)}ms`;
  return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 2 : 1)}s`;
}

export function formatTimingSummary(entries: TimingEntry[], totalMs?: number): string {
  const width = Math.max("Stage".length, ...entries.map((entry) => entry.label.length));
  const lines = [
    "Timing summary:",
    `  ${"Stage".padEnd(width)}  ${"Duration".padStart(8)}`,
    ...entries.map(
      (entry) => `  ${entry.label.padEnd(width)}  ${formatDuration(entry.durationMs).padStart(8)}`,
    ),
  ];
  if (totalMs !== undefined) {
    lines.push(`  ${"Total".padEnd(width)}  ${formatDuration(totalMs).padStart(8)}`);
  }
  return lines.join("\n");
}
