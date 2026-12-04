# v6.14 任务清单

> 状态：🚧 方案已确认，M0 起待实施。目标：清理 v6.13 过渡开关、让内容可见、补真机硬验收、收口客串遗留。
> 顺序：M0 清零 → M1 可见 → M2 真机 → M3 客串 → M4 发行；M2 真机未通过不发版。

## 现状核对（v6.13 之后）

| 能力 | 现状 | v6.14 要补 |
|---|---|---|
| 写入口 | `LEGACY_DIRECT_WRITE` + `P9` 规则仍在 | 删除开关、presence 分支与规则 |
| 内容可见 | `problems` 只进控制台；包来源/许可不可查 | 内容与注册表面板（只读） |
| 真机验收 | 单测级长跑与 web E2E | 五人构图、三路径清理、60 轮资源计数 |
| 客串声音 | 角色卡 `voice` 未被消费 | `speakerSid` 映射到 cast |
| Live2D 客串 | 模型会渲染但无入场/退场 | 显式降级（席位保留、画外音） |
| 焦点/镜头 | 客串目标可用但无用例 | 回归用例固化 |

## M0 过渡开关清零

- [x] **T0.1** 删除 `apps/web/src/features/stage/session/legacy-write.ts` 与 `session/index.ts` 导出。
- [x] **T0.2** `performance-session.ts` 去掉 legacy 条件，`submit()` 只走「裁决 → writer」；presence 去掉 `playBehavior` legacy 分支。
- [x] **T0.3** 删除 `scripts/check-patterns.mjs` 的 `P9-legacy-stage-write` 规则，重写 `.patterns-baseline.json`。
- [x] **T0.4** 更新 `ownership.md` 与 v6.13 留档的「v6.14 删除」表述；全仓 0 处 `LEGACY_DIRECT_WRITE`。

## M1 内容包体检面板

- [x] **T1.1** `PropContent` 增加 `packs: { id, version }[]`，core 聚合与既有测试同步。
- [x] **T1.2** `usePropContent` 透出 `packs`；`useSceneContent` 增加 `problems`（失败原因可见）。
- [x] **T1.3** 新增 `settings/script/content-packs-panel.tsx`：版本、启用包、道具/场景组/客串计数、许可聚合、问题列表；挂进 `ScriptSchedulePanel`。
- [x] **T1.4** i18n 中英文案 + 面板渲染测试（正常/空/失败三态）。

> M1 落地：`PropContent` 新增 `packs`（core 按 id 排序聚合，空快照带 `packs: []`）；web `usePropContent` 透出 `packs`，`useSceneContent` 新增 `problems`（`content:invalid` / `content:unavailable`）；设置 → 剧本新增只读「内容与注册表」：`ContentPacksView` 负责渲染（可直接测三态），`ContentPacksPanel` 负责读注册表；中英文案在 `settings.script.content.*`。

## M2 真机矩阵与长跑

- [x] **T2.1** web E2E：五人剧本构图 + `__stageDebug.session` 断言（3 常驻 + 2 客串、缩放生效）。
- [x] **T2.2** web E2E：退出/重播/打断三路径，清理后 `claims` 为空、客串不残留。
- [x] **T2.3** 60 轮会话循环用例：claims/entries 清零、帧冲突汇总 ≤20（`session/__tests__/longrun.test.ts`）。
- [ ] **T2.4** `M2/desktop-matrix.md` 真机清单（GPU/几何/贴图计数、五人构图、缩放 0.8–1.6、隐私模式），结果写入发行说明。**清单已建；真机执行与计数记录待补（发布硬门禁）**。

> M2 落地：`tests/e2e/stage-session-v614.spec.ts` 通过（4.8m，2/2）：5 个 `stage-actor`、面板客串、`__stageDebug.session` 的 `scene:center/body:upperBody/scale:center`、重播不残留、打断后 claims 清空、退出后 debug 卸载；测试注入走 `/api/testing/pet-journal` 新增的 `scene` 字段（仅 `WBFM_MOCK_AI=1`）。真机清单已建 `M2/desktop-matrix.md`，资源计数与五人构图执行记录待真机填写后写入发行说明。

## M3 客串遗留

- [x] **T3.1** 角色卡 `voice.speakerSid` 映射到 `StageCastMember.voicePreference`，台词按客串声线念。
- [x] **T3.2** Live2D 客串：保留席位映射、不渲染模型，记 `guest:model:live2d-unsupported:<id>` 降级（画外音）。
- [x] **T3.3** 焦点/镜头：客串作为 `camera target` 时正确特写；未说话客串不被观众偏好抢占；补回归用例。

> M3 落地：`SceneGuest` 新增可选 `voice`（中英 schema），`resolveSceneGuests` 用角色卡补全，`buildScriptCast` 写入 `voicePreference`；Live2D 客串保留 `slotByActor` 映射但不进 members/排期，`ScriptCast.problems` 经 `castProblemsToIntents` 进会话降级与舞台降级条；`cueToIntents` 的 camera target 支持客串，导演台用例锁定「客串特写优先于观众镜头偏好」。为守目录预算，`BEAT_MAX_MS/idSchema` 与客串契约拆到 `packages/shared/src/schemas/script/scene/`。

## M4 文档与发行

- [x] **T4.1** `ownership.md` 定稿（单一写入口）。
- [x] **T4.2** v6.14.0 发行说明（含真机矩阵结果、Live2D 客串边界）。
- [x] **T4.3** roadmap 索引与计划状态更新；`pnpm check`、`pnpm test`、`pnpm sync-version:check` 全绿。

> M4 落地：`ownership.md` 补「v6.14 定稿」；发行说明 [v6.14.0](../../roadmap/v6.14.0-release-notes.md) 已写（真机门禁单列「待签收」，签收前不打 tag）；roadmap 索引/计划状态更新；版本号同步 6.14.0。T2.4 真机矩阵仍是发布前置条件。

## 边界与顺序

- 本版不新增 cue / 原语 / 玩法；面板只读，不做内容包安装与启停（v6.15）；
- 真机清单未通过则不发版；删 legacy 后以 v6.13.0 tag 作为回退点。
