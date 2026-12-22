import js from '@eslint/js';
import globals from 'globals';
export default [
  { ignores: ['vendor/**', '_site/**', 'assets/**'] },
  js.configs.recommended,
  {
    languageOptions: { globals: globals.browser },
    rules: { 'no-unused-vars': ['error', { caughtErrors: 'none', argsIgnorePattern: '^_' }] },
  },
  {
    files: ['tools/**', 'tests/*.test.mjs', 'eslint.config.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tests/browser-smoke.mjs', 'tests/conversion.mjs'],
    languageOptions: { globals: { XLSX: 'readonly', JSZip: 'readonly', PDFLib: 'readonly' } },
  },
];
