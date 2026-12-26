import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import local from "./eslint-rules/no-plain-button-in-action-form.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { plugins: { local }, rules: { "local/no-plain-button-in-action-form": "error" } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
