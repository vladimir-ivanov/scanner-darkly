import { access, readdir, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ignoredDirectories = new Set([
  ".git",
  ".darkly",
  ".darkly-cache",
  ".turbo",
  "dist",
  "node_modules",
]);

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function fileExists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function collectFiles(directory, predicate) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        files.push(...(await collectFiles(path, predicate)));
      }
      continue;
    }
    if (entry.isFile() && predicate(path, entry.name)) {
      files.push(path);
    }
  }
  return files;
}

export function collectCliSurface(source) {
  const options = new Set();
  for (const match of source.matchAll(/\.option\(\s*["']([^"']+)["']/g)) {
    for (const flag of match[1].matchAll(/--[a-z][a-z0-9-]*/g)) {
      options.add(flag[0]);
    }
  }

  const commands = new Set();
  let currentRoot;
  for (const match of source.matchAll(/\.command\(\s*["']([^"']+)["']/g)) {
    const before = source.slice(Math.max(0, match.index - 80), match.index);
    if (/program\s*$/.test(before)) {
      currentRoot = match[1];
      commands.add(currentRoot);
    } else if (currentRoot) {
      commands.add(`${currentRoot} ${match[1]}`);
    } else {
      commands.add(match[1]);
    }
  }

  return {
    commands: [...commands].sort(),
    options: [...options].sort(),
  };
}

export function collectConfigKeys(schemaSource) {
  const keys = new Set();
  for (const match of schemaSource.matchAll(
    /^\s+([a-z][a-z0-9_]*):\s*(?:z\.|audienceSchema)\b/gm,
  )) {
    keys.add(match[1]);
  }
  return [...keys].sort();
}

async function collectDocumentation(root) {
  const files = new Set();
  for (const relativePath of ["README.md", "SKILL.md", "darkly.example.toml"]) {
    const path = resolve(root, relativePath);
    if (await fileExists(path)) files.add(path);
  }
  for (const directory of ["packages", "docs"]) {
    const path = resolve(root, directory);
    if (!(await fileExists(path))) continue;
    const markdownFiles = await collectFiles(path, (_filePath, name) =>
      /\.(?:md|mdx)$/i.test(name),
    );
    for (const file of markdownFiles) files.add(file);
  }

  const contents = new Map();
  for (const file of [...files].sort()) {
    contents.set(relative(root, file).split(sep).join("/"), await readFile(file, "utf8"));
  }
  return contents;
}

export async function checkDocumentation(root = projectRoot) {
  const issues = [];
  const cliSource = await readFile(resolve(root, "packages/cli/src/main.ts"), "utf8");
  const schemaSource = await readFile(resolve(root, "packages/core/src/config/schema.ts"), "utf8");
  const docs = await collectDocumentation(root);
  const corpus = [...docs.values()].join("\n");

  const cli = collectCliSurface(cliSource);
  for (const command of cli.commands) {
    const pattern = new RegExp(
      `\\bdarkly(?:\\s+--)?\\s+${command.split(" ").map(escapeRegExp).join("\\s+")}(?![a-z0-9-])`,
    );
    if (!pattern.test(corpus)) {
      issues.push(
        `CLI command "darkly ${command}" is missing from user documentation (README.md, SKILL.md, packages/*/README.md, docs/).`,
      );
    }
  }
  for (const option of cli.options) {
    const pattern = new RegExp(`(^|[^a-z0-9-])${escapeRegExp(option)}(?![a-z0-9-])`);
    if (!pattern.test(corpus)) {
      issues.push(
        `CLI option "${option}" from packages/cli/src/main.ts is missing from user documentation.`,
      );
    }
  }

  for (const key of collectConfigKeys(schemaSource)) {
    const pattern = new RegExp(`\\b${escapeRegExp(key)}\\b`);
    if (!pattern.test(corpus)) {
      issues.push(
        `Config key "${key}" from packages/core/src/config/schema.ts is missing from docs or darkly.example.toml.`,
      );
    }
  }

  const rootReadme = docs.get("README.md") ?? "";
  const packagesDirectory = resolve(root, "packages");
  const packageEntries = await readdir(packagesDirectory, { withFileTypes: true });
  for (const entry of packageEntries) {
    if (!entry.isDirectory() || ignoredDirectories.has(entry.name)) continue;
    const packageDirectory = resolve(packagesDirectory, entry.name);
    const manifestPath = resolve(packageDirectory, "package.json");
    if (!(await fileExists(manifestPath))) continue;
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const packageName = manifest.name;
    if (typeof packageName !== "string") continue;
    const readmePath = resolve(packageDirectory, "README.md");
    if (!(await fileExists(readmePath))) {
      issues.push(`Package "${packageName}" has no README.md at packages/${entry.name}/README.md.`);
    }
    if (!rootReadme.includes(packageName)) {
      issues.push(`Package "${packageName}" is not listed in README.md.`);
    }
  }

  return issues;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : undefined;
if (invokedPath === fileURLToPath(import.meta.url)) {
  const issues = await checkDocumentation();
  if (issues.length > 0) {
    console.error("Documentation sync check failed:");
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
  } else {
    console.log("Documentation sync check passed.");
  }
}
