import globals from 'globals'

// Flat config (ESLint 9+). Three environments live in this repo:
// main process (Node + Electron), renderer widgets (browser globals + the
// app's own script-tag globals), and the mockups (browser only).
const rendererGlobals = {
  ...globals.browser,
  // exposed by preload.js via contextBridge
  guiHTOP: 'readonly',
  // one global per widget file, loaded with <script src>
  DashGraph: 'readonly',
  DashFormat: 'readonly',
  DashHistory: 'readonly',
  DashSingle: 'readonly',
  DashProcs: 'readonly',
  ProcessRows: 'readonly',
  DashMulti: 'readonly',
  Gauge: 'readonly',
  SysCard: 'readonly',
  SysCardBars: 'readonly',
  BarsFormat: 'readonly',
  LegacyProcesses: 'readonly',
  CorvetteFormat: 'readonly',
  SysCardCorvette: 'readonly',
  ProcessTable: 'readonly',
  ClaudeUsageStrip: 'readonly',
  PhoneCards: 'readonly',
  PhoneDetail: 'readonly',
}

const shared = {
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
  'no-undef': 'error',
  'no-var': 'error',
  'prefer-const': 'error',
  eqeqeq: ['error', 'smart'],
  'no-implicit-globals': 'off',
}

export default [
  {
    ignores: ['node_modules/**', 'dist/**', 'mockups/**'],
  },
  {
    files: ['main.js', 'preload.js', 'src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: shared,
  },
  {
    files: ['renderer/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: rendererGlobals,
    },
    rules: {
      ...shared,
      // Each widget file's whole purpose is `const Widget = (() => …)()` at top
      // level — a script-scope global other files consume, never used in-file.
      'no-unused-vars': [
        'error',
        { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^[A-Z]' },
      ],
    },
  },
]
