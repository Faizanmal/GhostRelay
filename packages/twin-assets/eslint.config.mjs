import { createConfig } from "@ghostrelay/config/eslint";

export default createConfig(import.meta.dirname, [
  { files: ["src/build.ts"], rules: { "no-console": "off" } },
]);
