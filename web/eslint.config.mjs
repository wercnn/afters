import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import local from "./eslint-rules/no-plain-button-in-action-form.mjs";
import sharedButton from "./eslint-rules/use-shared-button.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  { plugins: { local }, rules: { "local/no-plain-button-in-action-form": "error" } },
  // Every button gets its look from components/button.tsx (1.8x). The button files themselves are where the classes
  // live; the loading skeletons use `btn` on empty divs only for a button's size.
  {
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    ignores: ["components/button.tsx", "components/submit-button.tsx", "app/page-skeletons.tsx"],
    plugins: { shared: sharedButton },
    rules: { "shared/use-shared-button": "error" },
  },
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
