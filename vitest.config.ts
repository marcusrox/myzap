import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['apps/api/test/**/*.test.ts'], setupFiles: ['apps/api/test/no-network.ts'], testTimeout: 30000 } });
