import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/.darkly/**", "**/.darkly-cache/**"],
    testTimeout: 30_000,
  },
});
