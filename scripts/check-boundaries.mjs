import { readdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultCoreRoot = resolve(projectRoot, "packages/core");
const forbiddenPackages = ["@darkly/adapters", "@darkly/cli"];
const importPatterns = [
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s*)?["']([^"']+)["']/g,
  /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
  /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
];

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return entry.isFile() && /\.(?:[cm]?ts|tsx)$/.test(entry.name) ? [path] : [];
    }),
  );
  return nested.flat();
}

export async function findBoundaryViolations(coreRoot = defaultCoreRoot) {
  const resolvedCoreRoot = resolve(coreRoot);
  const violations = [];

  for (const file of await sourceFiles(resolve(resolvedCoreRoot, "src"))) {
    const content = await readFile(file, "utf8");
    for (const pattern of importPatterns) {
      pattern.lastIndex = 0;
      for (const match of content.matchAll(pattern)) {
        const specifier = match[1];
        if (!specifier) continue;

        const forbiddenPackage = forbiddenPackages.find(
          (packageName) => specifier === packageName || specifier.startsWith(`${packageName}/`),
        );
        if (forbiddenPackage) {
          violations.push(
            `${relative(resolvedCoreRoot, file)} imports forbidden package "${specifier}"`,
          );
          continue;
        }

        if (specifier.startsWith(".")) {
          const target = resolve(dirname(file), specifier);
          const pathFromCore = relative(resolvedCoreRoot, target);
          if (
            isAbsolute(pathFromCore) ||
            pathFromCore === ".." ||
            pathFromCore.startsWith(`..${sep}`)
          ) {
            violations.push(
              `${relative(resolvedCoreRoot, file)} imports outside the core package: "${specifier}"`,
            );
          }
        }
      }
    }
  }

  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = await findBoundaryViolations();
  if (violations.length > 0) {
    console.error(
      `Core package boundary violations:\n${violations.map((item) => `- ${item}`).join("\n")}`,
    );
    process.exitCode = 1;
  } else {
    console.log("Core package boundaries are valid.");
  }
}
