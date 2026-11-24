import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Windows 真机沙箱用例包含进程启动与 ACL 操作
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
