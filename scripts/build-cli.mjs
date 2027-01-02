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
  banner: {
    js: `#!/usr/bin/env node
const [darklyNodeMajor, darklyNodeMinor] = process.versions.node.split(".").map(Number);
if (darklyNodeMajor < 22 || (darklyNodeMajor === 22 && darklyNodeMinor < 12)) {
  console.error(\`Scanner Darkly requires Node.js >=22.12.0. Current version: \${process.versions.node}.\`);
  process.exit(1);
}`,
  },
});
