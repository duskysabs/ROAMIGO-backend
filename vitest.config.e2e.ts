import { defineConfig } from 'vitest/config';
import tsconfigPaths from 'vite-tsconfig-paths';

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    env: {
      NODE_ENV: 'test',
      ROAMIGO_HTTP_TEST_MODE: 'true',
      DATABASE_URL: 'postgresql://http_tests:http_tests@127.0.0.1:5432/http_tests',
    },
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
  },
});
