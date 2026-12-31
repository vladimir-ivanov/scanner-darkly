import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

function packageName(specifier: string): string {
  const segments = specifier.split("/");
  return specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] ?? specifier);
}

describe("package dependencies", () => {
  it("declares every externalized CLI runtime import in dependencies", async () => {
    const manifest = JSON.parse(await readFile(resolve(projectRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const buildScript = await readFile(resolve(projectRoot, "scripts/build-cli.mjs"), "utf8");
    const externalBlock = buildScript.match(/external:\s*\[([\s\S]*?)\]/)?.[1] ?? "";
    const externals = [...externalBlock.matchAll(/["']([^"']+)["']/g)].map((match) => match[1]!);
    expect(externals.length).toBeGreaterThan(0);

    for (const external of externals) {
      const name = packageName(external);
      expect(manifest.dependencies, `${name} must be a runtime dependency`).toHaveProperty(name);
      expect(manifest.devDependencies ?? {}, `${name} must not be dev-only`).not.toHaveProperty(
        name,
      );
    }
  });
});
