# v5.1 版本总结：会设防

> 版本：5.1.0（2026-11-24）
> 主题：**会设防**——应用层目录边界、危险动作快照与一键回滚
> 状态：✅ 已发布（tag `v5.1.0`，推工蜂；按小版本策略不构建安装包、不推 GitHub）
> 迁移：v058（纯加法，`LATEST_SCHEMA_VERSION` 57 → 58）
> 方案：[README](./README.md) · [规格](./spec.md) · [契约](./contracts.md) · [任务](./tasks.md)
> 发行说明：[v5.1.0-release-notes.md](../../roadmap/v5.1.0-release-notes.md)

## 1. 交付结论

v5.0 让危险动作「有人管」，v5.1 让内置工具在应用层「出不去、改坏了能回来」：所有文件写入/删除/移动先经过统一路径守卫；危险动作执行前留内容快照；运行详情可按运行预览并回滚，冲突逐文件确认。CLI 子代理与桌面控制不在白名单保证范围内，继续走人工审批与无人值守禁用；OS 级隔离列为 v5.2 候选。

## 2. 功能清单

### R1 应用层目录边界

- 默认工作区 `<dataRoot>/workspace`，用户可追加最多 8 个根；
- 盘根、Windows 系统目录、ProgramData、数据根敏感目录、UNC 与网络路径始终拒绝；
- 路径先 `resolve`，再对最深已存在祖先 `realpath`，防止 `..` 与符号链接逃逸；
- 所有内置文件工具必须接入 `FileGuard`，新增写盘工具由契约测试强制。

### R2 危险动作快照

- 覆盖写、删除、移动前抓取旧内容；新建写只记元数据；
- 内容按 SHA-256 内容寻址存 `dataRoot/snapshots/blobs/`，同一内容只存一份；
- 单文件内容上限 20MB：人工态只记元数据并标注不可恢复，无人值守直接拒绝；
- 总配额 512MB，先清 30 天前快照，仍不足则 fail-closed；
- 关闭快照时越界校验仍生效。

### R3 按运行回滚

- 倒序遍历快照，同一路径只处理最新一条；
- 覆盖写/删除：目标哈希与写入后哈希不一致视为冲突；
- 新建写：哈希一致才删除；
- 移动：恢复源文件，目标原本不存在时删除目标；
- dry-run 只产出计划；冲突必须逐文件确认或显式 force；
- 单文件失败不阻断其余文件。

### R4 策略与可观测

- 设置页：授权根编辑、快照开关、占用与清理；
- 运行详情：快照清单、回滚预览、冲突提示与强制回滚；
- 审计：`workspace_roots_updated`、`file_path_denied`、`file_snapshot_created`、`file_rollback_applied`、`file_snapshot_cleanup`；
- 错误码：`FILE_PATH_OUTSIDE_WORKSPACE`、`FILE_PATH_INVALID`、`FILE_SNAPSHOT_TOO_LARGE`、`FILE_SNAPSHOT_QUOTA_EXCEEDED`、`FILE_SNAPSHOT_UNAVAILABLE`、`FILE_ROLLBACK_CONFLICT`、`FILE_ROLLBACK_FAILED`。

### R5 质量收口

- `pnpm selftest` 扩展为 5 个场景：补偿重启恢复、能力包验签、保留 dry-run、路径越界拒绝、回滚 dry-run；
- 补偿状态机属性测试：固定种子 50 组 × 20 步，校验 attempt 边界、pending⟺nextRetryAt、终态稳定、同 root 唯一、重复 sweep 幂等；
- 快照查询 `EXPLAIN` 走索引；v057→v058 迁移保留运行数据；
- bug-registry 新增 B-81…B-85。

## 3. 里程碑

| 阶段 | 结果 |
|---|---|
| M0 | spec / contracts / tasks 完成，四项默认值定稿 |
| M1 | shared 常量、schema、审计事件与错误码 |
| M2 | v058 迁移、快照仓储、索引与级联 |
| M3 | FileGuard、快照服务、回滚服务、契约测试 |
| M4 | 4 组 API、设置页、运行详情快照面板与 i18n |
| M5 | selftest 5 场景、属性测试、缺陷归档 |
| M6 | 版本 5.1.0、发行说明、博客、tag（小版本策略：无安装包、无 GitHub Release） |

## 4. 验证

- core workspace 20/20、database 快照与迁移 168/168、shared schema 5/5、web API/UI 9/9；
- `pnpm check` 全绿（typecheck/lint/行数/结构/循环/MSW/ASCII/资产/surfaces/E2E 隔离/bug 回归/模式门禁）；
- `pnpm selftest` 5/5；可靠性域变异基线 71.0%。

## 5. 已知限制

- 只保证内置文件工具；CLI 子代理、桌面控制不经过守卫；
- 不承诺 macOS/Linux 与 Windows 等价强度；
- 目录删除不支持递归快照，直接拒绝；
- 单文件超过 20MB 时不保存内容，无法恢复旧内容。
