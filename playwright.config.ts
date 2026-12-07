import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/e2e', workers: 1, use: { baseURL: 'http://127.0.0.1:4179', viewport: { width: 390, height: 844 } },
  webServer: { command: 'pnpm exec tsx tests/e2e/server.ts', url: 'http://127.0.0.1:4179/health/ready', reuseExistingServer: false, timeout: 30000 },
});
