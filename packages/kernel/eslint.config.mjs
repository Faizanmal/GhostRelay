import { createConfig } from "@ghostrelay/config/eslint";

export default createConfig(import.meta.dirname, [
  { ignores: ["bench/.out/**"] },
  {
    // Benchmark scripts print their raw results. chromium.mjs also runs code inside the page (window, navigator).
    files: ["bench/**"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        window: "readonly",
        navigator: "readonly",
      },
    },
    rules: { "no-console": "off" },
  },
]);
