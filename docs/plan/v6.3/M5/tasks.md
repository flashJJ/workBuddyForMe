# v6.3 M5 Tasks

## T1 备份恢复保留会话 kind

- [x] `restore-ops.ts`：`ConvEntry.conversation.kind?`（旧档缺省 work）
- [x] `restore-ops.ts`：INSERT 列与参数补 `kind`
- [x] 新增 `restore-conversation-kind.test.ts`：pet / 旧档缺省 / 导出序列化
- [x] 由 `pnpm test:unit` 覆盖：core 396 文件 / 2310 用例 PASS

## T2 全量门禁

- [x] `pnpm check`
- [x] `pnpm test:unit --concurrency=2`，记录文件/用例数与各包分布

## T3 真机链路重跑

- [x] `wbfm-m2-verify.cjs`：13/13 PASS
- [x] `wbfm-m3-verify.cjs`：12/12 PASS
- [x] `wbfm-m3b-verify.cjs`：11/11 PASS
- [x] `wbfm-m4-verify.cjs`：19/19 PASS（首次因 M3b 残留对话框失败，清理后复跑）
- [x] 截图与报告路径记录到 spec §9

## T4 字幕 50 条真实抽样

- [x] `wbfm-m5-subtitle-sample.cjs`：50 条验收句库走真实 say 指令
- [x] 50/50 气泡逐字一致、无半句/残留
- [x] 舞台说明/选项/分隔线不上屏复核
- [x] 记录 canvas 数（1→1）与 JS heap（78.9MB→70.5MB）
- [x] 追加 50 条不同语音真机抽样：reply / IPC 字幕 / 气泡 DOM / speaking 均 50/50

## T5 升级与兼容证据

- [x] `pnpm --filter @wbfm/database test`（v067 新库/旧库/默认 work）
- [x] dev 库 `user_version=67`（只读）

## T6 发布收口（按批准范围）

- [x] 版本号 6.3.0 + `pnpm sync-version` + `sync-version:check`
- [x] `docs/roadmap/v6.3.0-release-notes.md`
- [x] `docs/roadmap/README.md` 当前状态与索引
- [x] `docs/plan/v6.3/README.md` 状态与 M5 行
- [x] `blog/v6.3/B01–B04` + `blog/README.md` 索引

## T7 汇总

- [x] spec §9 回填实际结果
- [x] 汇报 PASS/FAIL 与未测项
- [x] 按批准范围提交/推送（`5f66fbd6`，tag `v6.3.0` 已推 tencent）
