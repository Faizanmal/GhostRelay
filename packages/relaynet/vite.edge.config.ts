import { builtinModules } from "node:module";
import { defineConfig } from "vite";

// Bundles the edge node CLI into dist/edge-node.mjs (Node 22+). Dependencies are inlined except `ws`.
export default defineConfig({
  build: {
    ssr: "src/node/cli.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node22",
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((m) => `node:${m}`), "ws"],
      output: { entryFileNames: "edge-node.mjs", format: "es" },
    },
  },
  ssr: { noExternal: true, external: ["ws"] },
});
