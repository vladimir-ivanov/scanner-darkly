import { build } from "esbuild";

await build({
  entryPoints: ["packages/cli/src/main.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22.12",
  external: [
    "@rspress/core",
    "@rspress/shared",
    "chokidar",
    "commander",
    "picomatch",
    "smol-toml",
    "tinyglobby",
    "zod",
  ],
  outfile: "dist/darkly.mjs",
  banner: { js: "#!/usr/bin/env node" },
});
