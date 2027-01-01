import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    // v7.70 ARC-06：i18n 运行时与词典拆分独立入口，供客户端按语言按需加载
    i18n: 'src/i18n/index.ts',
    'i18n-runtime': 'src/i18n/runtime.ts',
    'i18n-zh-CN': 'src/i18n/zh-CN.ts',
    'i18n-en-US': 'src/i18n/en-US.ts',
  },
  format: ['esm', 'cjs'],
  // v7.70 ARC-06：i18n 单语言入口必须各自独立 tree-shake（splitting 会把 zh/en 消息合并进
  // 共享 chunk，导致只加载中文时仍携带英文词典）；关闭 splitting，各入口自包含。
  splitting: false,
  sourcemap: true,
  clean: true,
  dts: false,
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }),
  // v7.70 ARC-05：zod 是纯 JS 依赖，外置后由宿主（webpack/Node）单实例解析，
  // 避免每个 workspace 包各内联一份 Zod runtime（客户端曾出现 3 份，约 170KB）。
  external: [/^@wbfm\//, 'zod'],
});
