import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/.darkly/**"],
    testTimeout: 30_000,
  },
});
