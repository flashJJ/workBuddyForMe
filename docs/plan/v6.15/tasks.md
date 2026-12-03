# v6.15 任务清单

> 状态：🚧 开工。目标：会话快照可复现、内容包可管理、客串卡可编辑、生成质量可读。
> 顺序：M0 复现 → M1 内容 → M2 客串 → M3 质量 → M4 发行。每一步先跑 `pnpm check` 与定向测试，里程碑结束跑 `pnpm test` 并提交。

## 现状核对（v6.14 之后）

| 能力 | 现状 | v6.15 要补 |
|---|---|---|
| 会话观测 | 面板 + `__stageDebug.session` 只有当下快照 | 快照导出/导入与只读回放 |
| 内容可见 | 体检面板只读，启停在服务端目录 | 本地包列表可启停、可查校验和 |
| 客串卡 | 手写 JSON，加载时统一校验 | 编辑器 + 保存前预检 |
| 生成质量 | 质量面板展示单场 | 失败原因聚合、原语覆盖、降级 Top N |

## M0 会话快照与只读回放

- [x] **T0.1** shared：`performance/session/snapshot.ts` 定义 `SessionSnapshotDocument`、`serializeSessionSnapshot`、`parseSessionSnapshot(Json)`、`replaySessionSnapshot`。
- [x] **T0.2** shared 单测：导出→解析往返 claims/entries 逐项一致；格式/版本/字段非法逐条报错；回放投影 conflicts/degraded 计数正确。
- [x] **T0.3** 内容版本标记：`usePropContent` / `useSceneContent` 加载成功写模块级 `contentVersion`，导出读取，不额外发请求。
- [x] **T0.4** `performanceSession.loadReplay/getReplay/clearReplay`：只写诊断槽位，不经 `submit()`，不调用 writer。
- [x] **T0.5** 舞台「演出会话」面板：导出快照 / 导入回放 / 清除回放 + 错误提示 + 步骤列表；`__stageDebug.replay` 暴露同一份回放。
- [x] **T0.6** web 单测：导入后步骤展示、非法 JSON 报错、导入不改变 live claims；`pnpm check` + 定向 `pnpm test`。

> M0 落地：shared 快照契约放在 `performance/session/` 子域（`performance/` 直接文件已满 12）；`SessionSnapshotDocument` 带 `format/version/exportedAt/contentVersion`，解析错误按 `snapshot:*` 聚合；`replaySessionSnapshot` 纯函数投影步骤。web 侧 `performanceSession` 新增诊断槽位（`loadReplay/getReplay/clearReplay`，不经过 `submit()` 与 writer），舞台会话面板提供导出/导入/清除，`__stageDebug.replay` 可断言。内容版本由 `apps/web/src/features/avatar/content-version.ts` 记录（道具包 + 场景包），导出不额外发请求。决策：导入入口放舞台会话面板而非设置页——设置与舞台是不同路由/窗口，内存态无法共享。

## M1 内容包管理

- [x] **T1.1** 服务端：包列表（来源目录、版本、许可、校验和、启停状态）与启停接口。
- [x] **T1.2** web：内容面板升级为可管理列表，启停后提示「下一次挂载生效」。
- [x] **T1.3** 非法包拒绝：启停与加载同一套统一校验器，原因逐条展示。
- [x] **T1.4** 单测：启停状态机、非法包拒绝、面板四态。

> M1 落地：`prop-content` 服务新增 `listPacks()`（prop-pack + scene-pack，含停用包），行为 `{ sourceDir: capabilities/<id>, checksums, licenses, counts, problems, lastError }`；新增 `GET /api/prop-content/packs`（`/api/content-packs` 已被 v2.18 知识内容包占用，不复用）。启停直接复用既有 `POST /api/capabilities/<id>/enable|disable`，不新增第二条启停路径；舞台在下一次挂载时使用新集合。有问题的停用包在 UI 禁用「启用」并逐条展示 `problems`。web 侧 `ContentPacksView`（体检摘要）保留，新增 `ContentPackManager` 管理与纯视图测试（6 例）。

## M2 客串角色卡编辑器

- [x] **T2.1** 契约：编辑器表单状态 → `GuestCard` 草案的纯函数（模型/名字/声音/默认尺寸）。
- [x] **T2.2** 编辑器 UI：选择、校验、预览、导出 `guests.json`。
- [x] **T2.3** 保存前 `validatePerformanceRefs` 预检，失败逐条原因。
- [x] **T2.4** 单测：合法产物通过、非法产物拒绝、导出内容稳定。

> M2 落地：`settings/script/guests/guest-card-model.ts` 提供 `draft → GuestCard` 纯函数（`guestCardSchema` 形状校验 + `validatePerformanceRefs` 形象登记校验，错误按 `guest:*` 汇总）与 `buildGuestPack`；编辑器 `guest-card-editor.tsx` 提供 id/形象/名字/声线/入场尺寸表单、已添加列表与移除，导出 `guests.json` 草案（默认下载，测试注入 `onExport` 捕获）。形象选项复用 `GUEST_MODELS`（内置 VRM + 内置 Live2D，从 avatar barrel 导出）；声线用 `KOKORO_VOICE_OPTIONS` 并自动带 `voice` 名。挂在设置 → 剧本「内容与注册表」下方，不写注册表、不自动安装。

## M3 生成质量报告

- [x] **T3.1** 失败原因聚合（未登记 actor/prop/scene/guest、时间窗、节奏）。
- [x] **T3.2** 原语覆盖报告（pose/behavior/motion 从未上台清单）。
- [x] **T3.3** 降级 Top N + 导出 JSON。
- [x] **T3.4** 单测与质量面板接线。

> M3 落地：shared 新增 `performance/quality/report.ts`（`summarizeGenerationQuality`：失败原因按 actor/prop/scene/guest/timing/rhythm/primitive/provider/other 聚合、原语覆盖遍历 branch/sequence、降级 Top N 走统一引用校验器）。服务端用进程内环形缓冲记最近 20 次生成结果（定时 tick + 手动生成写入，重启清空；不新增数据库迁移），新增只读 `GET /api/pet/script/quality/generation`；装配时把已启用内容包的道具/场景组/客串并入引用目录，避免误报。设置→剧本新增「生成质量」面板（窗口、失败原因、覆盖、降级 Top N、导出 JSON）。i18n 拆到 `settings-generation.ts` 守 300 行门禁。

## M4 文档与发行

- [x] **T4.1** 快照格式契约与内容包格式文档。
- [x] **T4.2** v6.15.0 发行说明。
- [x] **T4.3** roadmap 与计划索引更新；`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

> M4 落地：新增 [contracts.md](./contracts.md)（快照字段/错误码/只读保证 + 内容包结构/校验/管理接口 + 质量报告）；发行说明 [v6.15.0](../../roadmap/v6.15.0-release-notes.md) 已写，明确「v6.14.0 未单独 tag，随 v6.15.0 一并发布；真机矩阵仍是发布硬门禁」；版本号同步 6.15.0；roadmap 与计划索引更新。

## 边界与顺序

- 快照只读回放，不写回舞台；导入不产生 writer 调用；
- 内容包只做本地目录与启停，不做在线分发；
- 编辑器只产出草稿，不自动安装；
- 每里程碑一个 commit，不推送远端、不合 main。
