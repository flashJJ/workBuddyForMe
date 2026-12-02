# v6.4 M5 验收与发布 Spec

> 对应 `docs/plan/v6.4/README.md` §5 M5
> 只做验收、收口与发布：不新增功能，发现缺陷按最小修复处理并记录。

## 1. 目标

| 编号 | 交付 | 验收 |
|---|---|---|
| A1 | 全量工程门禁：`pnpm check`、`pnpm test:unit --concurrency=2`、`pnpm sync-version:check` | 全绿；用例数与任务数与 v6.3 基线可比 |
| A2 | 真机矩阵复核 M1–M4 关键路径（窗口、语音出口、跨窗同步、场戏、字幕） | 双窗口 CDP 脚本逐项 PASS |
| A3 | 50 条逐轮语音字幕抽样 + 5 句批量字幕抽样（M4 遗留项） | 气泡与音频起点对齐；批量逐句可见 |
| A4 | 版本 bump 6.3.0 → 6.4.0（root + web + desktop + `APP_VERSION`） | `pnpm sync-version:check` 通过 |
| A5 | 发行说明 `docs/roadmap/v6.4.0-release-notes.md`、路线图索引、`docs/plan/v6.4/README.md` 状态收尾 | 文档与实现一致，无夸大 |
| A6 | 版本博客 `blog/v6.4/` | 按 v6.3 风格，脱敏、去编年史 |
| A7 | 合并 `plan/v6.4` → `main` 并推送 tencent / gitea | 两处远端一致 |
| A8 | tag `v6.4.0`（触发安装包与 Release 流程） | **执行前必须经用户确认** |

## 2. 验收口径

### 2.1 门禁

- `pnpm check`：typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计；
- `pnpm test:unit --concurrency=2`：turbo 全包单测；
- 若某个检查因环境（如 GPU / 端口占用）失败，记录原始输出并区分「环境失败」与「回归失败」，不放宽门禁。

### 2.2 真机矩阵（CDP，双窗口）

| 组 | 检查 |
|---|---|
| M1 窗口 | 双击/命令入口开窗、主窗 URL 与会话不变、frameless 拖拽区/按钮就位、关窗不退出、复开复用、位置落盘 |
| M2 语音出口 | 初始 owner=main；私聊窗 claim 后 owner=pet-chat 且主窗收到 revoked；交替 claim 无重叠；关窗回落 main |
| M3 跨窗同步 | 私聊窗发送后主窗同会话 10s 内一致；私聊窗无工作台控件；「回到工作台」聚焦主窗不关窗 |
| M4 场戏/字幕 | `pet_perform(sceneId)` 回 `completed` 且带 `skipped`；气泡随播放逐段更新；批量 5 句逐句可见 |

### 2.3 抽样

- 逐轮语音：以真实 chat stream + 本地 TTS 跑 50 条短句，逐条比对气泡文本与语音字幕一致、且上屏时刻落在该帧播放起点之后；
- 批量：一条回复含 5 个分句，断言气泡按播放顺序至少出现 4 次不同文本且末句可见；
- 采样过重时可分批（每批 ≤10 条）并在发行说明写明口径与批次。

## 3. 发布物

| 文件 | 内容 |
|---|---|
| `package.json` / `apps/web` / `apps/desktop` / `packages/shared/src/version.ts` | 6.4.0 |
| `docs/roadmap/v6.4.0-release-notes.md` | 一句话、亮点、升级说明、已知边界、验证、数据与兼容、延伸阅读 |
| `docs/roadmap/README.md` | 「当前状态」与版本索引新增 v6.4 行，v6.3 降为上一版 |
| `docs/plan/v6.4/README.md` | 状态改为已发布，补 M5 结论 |
| `blog/v6.4/*.md` | 3–4 篇：独立窗与语音仲裁、跨窗同步、场戏执行、字幕播放对齐 |

## 4. 风险

| 风险 | 对策 |
|---|---|
| 真机脚本依赖 dev server 与 Electron CDP | 复用 v6.3 脚本方式（`/json/list` + `Runtime.evaluate`），脚本用完即删 |
| TTS 抽样耗时 | 分批 + 只保留 JSON 报告与关键截图，不落音频文件 |
| 合并 main 后版本分支残留 | 合并用 `--no-ff`，保留里程碑提交；tag 打在 main 合并提交 |
| tag 触发 Release 流水线 | 未经用户确认不打 tag、不 push tag |
