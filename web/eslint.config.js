import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['.wrangler/**', 'public/js/vendor/**'] },
  js.configs.recommended,
  { rules: { 'no-unused-vars': ['error', { args: 'none' }] } },
  { files: ['public/js/**'], languageOptions: { globals: globals.browser } },
  { files: ['worker/**'], languageOptions: { globals: globals.serviceworker } },
  { files: ['test/**'], languageOptions: { globals: globals.node } },
];
