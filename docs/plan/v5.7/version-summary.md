# v5.7 版本总结：在身边，被看见（合并 v5.6）

> 状态：代码完成并收口为 v5.7.0（2026-11-28）；v5.6「在身边」并入本版发布
> 关联：[v5.7 选题](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md) · [v5.6 方案](../v5.6/README.md)
> 基线：v5.5.0；`LATEST_SCHEMA_VERSION` 保持 60，零迁移

## 1. 这一版做了什么

一次发布交付两个主题：v5.6 让桌宠“在身边”，v5.7 让桌宠“被看见、可被集成”。

| 主题 | 能力 | 落地 |
|---|---|---|
| v5.6 | 在场基线 | 4Hz 鼠标/空闲/锁屏采样；active/working/idle/away 四态与滞回；`pet:presence` IPC |
| v5.6 | 隐私门 | 默认关闭；显式开启；手动保护；锁屏 away；右键/托盘暂停 |
| v5.6 | 首启 60 秒 | 服务就绪先开桌宠，再建主窗/onboarding；`pet-first-run.json` |
| v5.6 | 工作态身体化 | thinking→托腮、working→伏案、waiting→叉腰、error→炸毛、success→鞠躬 |
| v5.6 | 舒适控制 | 缩放 0.6–1.5、不透明度 0.2–1、安静模式 |
| v5.7 | 打字节奏 | `uiohook-napi` 可选原生钩子；只统计按键次数/连续输入；头顶三点指示 + 伏案行为；默认关闭 |
| v5.7 | Pet MCP | 7 工具、独立 Bearer、默认关闭、`/pet/status` `/pet/command`、限流与 JSONL 审计 |
| v5.7 | OBS 透明源 | `/pet/obs?token=` 只读页；未启用 404、token 无效 403；无气泡/字幕/菜单/SSE |
| v5.7 | 工程收口 | `lib/server/pet`、`computer/control` 子域；行数/结构/循环门禁通过 |

## 2. 关键决策

| # | 决策 | 结果 |
|---|---|---|
| D1 | 版本拆分 | v5.6 与 v5.7 代码完成，合并为 `v5.7.0` 一次发布 |
| D2 | 原生钩子 | spike `uiohook-napi` 通过；最小 N-API 不做 |
| D3 | Pet MCP 拓扑 | 复用本机 control channel `/pet/*`，不新开端口 |
| D4 | OBS token | 独立长期 token + 手动轮换，默认关闭 |
| D5 | MCP 权限 | 不能改 presence/隐私/键入；只开关桌宠、说话、动作、舒适、换模型 |
| D6 | 凭证存储 | 数据根 `pet-endpoints.json`（0600 原子写），零迁移 |

## 3. 验证

- `pnpm check` 全绿：typecheck、lint、行数、结构、循环依赖、MSW、ASCII、资产、表面层级、E2E 隔离、缺陷回归、模式审计。
- 单测：shared 491、desktop 292；core/web 全量通过；新增 typing/端点/MCP/OBS/SearXNG 定向用例。
- `pnpm --filter @wbfm/web build` 通过，`/pet/obs` 动态路由编译成功。
- CDP/Playwright 自动化验收：A0–A5 共 24 项 PASS（`scripts/verify/v5.7-acceptance.mjs`）。
- 真机修复：
  - Electron 45 `getSystemIdleState(0)` 抛 `Invalid time value` → 改 1s 阈值 + 采样降级；
  - 打字只发状态事件 → 补同态 typing 边沿事件；
  - SearXNG 旧容器挂载复用 + 慢引擎探针 → 挂载校验重建 + `/healthz`/单引擎探针。

## 4. 兼容与迁移

- 零迁移：`LATEST_SCHEMA_VERSION = 60`；旧库/旧备份默认值补齐。
- presence、打字、MCP、OBS 全部默认关闭，升级后行为不变。
- 旧客户端不调用新 IPC/MCP 时桌宠行为不变；Web 页面跨平台行为不变。
- 桌面端仍为 Windows 10/11 x64。

## 5. 已知限制

- 打包态人工验收未完成：原生钩子五项、OBS 浏览器源 Alpha、Defender/反作弊/卸载残留、4h 长跑。
- 打字指示为本地聚合，不区分应用；安静模式隐藏。
- OBS 仅只读画面，不含语音/字幕/交互。
- dev 页面切换 10s+，本版先记录，随后单独处理开发性能。
- `pet-manager.ts` 与 `pet-stage.tsx` 仍保留行数白名单。

## 6. 提交

- `96e862d5` M7 打字节奏与原生钩子 spike
- `f7f8bd4a` M8 Pet MCP 端点与 7 工具
- `0ab582b4` M9 OBS 透明只读源与端点设置
- `a47d3d2e` 设置页支持复制 MCP token
- `e9a2da60` 修复在场采样锁屏检测主进程崩溃
- `1a071357` 打字节奏可见反馈与 SearXNG 一键启动
