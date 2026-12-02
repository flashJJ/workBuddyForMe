# v6.4 M5 任务清单

> 规格：[spec.md](./spec.md)；版本方案：[../README.md](../README.md)
> 状态：✅ 已完成（2026-12-03，tag `v6.4.0` 已推 tencent / gitea）

## 1. 全量门禁

- [x] `pnpm check`（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计）
- [x] `pnpm test:unit --concurrency=2`（17/17 turbo 任务）
- [x] `pnpm sync-version:check`（6.4.0）

## 2. 真机矩阵

- [x] M1：开窗 / 主窗不动 / 标题栏 / 关窗不退出 / 复开复用 / 位置落盘无漂移（6 项）
- [x] M2：初始 owner、claim 切换、revoked 广播、关窗回落（4 项）
- [x] M3：私聊会话可读、同会话消息重取、广播触发（3 项）
- [x] M4：`pet_perform(sceneId)` 回执、skipped、canvas、heap（3 项）
- [x] 真机矩阵 22/22 PASS（报告 `wbfm-m5-matrix.json`）

## 3. 字幕抽样

- [x] 50 条逐轮语音抽样：5 批 × 10 条，50/50 PASS
- [x] 5 句批量回复：5/5 按序、首末间隔 6085ms、末句晚于消息完成 6088ms

## 4. 版本与文档

- [x] bump 6.4.0 + `pnpm sync-version`
- [x] `docs/roadmap/v6.4.0-release-notes.md`
- [x] `docs/roadmap/README.md` 索引与当前状态
- [x] `docs/plan/v6.4/README.md` 状态收尾
- [x] `blog/v6.4/` 版本博客 4 篇 + `blog/README.md` 索引

## 5. 发布

- [x] 合并 `plan/v6.4` → `main`（`--no-ff`）
- [x] 推送 tencent / gitea（main 与版本分支）
- [x] tag `v6.4.0`（经用户确认后创建并推送）

## 6. 完成定义

- 门禁全绿、真机矩阵与抽样 PASS；
- 发行说明、索引、方案状态、博客齐备且与实现一致；
- main 与两处远端一致；tag 经确认后打出。
