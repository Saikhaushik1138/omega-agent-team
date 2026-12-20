import js from '@eslint/js';
import sonarjs from 'eslint-plugin-sonarjs';
import globals from 'globals';

export default [
  js.configs.recommended,
  sonarjs.configs.recommended,
  { languageOptions: { globals: globals.nodeBuiltin } },
  { files: ['src/web/*.js'], languageOptions: { globals: globals.browser } },
];
