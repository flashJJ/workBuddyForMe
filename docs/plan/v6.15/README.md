# v6.15 看得懂演出：会话复现与内容治理

> 状态：🚧 M0–M3 已落地（快照只读回放、内容包管理、客串卡编辑器、生成质量报告）；M4 待实施
> 主题一句话：**一场戏要能导出、能回放、能查清；装进来的内容要能管、能停、能编辑。**
> 前置：v6.14（单一写入口、内容体检面板、五人构图 E2E、客串声线）
> 边界：不做在线内容市场与账号；快照只做只读回放，绝不成为第二条写路径。
> 任务：[tasks.md](./tasks.md) ｜ 上游规划：[next-versions-plan](../../roadmap/next-versions-plan.md)

## 1. 为什么做

v6.14 把写入口和可见性收干净后，还剩两个「看不懂」：

1. **一场戏查不清**：会话面板只有当下快照，排障时无法把「当时的 claims / 冲突 / 降级」带回开发机复现；用户报「演出怪」时只能靠截图和口头描述。
2. **内容管不了**：v6.14 的面板只读；包从哪来、能不能停、客串卡怎么改，都要手改文件，且改完不知道会不会通过统一校验。

本版把「演出」变成可复现的证据，把「内容」变成可管理的资产。

## 2. 目标

| 目标 | 可量化结果 |
|---|---|
| 快照复现 | 同一份快照导入后 claims/entries 与导出时逐项一致（shared 单测锁定） |
| 只读回放 | 导入不调用任何 writer；导入后 `performanceSession` 的写路径无调用（用例断言） |
| 内容治理 | 启停立即生效；非法包 100% 拒绝并给出原因 |
| 客串卡 | 编辑器产物 100% 通过 `validatePerformanceRefs` |
| 生成质量 | 失败原因可读率 100%，Top N 可导出 |
| 回归 | v6.9–v6.14 全部 PASS |

## 3. 方案要点

### P0-1 会话快照导出/导入（M0）

- **契约**（shared）：`SessionSnapshotDocument = { format, version, exportedAt, sceneId, contentVersion, applied, rejected, claims, entries }`；
  - `serializeSessionSnapshot(snapshot, { contentVersion })`：从只读快照产出可序列化文档；
  - `parseSessionSnapshot` / `parseSessionSnapshotJson`：逐字段校验，错误按 `snapshot:*` 汇总，不抛异常；
  - `replaySessionSnapshot(document)`：纯函数投影出 `claims / steps / conflicts / degraded`，供面板与 debug 消费。
- **运行时**：`performanceSession.loadReplay(document)` / `getReplay()` / `clearReplay()`，只写会话的诊断槽位，**不经过 `submit()`、不调用 writer**。
- **入口**：舞台「演出会话」面板内提供「导出快照 / 导入回放 / 清除回放」；导入后按 `步骤 #n · kind · channel · owner vs other · reason @ms` 展示裁决，并标注只读。
- **debug**：`__stageDebug.replay` 暴露同一份回放，供 E2E 断言。
- **contentVersion**：内容 hooks 加载成功时写入模块级标记（道具包 + 场景包），导出时读取，不额外发请求。

> 决策：导入入口放在 **stage 会话面板**，不放设置页——设置与舞台是不同路由/窗口，内存态无法共享；放在舞台才能同时满足「会话面板展示 + debug 可断言」。
> 决策：回放只存诊断槽位，不修改 `PerformanceSessionState`，从类型上排除「导入即写回」的可能。

### P0-2 内容包管理（M1）

- 在 v6.14「内容与注册表」面板上扩展为可管理列表：来源目录、版本、许可、校验和、启停状态、问题清单；
- 启停后场景组/角色卡从注册表撤回（下一次挂载生效的现有语义保持不变，面板明确提示）；
- 非法包拒绝并给出原因，复用统一校验器。

### P0-3 客串角色卡编辑器（M2）

- 选模型 + 名字 + 声音 + 默认尺寸，产出 `guests.json` 草案；
- 保存前跑 `validatePerformanceRefs` 预检，失败给出逐条原因；
- 不做在线下载与模型导入。

### P0-4 生成质量报告（M3）

- 失败原因聚合（未登记 actor/prop/scene/guest、时间窗、节奏）；
- 原语覆盖报告（哪些 pose/behavior/motion 从未上台）；
- 降级 Top N，可导出。

### P0-5 文档与发行（M4）

- 快照格式契约、内容包格式说明、v6.15.0 发行说明；
- roadmap 索引与计划状态更新，版本号同步。

## 4. 里程碑

| 里程碑 | 内容 | 验收 |
|---|---|---|
| M0 | 快照契约与只读回放 | 往返逐项一致；导入零 writer 调用；面板与 debug 可见 |
| M1 | 内容包管理 | 启停生效；非法包拒绝有原因 |
| M2 | 客串卡编辑器 | 产物通过统一校验 |
| M3 | 生成质量报告 | 原因可读、Top N 可导出 |
| M4 | 文档与发行 | 发行说明与索引更新；门禁全绿 |

## 5. 验收与测试

- shared 单测：序列化/解析往返、版本与格式拒绝、错误聚合、回放投影；
- web 单测：面板导入后步骤展示、错误提示、导入不改变 live claims；
- 集成：M1/M2 走统一校验器的拒绝与接受用例；
- 门禁：`pnpm check`、`pnpm test`、`pnpm sync-version:check`。

## 6. 风险与取舍

| 风险 | 对策 |
|---|---|
| 快照导入被当成写入口 | 只写诊断槽位；类型上不经 `SessionIntent`；用例断言 claims 不变 |
| 内容治理膨胀成市场 | 只做本地目录与导入导出，不做分发与账号 |
| 编辑器产出非法卡 | 保存前统一校验，失败逐条展示原因，不允许跳过 |
| 质量报告变成新面板负担 | 复用现有 quality 面板，只加聚合与导出 |

## 7. Non-Goals

- 不做演出快照的「任意重放写回」；
- 不做在线市场、账号、付费与分发网络；
- 不新增 cue / 原语 / 玩法。

## 8. 依赖与顺序

- 依赖 v6.14 的单一写入口、`sessionSnapshot` 与内容体检面板；
- 顺序：M0 复现 → M1 内容 → M2 客串 → M3 质量 → M4 发行。
