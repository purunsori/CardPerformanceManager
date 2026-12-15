import { defineConfig, devices } from '@playwright/test';
import { PRODUCTION_BASE } from './vite.config';

const PORT = 4173;
const HOST = '127.0.0.1';

/**
 * 실제 production 빌드(dist)를 preview 서버로 띄워 GitHub Pages 하위 경로에서 검증한다.
 * 모바일 화면(360x800) 기준으로 실행한다.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://${HOST}:${PORT}${PRODUCTION_BASE}`,
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mobile-chromium',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 360, height: 800 },
      },
    },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --host ${HOST} --port ${PORT} --strictPort`,
    url: `http://${HOST}:${PORT}${PRODUCTION_BASE}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
