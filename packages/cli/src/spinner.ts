import chalk from "chalk";

type SpinnerWriter = Pick<NodeJS.WriteStream, "write">;

const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export interface Spinner {
  succeed(): void;
  fail(): void;
}

export function startSpinner(
  label: string,
  enabled = process.stderr.isTTY,
  writer: SpinnerWriter = process.stderr,
): Spinner {
  if (!enabled) return { succeed: () => {}, fail: () => {} };

  const started = Date.now();
  let frame = 0;
  let finished = false;
  const render = () => {
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    writer.write(
      `\r\u001b[2K${chalk.cyan(frames[frame % frames.length])} ${label} ${chalk.dim(`${seconds}s`)}`,
    );
    frame += 1;
  };
  render();
  const timer = setInterval(render, 80);
  timer.unref();

  const finish = (icon: string, color: (text: string) => string) => {
    if (finished) return;
    finished = true;
    clearInterval(timer);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    writer.write(`\r\u001b[2K${color(icon)} ${label} ${chalk.dim(`${seconds}s`)}\n`);
  };

  return {
    succeed: () => finish("✔", chalk.green),
    fail: () => finish("✖", chalk.red),
  };
}

export async function withSpinner<T>(
  label: string,
  task: () => Promise<T>,
  enabled = process.stderr.isTTY,
  writer: SpinnerWriter = process.stderr,
): Promise<T> {
  const spinner = startSpinner(label, enabled, writer);
  try {
    const result = await task();
    spinner.succeed();
    return result;
  } catch (error) {
    spinner.fail();
    throw error;
  }
}
