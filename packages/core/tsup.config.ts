import { defineConfig } from 'tsup';

export default defineConfig({
  // voice 是叶子域（仅依赖外部包，不被 core 其他域引用），独立成入口：
  // 它不聚合进根 barrel（隔离 sherpa-onnx-node 原生模块图），子路径生产条件
  // 指向本入口产物 dist/voice.*；与 index 之间无内部共享代码，不存在多 chunk 类身份副本。
  // event-client 是纯逻辑事件引擎（无 database/原生依赖），供浏览器客户端独立打入口，
  // 避免客户端经根 barrel 拖入 better-sqlite3/@napi-rs/canvas（服务端另用 ./event）。
  entry: {
    index: 'src/index.ts',
    voice: 'src/voice/index.ts',
    'event-client': 'src/event/client.ts',
    'stage-client': 'src/agents/stage/stage-client.ts',
    'relationship-client': 'src/emotion/relationship-client.ts',
    // v4.13：context 是对话/任务/Flow 共用的轻量预算域，独立入口避免聚合进根 barrel
    // 后与 chat/context 形成运行期循环（next start 健康检查 500）。
    context: 'src/context/index.ts',
  },
  format: ['esm', 'cjs'],
  sourcemap: true,
  clean: true,
  dts: false,
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.mjs' }),
  // @napi-rs/canvas（原生 .node）与 tesseract.js（worker/wasm）必须保持外部 require，
  // 不能打进 bundle：内部相对路径与 worker 引导依赖真实包目录结构；
  // ws 含可选原生加速依赖，外部化交给 Node 解析（mpg123-decoder 为纯 JS+内联 wasm，可打包）
  external: [
    /^@wbfm\//,
    'better-sqlite3',
    'sqlite-vec',
    /^@napi-rs\/canvas$/,
    /^tesseract\.js$/,
    'ws',
    'zod',
  ],
});
