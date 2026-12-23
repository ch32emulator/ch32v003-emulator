// Flat ESLint config. The hard rules for `packages/core` come from
// ZADANI.md §3.2 and CLAUDE.md ("Tvrdé pravidla kódu").
import { builtinModules } from 'node:module';
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import vue from 'eslint-plugin-vue';
import vueParser from 'vue-eslint-parser';

/** Every Node builtin, with and without the `node:` prefix, incl. subpaths. */
const nodeBuiltins = [...new Set(builtinModules.map((m) => m.replace(/^node:/, '')))].filter(
  (m) => !m.startsWith('_'),
);

const coreRestrictedGlobals = [
  'setImmediate',
  'clearImmediate',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'queueMicrotask',
  'performance',
  'process',
  'window',
  'document',
  'self',
  'global',
  'globalThis',
  'Buffer',
  'require',
  '__dirname',
  '__filename',
].map((name) => ({
  name,
  message: `'${name}' is not allowed in packages/core (ZADANI.md §3.2). The board driver owns clocks and loops.`,
}));

export const coreRules = {
  'no-restricted-imports': [
    'error',
    {
      paths: [
        ...nodeBuiltins.map((name) => ({
          name,
          message: 'packages/core must not import Node builtins (ZADANI.md §3.2).',
        })),
        { name: 'electron', message: 'packages/core must not import electron (ZADANI.md §3.2).' },
      ],
      patterns: [
        { group: ['node:*'], message: 'packages/core must not import node:* (ZADANI.md §3.2).' },
        { group: ['electron/*'], message: 'packages/core must not import electron.' },
      ],
    },
  ],
  'no-restricted-globals': ['error', ...coreRestrictedGlobals],
  'no-restricted-properties': [
    'error',
    {
      object: 'Date',
      property: 'now',
      message: 'Date.now() breaks determinism (ZADANI.md §5.2 bod 2).',
    },
    {
      object: 'Math',
      property: 'random',
      message: 'Math.random() breaks determinism; use the stateless draw() (ZADANI.md §6.8).',
    },
    {
      object: 'performance',
      property: 'now',
      message: 'Wall-clock time is not available in core (ZADANI.md §5.2 bod 1).',
    },
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: 'new Date() reads the host clock; not allowed in core (ZADANI.md §5.2 bod 2).',
    },
    {
      selector:
        'Program > VariableDeclaration[kind="let"], Program > VariableDeclaration[kind="var"], Program > ExportNamedDeclaration > VariableDeclaration[kind="let"], Program > ExportNamedDeclaration > VariableDeclaration[kind="var"]',
      message:
        'Mutable module-level state is not allowed in core; state belongs to the instance (ZADANI.md §5.2 bod 6).',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/.vitepress/cache/**',
      'apps/docs/.vitepress/theme/generated/**',
      '**/coverage/**',
      'firmware/**',
      'calibration/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  // Node-side code: config files, scripts, tests, gdb, desktop main/utility.
  {
    files: [
      '*.{js,mjs,ts}',
      'scripts/**/*.{js,mjs,ts,mts}',
      'packages/*/test/**/*.ts',
      'packages/*/*.config.ts',
      'packages/gdb/src/**/*.ts',
      'apps/desktop/src/{main,preload,utility}/**/*.ts',
      'apps/desktop/scripts/**/*.mjs',
      'apps/desktop/*.config.{ts,mts}',
      'apps/cli/{src,test,scripts,bin}/**/*.{ts,mjs,mts}',
      'apps/cli/*.config.ts',
      'apps/docs/{scripts,test}/**/*.{mjs,ts}',
      'apps/docs/*.config.ts',
      'apps/docs/.vitepress/config.ts',
      'apps/docs/lessons/*.ts',
    ],
    languageOptions: { globals: { ...globals.node } },
  },
  // Runs inside VS Code, which loads it as CommonJS.
  {
    files: ['apps/desktop/scripts/vscode-trial/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  // Tests may use `any` for loosely typed JSON mutation.
  {
    files: ['packages/*/test/**/*.ts', 'apps/*/test/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  // Renderer and the pages of the documentation site: DOM.
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,vue}', 'apps/docs/.vitepress/theme/**/*.{ts,vue}'],
    languageOptions: { globals: { ...globals.browser } },
  },
  // Vue single-file components.
  ...vue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser, sourceType: 'module' },
    },
    rules: { 'vue/multi-word-component-names': 'off' },
  },
  // THE HARD RULES for packages/core/src (ZADANI.md §3.2).
  {
    files: ['packages/core/src/**/*.ts'],
    languageOptions: { globals: {} },
    rules: coreRules,
  },
);
