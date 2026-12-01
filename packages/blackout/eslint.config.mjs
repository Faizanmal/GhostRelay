import { createConfig } from "@ghostrelay/config/eslint";

export default createConfig(import.meta.dirname, [{ ignores: ["dist/**"] }]);
