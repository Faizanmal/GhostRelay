import js from "@eslint/js";
import tseslint from "typescript-eslint";

/**
 * Shared flat ESLint config for GhostRelay TypeScript packages.
 * Usage in a package's eslint.config.mjs:
 *   import { createConfig } from "@ghostrelay/config/eslint";
 *   export default createConfig(import.meta.dirname);
 *
 * @param {string} tsconfigRootDir directory containing the package tsconfig.json
 * @param {import("typescript-eslint").ConfigArray} [extra] additional config objects
 */
export function createConfig(tsconfigRootDir, extra = []) {
  return tseslint.config(
    { ignores: ["dist/**", "coverage/**", ".next/**", ".turbo/**", "node_modules/**"] },
    js.configs.recommended,
    ...tseslint.configs.strictTypeChecked,
    ...tseslint.configs.stylisticTypeChecked,
    {
      languageOptions: {
        parserOptions: {
          projectService: {
            allowDefaultProject: ["*.mjs", "*.config.ts"],
          },
          tsconfigRootDir,
        },
      },
      rules: {
        "@typescript-eslint/consistent-type-imports": "error",
        "@typescript-eslint/no-explicit-any": "error",
        "@typescript-eslint/no-non-null-assertion": "error",
        "@typescript-eslint/restrict-template-expressions": [
          "error",
          { allowNumber: true, allowBoolean: false, allowNullish: false },
        ],
        "no-console": "error",
      },
    },
    {
      files: ["**/*.mjs", "**/*.config.ts", "**/*.config.mjs"],
      ...tseslint.configs.disableTypeChecked,
      rules: { ...tseslint.configs.disableTypeChecked.rules, "no-console": "off" },
    },
    {
      files: ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts"],
      rules: {
        "@typescript-eslint/no-non-null-assertion": "off",
        "@typescript-eslint/no-unsafe-assignment": "off",
      },
    },
    ...extra,
  );
}
