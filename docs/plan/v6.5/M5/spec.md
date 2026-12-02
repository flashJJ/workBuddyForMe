# v6.5 M5 验收与发布 Spec

> 对应 `docs/plan/v6.5/README.md` §5 M5
> 只做验收、收口与发布：不新增功能，发现缺陷按最小修复处理并记录。

## 1. 目标

| 编号 | 交付 | 验收 |
|---|---|---|
| A1 | 全量工程门禁：`pnpm check` | 全绿 |
| A2 | 全量单测：`pnpm test:unit --concurrency=2` | 所有 turbo 任务通过 |
| A3 | 真机矩阵：v6.4 回归 + v6.5 M1–M4 验收脚本 | 逐项 PASS；报告落 `D:\caches\temp` |
| A4 | 版本 bump 6.4.0 → 6.5.0（root + web + desktop + `APP_VERSION`） | `pnpm sync-version:check` 通过 |
| A5 | 发行说明 `docs/roadmap/v6.5.0-release-notes.md`、路线图索引、方案状态收尾 | 文档与实现一致，无夸大 |
| A6 | 版本博客 `blog/v6.5/` 4 篇 | 脱敏、去编年史、知识点化 |
| A7 | 合并 `plan/v6.5` → `main` 并推送 tencent / gitea | 两处远端一致 |
| A8 | tag `v6.5.0` | **执行前必须经用户确认** |

## 2. 验收口径

### 2.1 门禁

- `pnpm check`：typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计；
- `pnpm test:unit --concurrency=2`：turbo 全包单测；
- 环境类失败与回归失败分开记录，不放宽门禁。

### 2.2 真机矩阵（CDP，双窗口）

| 组 | 脚本 | 覆盖 |
|---|---|---|
| v6.4 回归 | `wbfm-m5-matrix.mjs` | 窗口、语音出口、跨窗同步、场戏、canvas/heap |
| M1 ASR | `wbfm-v65-m1-verify.mjs` | 双窗交替武装、撤销停采、关窗回落（真实麦克风） |
| M2 驻留 | `wbfm-v65-m2-runtime.mjs` / `wbfm-v65-m2-restore.mjs` | 置顶、静音记忆、重置位置、启动恢复 |
| M3 轻打扰 | `wbfm-v65-m3-mute.mjs` / `wbfm-v65-m3-quiet.mjs` | 静音按钮/落盘、勿扰 0 播报与恢复 |
| M4 体验 | `wbfm-v65-m4-ui.mjs` | 最小宽度布局、Tab/Enter、焦点样式、性能、落盘 |

### 2.3 发布物

| 文件 | 内容 |
|---|---|
| `package.json` / `apps/web` / `apps/desktop` / `packages/shared/src/version.ts` | 6.5.0 |
| `docs/roadmap/v6.5.0-release-notes.md` | 一句话、亮点、升级说明、已知边界、验证、数据与兼容、延伸阅读 |
| `docs/roadmap/README.md` | 当前状态与版本索引新增 v6.5 行 |
| `docs/plan/v6.5/README.md` | 状态收尾（M5 完成，tag 待确认） |
| `blog/v6.5/B01–B04` | 麦克风租约、窗口驻留、轻打扰门控、验收与工程化 |

## 3. 风险

| 风险 | 对策 |
|---|---|
| 真机脚本依赖 dev server 与 Electron CDP | 先确认 42337/42338 在线；失败区分环境问题 |
| 矩阵受上一轮窗口尺寸影响 | 跑矩阵前关闭私聊窗，保证初始状态干净 |
| 勿扰测试改用户语音设置 | 测试前后读写原始值并恢复 |
| tag 触发安装包与 Release 流程 | 未经用户确认不打 tag、不 push tag |
