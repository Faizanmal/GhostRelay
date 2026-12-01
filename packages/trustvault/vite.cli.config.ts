import { builtinModules } from "node:module";
import { defineConfig } from "vite";

// Bundles the offline evidence verifier into dist/trustvault-cli.mjs (Node 22+). All dependencies are inlined.
export default defineConfig({
  build: {
    ssr: "src/cli.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
      output: { entryFileNames: "trustvault-cli.mjs", format: "es" },
    },
  },
  ssr: { noExternal: true },
});
