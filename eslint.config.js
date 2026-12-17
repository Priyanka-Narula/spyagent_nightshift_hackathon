import js from "@eslint/js";
import sonarjs from "eslint-plugin-sonarjs";
import globals from "globals";

// eslint-plugin-sonarjs runs SonarSource's JavaScript rules locally, before an analysis is uploaded.
export default [
  { ignores: ["node_modules/**", "coverage/**", "runs/**", ".venv/**"] },
  js.configs.recommended,
  sonarjs.configs.recommended,
  { languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: globals.node } },
];
