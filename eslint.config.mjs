import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const sourceFiles = ['src/**/*.{ts,tsx}']
const toolFiles = ['scripts/**/*.mjs', 'tests/**/*.mjs', 'feedback-relay/*.mjs']

export default [
  { ignores: ['node_modules/**', 'dist/**', 'tests/fixtures/**', 'reports/**'] },
  {
    files: [...sourceFiles, ...toolFiles, 'vite.config.ts', 'eslint.config.mjs'],
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  {
    ...js.configs.recommended,
    files: [...toolFiles, 'eslint.config.mjs'],
    languageOptions: {
      ...js.configs.recommended.languageOptions,
      globals: { ...globals.node },
    },
  },
  {
    files: ['tests/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['feedback-relay/*.mjs'],
    languageOptions: { globals: { ...globals.worker, ...globals.node } },
  },
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: sourceFiles,
  })),
  {
    files: sourceFiles,
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    ...reactHooks.configs.flat.recommended,
    files: ['src/**/*.{tsx,ts}'],
  },
  {
    name: 'Legacy Double hydration requires ordered passive commits; frozen by lifecycle tests',
    files: ['src/features/double/useDoubleLegacySelection.ts'],
    rules: { 'react-hooks/set-state-in-effect': 'off' },
  },
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['vite.config.ts'],
  })),
  {
    files: ['vite.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
]
