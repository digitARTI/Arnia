// Configurazione ESLint di Arnia. Vive in tools/lint con le sue dipendenze perché
// typescript-eslint, per le regole che leggono i tipi, ha bisogno di TypeScript fino alla 6.0,
// mentre il progetto è compilato con TypeScript 7. Si lancia dalla radice con `npm run lint`.
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import jsxA11y from 'eslint-plugin-jsx-a11y'
import testingLibrary from 'eslint-plugin-testing-library'
import globals from 'globals'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

// Il renderer e il codice condiviso girano nella sandbox: niente Electron né moduli di Node.
const sandboxImports = {
  'no-restricted-imports': [
    'error',
    {
      paths: [{ name: 'electron', message: 'Il renderer e shared non usano Electron: passa dal preload (window.arnia).' }],
      patterns: [
        { group: ['node:*'], message: 'Il renderer e shared girano senza Node: sposta il codice in src/main.' },
        {
          // Solo i moduli di Node per nome, non un file del progetto che si chiama allo stesso modo (./http).
          regex: '^(fs|path|os|child_process|crypto|net|http|https|url|worker_threads)(/.*)?$',
          message: 'Il renderer e shared girano senza Node: sposta il codice in src/main.',
        },
      ],
    },
  ],
}

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'coverage/**', 'node_modules/**', 'tools/**', 'test-results/**', 'playwright-report/**', 'examples/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: root },
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'tests/**/*.tsx'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/*.tsx'],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ['**/*.tsx'],
    ...jsxA11y.flatConfigs.strict,
  },
  {
    files: ['**/*.tsx'],
    rules: {
      // Un testo lungo in una finestra (guida, poteri, risultati dei casi) è un role="document" raggiungibile con Tab:
      // così lo screen reader lo legge in modalità lettura anche dentro una finestra di dialogo. È voluto.
      'jsx-a11y/no-noninteractive-tabindex': ['error', { tags: [], roles: ['tabpanel', 'document'], allowExpressionValues: true }],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'src/shared/**/*.ts'],
    rules: sandboxImports,
  },
  {
    files: ['tests/**/*.{ts,tsx}'],
    ...testingLibrary.configs['flat/react'],
  },
  {
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      // Le prove di accessibilità guardano proprio il DOM: aria-describedby, le regioni che parlano, i testi
      // nascosti alla vista, dov'è il fuoco. Le query di Testing Library non arrivano lì, ed è voluto.
      'testing-library/no-node-access': 'off',
    },
  },
  {
    // I file .mjs (script e server di prova) non fanno parte del progetto TypeScript.
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { globals: { ...globals.node } },
  },
)
