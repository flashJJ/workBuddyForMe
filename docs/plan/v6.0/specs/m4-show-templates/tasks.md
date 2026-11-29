# M4 任务清单

> 规格：[spec.md](./spec.md)。按顺序执行，每步跑定向测试。

## 模板契约

- [x] T4.5a 新建 `templates/types.ts`：`ShowTemplateParams` / `ShowTemplateResult` / `ShowTemplateParamError` / 常量
- [x] T4.5b 新建 `templates/common.ts`：cast 归一化、主题 hash、位置表、beat 工具
- [x] T4.5c 新建 `templates/validate.ts` + `templates/index.ts`：参数校验与 `renderShowTemplate` 分发
- [x] T4.5d `performance/index.ts` 导出 templates

## 四个模板

- [x] T4.1 `templates/dialogue.ts`：台词/表情/手势/走位/镜头
- [x] T4.2a `templates/song-plan.ts`：`songBeatPlan`（BPM/小节/强拍）
- [x] T4.2b `templates/song.ts`：BGM + 口型对齐 + 手势 + 麦克风
- [x] T4.3 `templates/dance.ts`：4×8 步 sequence + 走位 + cool 灯光，8 个不重复动作
- [x] T4.4 `templates/skit.ts`：2–3 人 + pair + give + facing 对视

## 道具与样例

- [x] 新增 `microphone()` 到 `scripts/avatar/generate-props.mjs`，支持 `--only`
- [x] 生成 `apps/web/public/props/microphone.glb`
- [x] `prop-manifest.ts` 注册 `microphone`
- [x] 新建 `scenes/templates.ts` 4 个样例并并入 `BUILT_IN_SCENES`
- [x] 更新 golden 快照与注册表计数

## 测试与文档

- [x] `templates.test.ts`：校验 / dialogue / song 节拍
- [x] `templates-stage.test.ts`：dance / skit / 参数化
- [x] 更新 `04-milestones-and-tests.md` §6 状态与 M5 边界
- [x] `pnpm check` + `pnpm test:unit` 全绿
- [x] 提交 `feat(script): 演出类型模板（M4）`，仅推 `tencent`
