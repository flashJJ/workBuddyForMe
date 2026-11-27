# v5.6 选题：在身边（草案）

> 状态：实施中（2026-11-27，M1–M5 已落地，M6 验证中）
> 主题：**在身边**——桌宠在场基线、首启 60 秒、工作态身体化与舒适控制
> 来源：[scheduled/v5.6-14](../../roadmap/scheduled/v5.6-14-pet-presence.md)
> 关联：[规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 基线：v5.5.0 已发布，`LATEST_SCHEMA_VERSION = 60`；本版预计**零迁移**
> 拆版：v5.6 做「在场」；「被看见」（打字增强、Pet MCP、OBS）拆到 v5.7

## 1. 一句话

v5.6 不再要求用户先开口：桌宠根据鼠标活动、系统空闲与工作信号，在用户安静工作时也保持“在场”；同时把首启顺序改成先见到角色、再配置 AI，并让工作状态用身体而不是只靠气泡表达。

## 2. 为什么拆两版

| 能力 | 风险 | 放 v5.6 | 放 v5.7 |
|---|---|---|---|
| 在场基线（鼠标/空闲/工作信号） | 低：无原生依赖、无新端口 | ✅ | — |
| 隐私门（默认关闭/暂停/锁屏） | 中：需要评审与文案 | ✅ | — |
| 首启 60 秒 | 中：改启动顺序，需回归 onboarding | ✅ | — |
| 工作态身体化 | 低：复用现有动效 | ✅ | — |
| 舒适控制（缩放/透明度/安静） | 低：设置 + 窗口参数 | ✅ | — |
| 打字增强（原生钩子） | 高：ABI/杀软/反作弊 | — | ✅ spike |
| Pet MCP（控制通道） | 中高：新公网面/权限/审计 | — | ✅ |
| OBS 透明源 | 中：独立只读页/token | — | ✅ |

理由：四类风险（原生钩子、公网面、独立渲染、启动顺序）不应在同一个版本里同时引入；v5.6 先用零原生依赖的方案拿到“在场”收益，v5.7 再补集成能力。若 v5.7 的原生钩子 spike 失败，直接保留 v5.6 基线，不阻塞 MCP/OBS。

## 3. 范围

### 3.1 v5.6「在身边」

| ID | 能力 | 关键交付 |
|---|---|---|
| S1 | **在场基线** | `PetActivitySampler`（4Hz 鼠标/空闲/锁屏）+ `PresenceEngine` 四态（active/working/idle/away）+ 滞回 + `pet:presence` IPC |
| S2 | **隐私门** | 默认关闭、设置页显式开启、托盘/右键暂停、锁屏/休眠/勿扰自动暂停、手动隐私模式；只取聚合，不落原始输入 |
| S3 | **首启 60 秒** | server 就绪 → 先开桌宠 → 再建主窗/onboarding；`pet-first-run.json` 一次性打开；首次摸头本地计数 |
| S4 | **工作态身体化** | `PetWorkView` → 思考/写作/等待/错误/完成；优先复用现有 behavior，最多新增 3 个 |
| S5 | **舒适控制** | 连续缩放（0.6–1.5）+ 不透明度（0.2–1）+ 安静模式；命中区随缩放重算 |
| S6 | **质量与发布** | 门禁、定向单测/E2E、4h 长跑、文档、发行说明、blog、tag |

### 3.2 v5.7「被看见」（后续）

| ID | 能力 | 关键交付 |
|---|---|---|
| S7 | **打字增强** | 原生输入钩子 spike（`uiohook-napi` / 最小 N-API）；通过则加键入速率/连续输入段，不通过则放弃 |
| S8 | **Pet MCP** | 7 个工具、独立 Bearer token、默认关闭、复用本机控制通道 `/pet/*`、限流与审计 |
| S9 | **OBS 透明源** | `/pet/obs` 只读页、独立 token、无气泡/字幕/菜单、默认关闭 |

## 4. 不做（Non-Goals）

- Tauri 重写工作台、桌宠壳解耦；
- macOS/Linux 桌宠、移动端、Win7 兼容；
- 3D 手办资产、AI 生成皮肤、在线试玩；
- 密码框自动识别作为 v5.6 门槛；
- 原始键值/窗口标题/屏幕内容采集，云端上传；
- 自动批准、无人值守下的桌宠写操作；
- 公开分发、官网、增长曲线、假冒站公告；
- 改变主窗 chat/voice 唯一订阅者与桌宠瘦终端定位。

## 5. 里程碑

| 阶段 | 内容 | 验收 |
|---|---|---|
| M0 | 评审本文与 D1–D8；隐私评审；冻结范围 | 范围、默认值、优先级、指标冻结 |
| M1 | 信号层 Tier 1 + PresenceEngine + IPC + 设置 + 单测 | 启用后 5s 鼠标活动 → active；120s → away；禁用 1s 内停采；CPU < 0.3% |
| M2 | PrivacyGate + 暂停/锁屏/勿扰 + 手动隐私模式 | 暂停 1s 内生效；锁屏不表演；日志无样本 |
| M3 | 首启顺序 + 首次互动 + onboarding 文案 | 干净 userData、无 Key：60s 内可见桌宠并完成首次摸头；不阻塞 onboarding |
| M4 | 工作状态映射 + 3 个以内新行为 | 思考/写作/等待/错误/完成可区分；审批点击不自动批准 |
| M5 | 缩放/透明度/安静模式 + 命中区回归 | 重启保持；缩放后点击穿透正常；Linux opacity no-op |
| M6 | 质量收口与发布 | `pnpm check`、定向 E2E、4h 长跑、文档/发行说明/blog |

v5.7 的 M7–M10 见 [tasks.md](./tasks.md#v57-被看见)。

## 6. 待定项（M0 决策）

| # | 决策 | 建议结论 |
|---|---|---|
| D1 | 是否按两版拆分 | **已确认：是**；v5.6 在场，v5.7 端点 |
| D2 | Tier 2 输入钩子选型 | 先 spike `uiohook-napi` 与最小 N-API；不通过只保留 Tier 1 |
| D3 | 桌宠控制走现有 control channel 还是新端口 | **复用现有通道**，加 `/pet/*` 命名空间 |
| D4 | OBS token 生命周期 | 长期 token + 手动轮换 + 默认关闭；只在设置页展示 |
| D5 | 密码框自动识别是否进 v5.6 | **已确认：不进**；v5.6 手动隐私模式，检测另立 spike |
| D6 | 设置入口位置 | **已确认：现有 avatar 面板的「陪伴」小节**；独立面板另议 |
| D7 | 工作态新增行为数量 | 最多 3 个；优先复用 IDLE/SLEEP/LOOK/WAVE |
| D8 | `pet_update_settings` 是否允许改 presence | **不允许**；MCP 只能改视觉/舒适字段 |
| D9 | 首启是否强制打开桌宠 | **已确认：强制打开一次**；用户主动关闭后不再自动打开 |

## 7. 风险

| 风险 | 应对 |
|---|---|
| 隐私观感 | 默认关闭、显式开启、只取聚合、暂停入口、隐私说明 |
| 首启顺序影响 onboarding | feature flag；保留旧顺序 fallback |
| 缩放/透明度平台差异 | Windows 先行；不支持时 no-op |
| presence 与睡眠/剧本冲突 | presence 只影响 idle 层；不打断剧本/语音/坐姿/道具 |
| 工作态误报 | 先做 4 态；阈值与灵敏度可调；抽检验收 |
| 范围膨胀 | 两版拆分；Non-Goals 冻结；v5.7 可砍 S7 |

## 8. 进度

- [x] M0 评审（2026-11-27）：两版拆分、默认关闭、首启强制打开一次、设置放现有形象面板已确认。
- [x] M1 在场基线：`presence/activity.ts` 4Hz 采样、`presence/engine.ts` 四态滞回、`pet:presence` IPC、`usePetPresence`。
- [x] M2 隐私门：`presence/runtime.ts` 统一净化/暂停/锁屏 away；设置页陪伴开关、灵敏度、隐私模式；右键菜单与托盘均已提供「暂停陪伴信号」。
- [x] M3 首启 60 秒：`openFirstRunPet` 在服务就绪后先开桌宠，再建主窗；`pet-first-run.json` 记录 openedAt/closedByUser/firstInteraction。
- [x] M4 工作态身体化：thinking→chin-rest、working→work-focus、waiting→hands-on-hips、error→scold-fat、success→bow；剧本播放期间不抢占。
- [x] M5 舒适控制：`petScale` 0.6–1.5、`petOpacity` 0.2–1、安静模式（隐藏气泡/字幕、暂停自动朗读与主动搭话）。
- [ ] M6 质量收口与发布：`pnpm check` 与定向单测已通过；E2E/4h 长跑/发行说明待 CI 与发布步骤。

### 实施记录

- 子域：`apps/desktop/src/main/pet/presence/`（activity/engine/runtime/first-run）、`apps/web/src/features/pet/stage/presence/`（comfort/presence/runtime）、`apps/web/src/features/voice/settings/pet/`（设置组件）。
- 契约：`packages/shared/src/pet/presence.ts`、`pet/types.ts`、`pet/bridge.ts`、`schemas/media/voice/pet.ts`。
- 行数门禁：`pet-manager.ts` 与 `pet-stage.tsx` 已登记临时白名单（到期 v5.6.1），其余新增文件均 ≤ 300 行。
- 验证：`pnpm check` 全绿；定向单测覆盖 presence 引擎/采样、首启打开与失败降级、托盘/右键暂停、设置 UI、onboarding；未本地构建安装包，E2E 与 4h 长跑留待 M6/CI。

## 9. 关联

- 来源方案：[v5.6-14-pet-presence](../../roadmap/scheduled/v5.6-14-pet-presence.md)
- 调研报告：`deliverables/kurocat-vs-wbfm-pet/kurocat-vs-wbfm-pet.html`（本地，未提交）
- 桌宠现状：[desktop-pet-implementation-v5.2](../../learn/desktop-pet-implementation-v5.2.md)
- 路线图：[docs/roadmap](../../roadmap/README.md)
