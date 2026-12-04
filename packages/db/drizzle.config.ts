import { defineConfig } from 'drizzle-kit';
export default defineConfig({ dialect: 'postgresql', schema: ['./src/schema.ts', './src/auth-schema.ts', './src/chat-schema.ts', './src/events-schema.ts'], out: './.generated', casing: 'snake_case' });
