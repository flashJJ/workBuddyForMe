import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  sourcemap: true,
  clean: true,
  dts: false,
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }),
  // v7.70 ARC-05：zod 是纯 JS 依赖，外置后由宿主（webpack/Node）单实例解析，
  // 避免每个 workspace 包各内联一份 Zod runtime（客户端曾出现 3 份，约 170KB）。
  external: [/^@wbfm\//, 'zod'],
});
