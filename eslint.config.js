import tseslint from 'typescript-eslint';
export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '.data/**', '**/.next/**', '**/next-env.d.ts'] },
  ...tseslint.configs.recommended,
  { files: ['packages/core/src/**'], rules: { 'no-restricted-imports': ['error', { patterns: ['node:*', 'fs', 'path', 'crypto', 'pg', 'drizzle-orm*', '@stowly/db', '@stowly/workflows', '@stowly/connectors'] }], 'no-restricted-globals': ['error', 'process', 'Buffer', 'fetch'], 'no-restricted-properties': ['error', { object: 'Math', property: 'random' }] } },
);
