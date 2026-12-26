import { execFile as execFileCallback } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFile = promisify(execFileCallback);
const cliPath = fileURLToPath(new URL("../packages/cli/src/main.ts", import.meta.url));

describe("CLI help", () => {
  it("shows the Scanner Darkly wordmark and honors terminal color settings", async () => {
    const colorEnv = { ...process.env, FORCE_COLOR: "1" };
    delete colorEnv.NO_COLOR;
    const colored = await execFile(process.execPath, ["--import", "tsx", cliPath, "--help"], {
      cwd: process.cwd(),
      env: colorEnv,
    });

    expect(colored.stdout).toContain("S C A N N E R  D A R K L Y");
    expect(colored.stdout).toContain(`${String.fromCharCode(27)}[36mS C A N N E R`);

    const noColorEnv = { ...process.env, NO_COLOR: "1" };
    delete noColorEnv.FORCE_COLOR;
    const plain = await execFile(process.execPath, ["--import", "tsx", cliPath, "--help"], {
      cwd: process.cwd(),
      env: noColorEnv,
    });
    expect(plain.stdout).toContain("S C A N N E R  D A R K L Y");
    expect(plain.stdout).not.toContain(String.fromCharCode(27));
  });
});
