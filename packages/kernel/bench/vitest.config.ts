import { defineConfig } from "vitest/config";

// Benchmarks are not part of `pnpm test`; run with `pnpm --filter @ghostrelay/kernel bench`.
export default defineConfig({
  test: {
    include: ["bench/**/*.run.ts"],
    environment: "node",
    testTimeout: 1_800_000,
    root: `${import.meta.dirname}/..`,
  },
});
