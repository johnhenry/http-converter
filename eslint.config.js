import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // Shipped modules target browsers; only tests and examples may use Node.
      globals: globals['shared-node-browser'],
    },
  },
  {
    files: ['test/**', 'examples/**'],
    languageOptions: { globals: globals.node },
  },
]);
