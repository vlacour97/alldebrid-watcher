const js = require('@eslint/js');
const tseslint = require('typescript-eslint');

module.exports = tseslint.config(
  {
    ignores: ["eslint.config.js", "node_modules", "tests", "jest.config.js", "coverage", "dist"]
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      "no-async-promise-executor": "off",
      "@typescript-eslint/no-empty-function": "off",
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-explicit-any": "off",
    }
  }
);
