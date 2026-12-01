import { builtinModules } from "node:module";
import { defineConfig } from "vite";

// Bundles the simulator publisher and the development broker into dist/*.mjs (Node 24+).
// `mqtt`, `aedes` and `ws` stay external and resolve from node_modules.
const external = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
  "mqtt",
  "aedes",
  "ws",
];

export default defineConfig({
  build: {
    ssr: true,
    outDir: "dist",
    emptyOutDir: true,
    target: "node24",
    rollupOptions: {
      input: { "twin-sim": "src/cli/sim.ts", "twin-broker": "src/cli/broker.ts" },
      external,
      output: { entryFileNames: "[name].mjs", format: "es" },
    },
  },
  ssr: { noExternal: true, external: ["mqtt", "aedes", "ws"] },
});
