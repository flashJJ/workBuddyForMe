# M5 验收补课 · 任务清单

> 规格：[spec.md](./spec.md)。按顺序执行，每步跑定向验证。

## 测试种子

- [x] A0a `generation/index.ts` 导出 `PET_SCRIPT_JOURNAL_KEY` / `recordGenerated` / `resolveJournal`
- [x] A0b 新增 `apps/web/src/app/api/testing/pet-journal/route.ts`：`WBFM_MOCK_AI=1` 门禁 + zod 校验 + `recordGenerated` 写入

## 舞台 E2E

- [x] A1 新增 `tests/e2e/stage-script-v60.spec.ts`
- [x] A1a 用例 1：深度链接开演 → 状态卡/台词 → 暂停/继续 → 重播 → 退出
- [x] A1b 用例 2：`stage-tonight` 入口无模型回落 `show.dialogue.sample`
- [x] A1c 用例 3：未知 scene 空场提示 + 退出

## 日记 E2E

- [x] A3 新增 `tests/e2e/pet-journal-v60.spec.ts`
- [x] A3a 用例 1：seed → 列表字段 → 重演跳 `/stage?stage=script&scene=gen.e2e.journal`
- [x] A3b 用例 2：删除 → toast → 条目消失 → API `items` 为空

## 阻塞修复（E2E 首跑发现）

- [x] A6 修复舞台深链 id：`stage-target.ts` 允许点号（`show.*.sample` / `gen.*`）
- [x] A7 修复 dev server 启动：心跳从 `instrumentation.ts` 移到 `ensureServerScheduler`，Edge 不再拉入原生依赖
- [x] A7b `stopServerScheduler` 停止剧场心跳，避免旧定时器访问已关闭数据库
- [x] A7c `generation` 子域 barrel 导出心跳函数，满足结构门禁（禁跨域深引用）

## 文档与门禁

- [x] A4 更新 `docs/plan/v6.0/04-milestones-and-tests.md` §7 T5.3/T5.4 与 §8 真机清单
- [x] A5a `pnpm check`
- [x] A5b `pnpm test:unit`
- [x] A5c 定向 E2E：`stage-script-v60.spec.ts` + `pet-journal-v60.spec.ts`（5 passed）
- [x] A5d 提交 `test(script): 舞台脚本与剧场日记 E2E（M5 验收）`，仅推 `tencent`

## 真机采样（2026-11-30）

- [x] R1–R8 实机跑完；修复后复测 PASS 7 / FAIL 1（R5 为 v6.1 限制，明细见 `04-milestones-and-tests.md` §8.2）
- [x] F1 加载幕在模型就绪前统一显示「正在准备演出…」
- [x] F2 warm/spot 灯光改 `screen`，深色背景可见
- [x] F3 开场按 `scene.stage.positions` 落位 + `near` 最小间距 0.3 + 落点避让
- [ ] F4 3D 道具层（v6.1）
- [x] F5 排查舞台内存：JS heap 307→273MB（移除全 VRM 舞台的空 Live2D 画布），无持续增长；打包态纹理内存待复核
- [ ] F6 skit/dance/song 动作降级 2–5 个，需核对缺失动作
- [ ] F7 角色模型服装/材质缺失

## 真机修复验证

- [x] `script-position.test.ts`：7 条（落位/间距/避让/slot/绝对坐标）
- [x] `lighting.test.ts`：warm 必须 `screen`
- [x] `pnpm check`
- [x] `pnpm test:unit`
- [x] E2E 11 passed：`pet-journal-v60` 2 + `stage-script-v60` 3 + `stage-v19` 6
