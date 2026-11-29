import tseslint from "typescript-eslint";
export default [
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "modules/move-planner/main.js",
      "modules/move-planner/diagnostics.js",
      "modules/move-planner/settings.js",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
      "no-unreachable": "error",
      "no-dupe-keys": "error",
      "valid-typeof": "error",
    },
  },
];
