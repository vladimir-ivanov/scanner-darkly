import { resolve, dirname, relative, sep, isAbsolute } from "node:path";
import { rm, stat } from "node:fs/promises";
import { watch } from "chokidar";
import { resolveGitSource } from "./git-source.js";
import picomatch from "picomatch";
import {
  inferPageTitle,
  runMdBook,
  runRspress,
  scannerDarklyWordmark,
  startRspressPreview,
  stageMdBook,
  stageRspress,
  type RspressPage,
} from "@darkly/adapters";
import {
  filterShortReadmes,
  loadConfig,
  scanLocalSource,
  validateScannedPages,
  type Finding,
} from "@darkly/core";
import chalk from "chalk";
import { Command } from "commander";
import { openInBrowser } from "./open-browser.js";
import { startSpinner, withSpinner } from "./spinner.js";

const program = new Command();
const defaultConfigPath = "darkly.toml";

interface SourceOverride {
  url: string;
  ref?: string;
  subdir?: string;
}

function sourceNameFromUrl(url: string): string {
  const path = url.startsWith("git@") ? (url.split(":").at(-1) ?? url) : new URL(url).pathname;
  return (
    path
      .split("/")
      .filter(Boolean)
      .at(-1)
      ?.replace(/\.git$/i, "") || "git-source"
  );
}

function configuredSources(
  config: Awaited<ReturnType<typeof loadConfig>>,
  override?: SourceOverride,
) {
  if (!override) return config.sources;
  const defaults = config.sources[0];
  return [
    {
      name: sourceNameFromUrl(override.url),
      url: override.url,
      ref: override.ref ?? "HEAD",
      subdir: override.subdir ?? ".",
      mount: defaults?.mount ?? "/",
      include: defaults?.include ?? ["**/*.md", "**/*.mdx"],
      exclude: defaults?.exclude ?? [
        "**/node_modules/**",
        "**/target/**",
        "**/tests/**",
        "**/benches/**",
        "**/CHANGELOG*.md",
        "**/vendor/**",
      ],
      audience_defaults: defaults?.audience_defaults ?? [],
    },
  ];
}

program
  .name("darkly")
  .description("Scan repositories and build a navigable documentation site.")
  .version("0.1.0")
  .configureHelp({
    styleTitle: (text) => chalk.bold.cyan(text),
    styleUsage: (text) => chalk.dim(text),
    styleCommandText: (text) => chalk.green(text),
    styleCommandDescription: (text) => chalk.dim(text),
    styleOptionText: (text) => chalk.yellow(text),
    styleOptionDescription: (text) => chalk.dim(text),
    styleSubcommandText: (text) => chalk.green(text),
    styleSubcommandDescription: (text) => chalk.dim(text),
  })
  .option("--timings", "print per-stage timings (available in a later milestone)");

program.addHelpText(
  "before",
  `${chalk.bold.cyan(scannerDarklyWordmark)}\n${chalk.dim("Markdown docs, brought into focus")}\n\n`,
);

async function prepareSite(
  configPath: string,
  sourceOverride?: SourceOverride,
  refreshGitSources = true,
  validateLinksOverride?: boolean,
  minReadmeWords = 0,
) {
  const absoluteConfigPath = resolve(configPath);
  const config = await loadConfig(absoluteConfigPath);
  const selectedSources = configuredSources(config, sourceOverride);
  if (selectedSources.length === 0) {
    throw new Error(`No sources configured in ${absoluteConfigPath}.`);
  }

  const configDirectory = dirname(absoluteConfigPath);
  const sources: { root: string; include: string[]; exclude: string[] }[] = [];
  const pages: RspressPage[] = [];
  for (const source of selectedSources) {
    if (!source.url && !source.path) {
      throw new Error(`Source "${source.name}" has no repository URL or local path.`);
    }
    let sourceRoot: string;
    if (source.url) {
      try {
        sourceRoot = await resolveGitSource(
          source.url,
          source.ref,
          resolve(configDirectory, config.cache_dir, "sources"),
          refreshGitSources,
        );
      } catch (error) {
        throw new Error(
          `Could not prepare Git source "${source.name}": ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } else {
      sourceRoot = resolve(configDirectory, source.path ?? "");
    }
    const root = resolve(sourceRoot, source.subdir);
    const rootRelative = relative(resolve(sourceRoot), root);
    if (isAbsolute(rootRelative) || rootRelative === ".." || rootRelative.startsWith(`..${sep}`)) {
      throw new Error(
        `Source "${source.name}" subdir must stay inside its repository: ${source.subdir}`,
      );
    }
    const rootInfo = await stat(root);
    if (!rootInfo.isDirectory()) {
      throw new Error(`Source "${source.name}" is not a directory: ${root}`);
    }
    const scannedDocuments = await scanLocalSource(root, source.include, source.exclude);
    const documents = filterShortReadmes(scannedDocuments, minReadmeWords);
    if (documents.length !== scannedDocuments.length) {
      console.log(
        `Skipped ${scannedDocuments.length - documents.length} short README page(s) from "${source.name}" (fewer than ${minReadmeWords} words).`,
      );
    }
    sources.push({ root, include: source.include, exclude: source.exclude });
    for (const document of documents) {
      pages.push({
        ...document,
        sourceName: source.name,
        mount: source.mount,
        title: inferPageTitle(document.content, document.relPath),
      });
    }
  }

  pages.sort((left, right) => {
    const leftPath = `${left.mount}/${left.relPath}`;
    const rightPath = `${right.mount}/${right.relPath}`;
    return leftPath < rightPath ? -1 : leftPath > rightPath ? 1 : 0;
  });
  for (let index = 1; index < pages.length; index += 1) {
    const previous = pages[index - 1];
    const current = pages[index];
    if (
      previous &&
      current &&
      previous.mount === current.mount &&
      previous.relPath === current.relPath
    ) {
      throw new Error(
        `Sources "${previous.sourceName}" and "${current.sourceName}" both contain "${current.relPath}" at mount "${current.mount}".`,
      );
    }
  }

  if (config.viewer.target === "mdbook") {
    const siteDir = resolve(configDirectory, config.cache_dir, "site/mdbook");
    await stageMdBook(siteDir, {
      title: config.site.title,
      pages,
      mdBookBinary: config.viewer.mdbook.binary,
    });
    return { config, siteDir, sources, port: config.viewer.rspress.port };
  }

  const siteDir = resolve(configDirectory, config.cache_dir, "site/rspress");
  await stageRspress(siteDir, {
    title: config.site.title,
    base: config.site.base,
    maxDepth: config.nav.max_depth,
    remoteSourceNames: selectedSources.flatMap((source) =>
      source.url ? [sourceNameFromUrl(source.url)] : [],
    ),
    transparentDirs: config.nav.transparent,
    collapseChains: config.nav.collapse_chains,
    validateLinks: validateLinksOverride ?? selectedSources.every((source) => !source.url),
    port: config.viewer.rspress.port,
    pages,
  });
  return { config, siteDir, sources, port: config.viewer.rspress.port };
}

async function startServer(
  configPath: string,
  portOverride?: number,
  sourceOverride?: SourceOverride,
  validateLinksOverride?: boolean,
  minReadmeWords = 0,
  verbose = false,
): Promise<void> {
  const { siteDir, sources, port } = await prepareSite(
    configPath,
    sourceOverride,
    true,
    validateLinksOverride,
    minReadmeWords,
  );
  const portToUse = portOverride ?? port;
  if (!Number.isInteger(portToUse) || portToUse < 1 || portToUse > 65535) {
    throw new Error(`Invalid port "${portToUse}". Choose a value from 1 to 65535.`);
  }

  let pendingSync: NodeJS.Timeout | undefined;
  let syncing = false;
  let syncRequested = false;
  const sync = async () => {
    if (syncing) {
      syncRequested = true;
      return;
    }
    syncing = true;
    try {
      await prepareSite(configPath, sourceOverride, false, validateLinksOverride, minReadmeWords);
      console.log("Updated staged documentation.");
    } catch (error) {
      console.error("Could not sync changed documentation:", error);
    } finally {
      syncing = false;
      if (syncRequested) {
        syncRequested = false;
        void sync();
      }
    }
  };

  const watchers = sources.map(({ root, exclude }) => {
    const isExcluded = exclude.map((pattern) => picomatch(pattern));
    const watcher = watch(root, {
      ignoreInitial: true,
      ignored: (path, stats) => {
        const relative = path.slice(root.length).replaceAll("\\", "/").replace(/^\/+/, "");
        const segments = relative.split("/");
        if (
          segments.some((segment) =>
            [".git", "node_modules", ".darkly", "dist", "target"].includes(segment),
          )
        ) {
          return true;
        }
        if (isExcluded.some((match) => match(relative))) return true;
        return stats?.isFile() === true && !/\.mdx?$/i.test(path);
      },
    });
    watcher.on("all", (event, path) => {
      if (!["add", "change", "unlink"].includes(event)) return;
      if (!/\.mdx?$/i.test(path)) return;
      if (pendingSync) clearTimeout(pendingSync);
      pendingSync = setTimeout(() => void sync(), 150);
    });
    watcher.on("error", (error) => console.error(`Source watcher failed for ${root}:`, error));
    return watcher;
  });

  try {
    await Promise.all(
      watchers.map((watcher) => new Promise<void>((ready) => watcher.once("ready", ready))),
    );
    await prepareSite(configPath, sourceOverride, false, validateLinksOverride, minReadmeWords);
    const config = await loadConfig(resolve(configPath));
    if (config.viewer.target === "mdbook") {
      await runMdBook(siteDir, "serve", config.viewer.mdbook.binary, portToUse);
    } else {
      await runRspress(siteDir, "dev", {
        port: portToUse,
        verbose,
        onReady: (localUrl) => {
          const basePath = config.site.base.endsWith("/")
            ? config.site.base
            : `${config.site.base}/`;
          const url = new URL(basePath, localUrl).toString();
          console.log();
          console.log(chalk.bold.cyan(scannerDarklyWordmark));
          console.log(chalk.dim("Documentation, brought into focus."));
          console.log(`\n  ${chalk.green("➜")} ${chalk.dim("Local")} ${chalk.cyan(url)}\n`);
        },
      });
    }
  } finally {
    if (pendingSync) clearTimeout(pendingSync);
    await Promise.all(watchers.map((watcher) => watcher.close()));
  }
}

program
  .command("config")
  .description("Inspect project configuration")
  .command("check")
  .description("Validate a darkly.toml file")
  .argument("[file]", "configuration file", "darkly.toml")
  .action(async (file: string) => {
    try {
      await loadConfig(file);
      console.log(`Configuration is valid: ${file}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("scan")
  .description("Scan and validate documentation without staging or starting a viewer")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("--source <url>", "Git repository URL to scan instead of configured sources")
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option("--validate-links", "validate links, anchors, and images")
  .option("--json", "emit findings as JSON")
  .option("--min-readme-words <count>", "omit short README pages", Number)
  .action(
    async ({
      config: configPath,
      source,
      ref,
      subdir,
      validateLinks,
      json,
      minReadmeWords,
    }: {
      config: string;
      source?: string;
      ref: string;
      subdir: string;
      validateLinks?: boolean;
      json?: boolean;
      minReadmeWords?: number;
    }) => {
      try {
        if (!source && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const absoluteConfigPath = resolve(configPath);
        const config = await loadConfig(absoluteConfigPath);
        const configDirectory = dirname(absoluteConfigPath);
        const selectedSources = configuredSources(
          config,
          source ? { url: source, ref, subdir } : undefined,
        );
        if (selectedSources.length === 0) {
          throw new Error(`No sources configured in ${absoluteConfigPath}.`);
        }

        const pages: Array<{
          sourceName: string;
          mount: string;
          relPath: string;
          content: string;
        }> = [];
        for (const configuredSource of selectedSources) {
          if (!configuredSource.url && !configuredSource.path) {
            throw new Error(
              `Source "${configuredSource.name}" has no repository URL or local path.`,
            );
          }
          let sourceRoot: string;
          if (configuredSource.url) {
            sourceRoot = await resolveGitSource(
              configuredSource.url,
              configuredSource.ref,
              resolve(configDirectory, config.cache_dir, "sources"),
              true,
            );
          } else {
            sourceRoot = resolve(configDirectory, configuredSource.path ?? "");
          }
          const root = resolve(sourceRoot, configuredSource.subdir);
          const rootRelative = relative(resolve(sourceRoot), root);
          if (
            isAbsolute(rootRelative) ||
            rootRelative === ".." ||
            rootRelative.startsWith(`..${sep}`)
          ) {
            throw new Error(
              `Source "${configuredSource.name}" subdir must stay inside its repository: ${configuredSource.subdir}`,
            );
          }
          const scanned = await scanLocalSource(
            root,
            configuredSource.include,
            configuredSource.exclude,
          );
          const documents = filterShortReadmes(scanned, minReadmeWords ?? 0);
          for (const document of documents) {
            pages.push({
              sourceName: configuredSource.name,
              mount: configuredSource.mount,
              relPath: document.relPath,
              content: document.content,
            });
          }
        }

        const findings: Finding[] =
          (validateLinks ?? selectedSources.every((configuredSource) => !configuredSource.url))
            ? validateScannedPages(pages)
            : [];
        if (json) {
          console.log(JSON.stringify(findings, null, 2));
        } else {
          for (const item of findings) {
            const location = `${item.file.relPath}${item.file.line ? `:${item.file.line}` : ""}`;
            console.error(
              `${item.severity.toUpperCase()} ${item.rule} ${location}: ${item.message}`,
            );
          }
          if (findings.length === 0) console.log("No findings.");
        }
        if (findings.some((item) => item.severity === "error")) process.exitCode = 1;
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("clean")
  .description("Remove generated Darkly cache data")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .action(async ({ config: configPath }: { config: string }) => {
    try {
      const absoluteConfigPath = resolve(configPath);
      const config = await loadConfig(absoluteConfigPath);
      const cacheDir = resolve(dirname(absoluteConfigPath), config.cache_dir);
      await rm(cacheDir, { recursive: true, force: true });
      console.log(`Removed ${cacheDir}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  });

program
  .command("build")
  .description("Stage local or Git Markdown sources and build the Rspress site")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("-v, --verbose", "show Rspress build output")
  .option("--no-open", "do not open a remote static build in the browser")
  .option("--source <url>", "Git repository URL to scan instead of configured sources")
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option("--validate-links", "validate links, anchors, and images in Git source Markdown")
  .option(
    "--min-readme-words <count>",
    "omit README pages with fewer than this many prose words",
    Number,
  )
  .action(
    async ({
      config: configPath,
      verbose,
      open,
      source,
      ref,
      subdir,
      validateLinks,
      minReadmeWords,
    }: {
      config: string;
      verbose?: boolean;
      open?: boolean;
      source?: string;
      ref: string;
      subdir: string;
      validateLinks?: boolean;
      minReadmeWords?: number;
    }) => {
      try {
        if (!source && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const sourceOverride = source ? { url: source, ref, subdir } : undefined;
        const started = Date.now();
        const spinnerEnabled = process.stderr.isTTY && verbose !== true;
        const { siteDir } = await withSpinner(
          "Step 1/2: Scanning and staging documentation",
          () => prepareSite(configPath, sourceOverride, true, validateLinks, minReadmeWords),
          spinnerEnabled,
        );
        const config = await loadConfig(resolve(configPath));
        if (config.viewer.target === "mdbook") {
          await withSpinner(
            "Step 2/2: Building static site",
            () => runMdBook(siteDir, "build", config.viewer.mdbook.binary),
            spinnerEnabled,
          );
        } else {
          await withSpinner(
            "Step 2/2: Building static site",
            () => runRspress(siteDir, "build", { verbose: verbose === true }),
            spinnerEnabled,
          );
          const outputDir = resolve(siteDir, "doc_build");
          console.log();
          console.log(chalk.bold.cyan(scannerDarklyWordmark));
          console.log(chalk.dim("Documentation build complete."));
          console.log(`\n  ${chalk.dim("Static site")} ${chalk.cyan(outputDir)}\n`);
          if (sourceOverride && open !== false && process.stdout.isTTY) {
            const previewSpinner = startSpinner("Starting static preview");
            try {
              const preview = await startRspressPreview(siteDir, config.site.base);
              previewSpinner.succeed();
              console.log(chalk.dim("Static preview running in the background"));
              console.log(
                `\n  ${chalk.green("➜")} ${chalk.dim("Local")} ${chalk.cyan(preview.url)}`,
              );
              console.log(
                `  ${chalk.dim("PID")} ${preview.pid} ${chalk.dim(`(stop with kill ${preview.pid})`)}\n`,
              );
              void openInBrowser(preview.url).catch((error: unknown) => {
                console.error(
                  `Could not open the static preview in a browser: ${error instanceof Error ? error.message : String(error)}`,
                );
              });
            } catch (error) {
              previewSpinner.fail();
              throw error;
            }
          }
        }
        if (program.opts().timings) {
          console.log(`Build timings: ${Date.now() - started}ms total`);
        }
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

program
  .command("serve")
  .description("Stage local or Git Markdown sources and serve them with Rspress")
  .option("-c, --config <file>", "configuration file", defaultConfigPath)
  .option("-p, --port <port>", "port to serve on (overrides config)", Number)
  .option("-v, --verbose", "show Rspress development output")
  .option("--source <url>", "Git repository URL to scan instead of configured sources")
  .option("--ref <ref>", "Git branch, tag, or commit to scan", "HEAD")
  .option("--subdir <path>", "repository subdirectory to scan", ".")
  .option("--validate-links", "validate links, anchors, and images in Git source Markdown")
  .option(
    "--min-readme-words <count>",
    "omit README pages with fewer than this many prose words",
    Number,
  )
  .action(
    async ({
      config: configPath,
      port,
      verbose,
      source,
      ref,
      subdir,
      validateLinks,
      minReadmeWords,
    }: {
      config: string;
      port?: number;
      verbose?: boolean;
      source?: string;
      ref: string;
      subdir: string;
      validateLinks?: boolean;
      minReadmeWords?: number;
    }) => {
      try {
        if (!source && (ref !== "HEAD" || subdir !== ".")) {
          throw new Error("--ref and --subdir require --source.");
        }
        const sourceOverride = source ? { url: source, ref, subdir } : undefined;
        await startServer(configPath, port, sourceOverride, validateLinks, minReadmeWords, verbose);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    },
  );

await program.parseAsync(process.argv);
