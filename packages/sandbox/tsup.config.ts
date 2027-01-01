import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  sourcemap: true,
  clean: true,
  dts: false,
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }),
  // v7.70 ARC-05：zod 外置，交由宿主单实例解析（不内联运行时）
  external: [/^@wbfm\//, 'koffi', 'zod'],
});
