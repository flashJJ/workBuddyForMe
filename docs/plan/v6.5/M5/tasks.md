# v6.5 M5 任务清单

> 规格：[spec.md](./spec.md)；版本方案：[../README.md](../README.md)
> 状态：✅ 已完成（2026-12-03，tag `v6.5.0` 已推 tencent / gitea）

## 1. 全量门禁

- [x] `pnpm check`（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计）
- [x] `pnpm test:unit --concurrency=2`：17/17 turbo 任务，1083 文件 / 5850 用例
- [x] `pnpm sync-version:check`（6.5.0）

## 2. 真机矩阵

- [x] v6.4 回归矩阵 22/22（`wbfm-m5-matrix.json`）
- [x] M1 ASR：双窗交替武装、撤销停采、关窗回落 9/9（`wbfm-v65-m1-report.json`）
- [x] M2 驻留：置顶/静音/重置/状态 v2 11/11（`wbfm-v65-m2-report.json`）
- [x] M2 启动恢复：自动打开并保留 bounds、关闭写回 false 7/7（`wbfm-v65-m2-restore-report.json`）
- [x] M3 静音：按钮/落盘/重开保持/全局设置不变 9/9（`wbfm-v65-m3-mute-report.json`）
- [x] M3 勿扰：安静 60s 主动搭话 0 次、解除后 90s 恢复 1 次 4/4（`wbfm-v65-m3-quiet-report.json`）
- [x] M4 体验：最小宽度布局、Tab/Enter、焦点样式、性能、落盘 10/10（`wbfm-v65-m4-ui-report.json`）

## 3. 版本与文档

- [x] bump 6.4.0 → 6.5.0 + `pnpm sync-version`
- [x] `docs/roadmap/v6.5.0-release-notes.md`
- [x] `docs/roadmap/README.md` 当前状态与版本索引（新增 v6.5，清理重复的 v6.4 规划行）
- [x] `docs/plan/v6.5/README.md` 状态收尾
- [x] `blog/v6.5/` 4 篇 + `blog/README.md` 索引
- [x] `docs/plan/v6.5/M5/spec.md` 与 `tasks.md`

## 4. 合并与发布

- [x] 提交版本收尾改动
- [x] 合并 `plan/v6.5` → `main`（`--no-ff`）
- [x] 推送 tencent / gitea（main 与版本分支）
- [x] tag `v6.5.0`（经用户确认后创建并推送 tencent / gitea）

## 5. 完成定义

- 门禁全绿、真机矩阵与 v6.5 脚本全部 PASS；
- 发行说明、索引、方案状态、博客齐备且与实现一致；
- main 与两处远端一致；tag 经确认后打出。
