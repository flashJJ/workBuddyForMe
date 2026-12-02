# v6.3 M5 验收与发布收口 Spec

> 对应 `docs/plan/v6.3/README.md` §1 成功指标、§6 里程碑（M0–M4 之后的验收）
> M5 不在 README 功能表内，按仓库惯例（v2.7 / v2.8 / v2.9 / v6.0 均设 M5 验收）定义为「验收与发布收口」。
> 前置：M0–M4 已提交（HEAD `f9611460`），工作区干净。

## 1. 目标与边界

| 编号 | 交付 | 验收 |
|---|---|---|
| A1 | 全量工程门禁 | `pnpm check`、`pnpm test:unit --concurrency=2` 全绿，记录文件/用例数 |
| A2 | M1–M4 真机链路重跑 | M2 / M3a / M3b / M4 四个 CDP 脚本全 PASS，截图与报告落 `D:\caches\temp` |
| A3 | 字幕 50 条真实链路抽样 | 50 条台词经 `pet_perform say` 上真实桌宠气泡，逐字一致、无半句/残留；舞台说明/选项不上屏 |
| A4 | 备份导出/恢复保留会话 `kind` | 修复恢复端丢 `kind` 的缺口，补 round-trip 单测 |
| A5 | v066→v067 升级兼容 | 迁移测试通过；dev 库 `user_version=67`，私聊会话读回 `kind='pet'` |
| A6 | 打扰率与性能口径不劣化 | 安静/勿扰/睡眠门控拒绝有回执；单条 sequence 不新增 canvas / 常驻灯光 |
| A7 | 发布收口（范围待批准） | 版本号、发行说明、路线图索引、版本文档；博客与提交/推送按批准范围 |

**本期不做**：

- 独立私聊 BrowserWindow（M4 已明确后置）；
- 打扰率统计面板（README 允许不做，M5 只验门控）；
- `scene` 指令真实执行、跨设备远程导演；
- 新增产品功能或重构；M5 只修验收暴露的缺口。

## 2. 验收中发现的问题（已定位）

**备份恢复丢会话类型**：导出端 `serializeConversationsTrack` 用仓储对象序列化，已带 `kind`；恢复端手写 SQL 未写 `kind`：

- `packages/core/src/backup/restore/restore-ops.ts#L74-L99`：`ConvEntry.conversation` 无 `kind`；
- 同文件 `#L118-L120`：`INSERT INTO conversations(...)` 列清单无 `kind`；
- 同文件 `#L139`：`insertConv.run(...)` 未传 `kind`。

结果：含私聊的备份恢复后，私聊会话全部回落为 `work`，进入工作台侧栏。M4 只测了迁移与运行期，未覆盖备份链路。

**未登记循环依赖（`check:cycles` 阻断）**：`capabilities/missing.ts` 从 `../performance` barrel 取类型，而 `performance/index.ts` 又导出 `receipt.ts`，`receipt.ts` 反向引用 `missing.ts`，形成 3 节点环（M0/M3 引入，M5 门禁首次暴露）。修复：`missing.ts` 直接从 `../performance/directives` 取类型，断开 barrel 反向导入，不登记基线、不放宽门禁。

## 3. 修复方案

### 3.1 恢复端保留 `kind`

`packages/core/src/backup/restore/restore-ops.ts`：

```ts
interface ConvEntry {
  conversation: {
    // ...
    /** v6.3：会话类型；旧归档缺省 work */
    kind?: 'work' | 'pet';
    // ...
  };
}

const insertConv = db.prepare(
  `INSERT INTO conversations(id, assistant_id, title, last_message_at, model_id, kind, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);

insertConv.run(
  c.id,
  c.assistantId,
  c.title,
  c.lastMessageAt ?? null,
  modelId,
  c.kind === 'pet' ? 'pet' : 'work',
  c.createdAt,
  c.updatedAt,
);
```

约束：

- 备份 schema 保持 `CURRENT_BACKUP_SCHEMA_VERSION = 10`：`kind` 为可选字段，旧档缺失按 `work`，不需要升版；
- 数据库 schema 保持 67：`kind` 列与默认值由 v067 提供；
- 只改恢复端，导出端不动（仓储对象已带 `kind`）。

### 3.2 新增单测

`packages/core/src/backup/__tests__/restore-conversation-kind.test.ts`：

| 用例 | 断言 |
|---|---|
| 含 `kind:'pet'` 的归档恢复 | `SELECT kind FROM conversations WHERE id=?` 为 `pet` |
| 旧归档缺 `kind` | 恢复为 `work`（列默认值不被破坏） |
| 导出序列化 | `serializeConversationsTrack` 的 `conversation.kind === 'pet'` |

实现方式：内存库 + `ensureSeedData` 取助手 id，直接调用 `restoreConversations(db, Buffer.from(JSON.stringify([...])))`；导出用例用 `createConversationRepository(db).create({ assistantId, kind: 'pet' })` 后断言序列化 JSON。不引入新依赖、不新增测试专用接口。

## 4. 验收口径与命令

### 4.1 全量门禁

```powershell
pnpm check
pnpm test:unit --concurrency=2
pnpm sync-version:check   # 仅发布收口改版本后
```

判定：exit 0；记录 turbo 任务数、测试文件/用例数与各包分布；不把「未跑」写成「通过」。

### 4.2 真机链路重跑

前提：dev Electron 保持运行（Web 42337 / CDP 42338，后台命令 `hytyrzosbn`）。

```powershell
$env:NODE_PATH='E:\code\traeWork\workBuddyForMe\node_modules'
node D:\caches\temp\wbfm-m2-verify.cjs
node D:\caches\temp\wbfm-m3-verify.cjs
node D:\caches\temp\wbfm-m3b-verify.cjs
node D:\caches\temp\wbfm-m4-verify.cjs
```

判定：每个脚本最后一行 `RESULT PASS (n/n)`；截图与 `*-report.json` 落 `D:\caches\temp`；M4 脚本自清理验收私聊。

### 4.3 字幕 50 条真实链路抽样

新脚本 `D:\caches\temp\wbfm-m5-subtitle-sample.cjs`（真机验收脚本按惯例放临时目录，不入仓库）：

1. 语料取 M4 验收句库（`packages/shared/src/pet/subtitle.test.ts` 的 10 词干 × 5 句末 = **50 条**）；
2. 逐条走 `POST /api/pet/perform` 的真实 `say` 指令（与导演台/工具同一条 `pet:directive` 通道，绕过工具调用预算），轮询桌宠 `pet-subtitle` 文本；
3. 断言：气泡文本 === 输入原文、回执 `completed`、每条之间气泡清空无残留；
4. 舞台说明过滤（`【微笑】`、`A. 选项`、`——`）由 M4 的 shared 纯函数单测覆盖，M5 只复核 `@wbfm/shared` 测试全绿，不重复造第二套判定。

判定：50/50 逐字一致；报告写实际抽样条数与来源，不把 fixture 单测算作真机抽样。内置场戏的 `line` cue 只引用台词池 id、不含字面文本，故不作为本脚本语料（避免把池键误当台词）。

### 4.4 打扰率与性能

- 打扰率：沿用 quiet / dnd / sleeping 门控，真机脚本外补充 MCP 门控复核（M3 脚本已覆盖），M5 只记录「安静/勿扰/睡眠下主动表演 = 0 次执行、拒绝原因可读」；
- 性能：M5 抽样脚本记录桌宠窗 `canvas` 数量与 `performance.memory.usedJSHeapSize`（执行 3 步 sequence 前后各一次），断言 canvas 数不增加；灯光复用既有 rig，不新增常驻灯；
- 不新增统计面板、不做长时间 soak。

### 4.5 备份与升级

- 备份：§3.2 round-trip 单测 + `pnpm --filter @wbfm/core test`；
- 升级：`pnpm --filter @wbfm/database test`（含 `v067-conversation-kind.test.ts`：新库/旧库升级/默认 work）；
- dev 库证据：只读查询 `PRAGMA user_version` 与一条 `kind='pet'` 会话（M4 验收已清理，可用 M4 脚本临时创建后删除），不改用户数据。

## 5. 发布收口（范围待批准）

按 v6.2 惯例：

| 产物 | 文件 |
|---|---|
| 版本号 | root `package.json` 6.3.0 → `pnpm sync-version`（同步 web/desktop/shared version.ts） |
| 发行说明 | `docs/roadmap/v6.3.0-release-notes.md`（主题/亮点/升级说明/已知边界/验证/数据与兼容） |
| 路线图索引 | `docs/roadmap/README.md` 当前状态 + 版本索引新增 v6.3.0 行 |
| 方案状态 | `docs/plan/v6.3/README.md` 状态改「✅ 已发布」，§6 表补 M5 行 |
| 技术博客（可选） | `blog/v6.3/B01–B04`（能力清单 / 指令通道 / 智能体工具面 / 私聊与字幕） |

发布说明中的数字一律取自本轮实际结果；未跑项写「未测」或「待人工」，不写「已验收」。提交、推送 tencent、打 tag、Gitea Release 按批准范围执行。

## 6. 文件改动清单

| 文件 | 改动 |
|---|---|
| `packages/core/src/backup/restore/restore-ops.ts` | `ConvEntry.kind?` + INSERT 列与参数 |
| `packages/shared/src/schemas/pet/capabilities/missing.ts` | 类型改从 `performance/directives` 直取，断开未登记环 |
| `packages/core/src/backup/__tests__/restore-conversation-kind.test.ts` | 新增 3 条用例 |
| `docs/plan/v6.3/M5/spec.md` / `tasks.md` | 本规格与任务清单 |
| `docs/plan/v6.3/README.md` | 状态与 M5 行（发布收口时） |
| `docs/roadmap/v6.3.0-release-notes.md` | 新增发行说明（发布收口时） |
| `docs/roadmap/README.md` | 当前状态与索引（发布收口时） |
| `package.json`、`apps/web/package.json`、`apps/desktop/package.json`、`packages/shared/src/version.ts` | 版本 6.3.0（批准后由 sync-version 生成） |
| `blog/v6.3/*.md` | 技术博客（可选，批准后写） |

## 7. 风险与对策

| 风险 | 对策 |
|---|---|
| 全量测试与真机同时跑导致 CPU 争抢、VRM 首载超时 | 门禁与真机串行；真机前确认 dev 空闲 |
| 50 条 say 轮询时间过长或气泡被本地短句抢占 | 每条轮询精确文本、超时重试 1 次并记录；桌宠保持空闲，不开语音 |
| 真机脚本误改用户数据 | 脚本只创建并删除自己的验收私聊/节目；不执行 reset，不删其他会话 |
| 备份恢复修复引入旧档不兼容 | 缺省 `work`；单测覆盖缺字段；备份 schema 不升版 |
| 发布说明夸大 | 数字逐项对应本轮输出；真机 50 条与 fixture 50 条分开表述 |
| 全量测试超过单次命令 10 分钟 | 后台运行并读日志，不重复启动同一命令 |

## 8. 完成定义

- A1–A6 按 §4 验证通过，实际结果回填本文件 §9；
- A4 修复有单测且 `@wbfm/core` 全绿；
- 真机四项脚本 PASS，截图/报告路径写入 §9；
- 发布收口按批准范围完成，文档数字与实测一致；
- `tasks.md` 全部勾选后汇总，再决定提交/推送。

## 9. 实际结果（2026-12-02）

### 9.1 门禁

`pnpm check` 首轮在 `check:cycles` 失败：`capabilities/missing.ts` 经 `performance` barrel 与 `receipt.ts` 形成 3 节点未登记环（M0/M3 引入）。修复为直接从 `performance/directives` 取类型后通过。
第二轮在 `audit:patterns` 失败：`use-director-programs.ts` 的 `.catch(() => undefined)` 属静默 catch。改为 `console.warn` 并写明可忽略原因后通过。
第三轮 `pnpm check` **PASS**（typecheck / lint / 行数 / 结构 / 循环 / MSW / ASCII / 环境开关 / 资产 / surface / E2E 隔离 / Bug 回归 / 模式审计）。

`pnpm test:unit --concurrency=2`：**17/17 turbo 任务通过，1063 文件 / 5740 用例**。

| 包 | 文件 | 用例 |
|---|---|---|
| core | 396 | 2310 |
| web | 394 | 1909 |
| database | 103 | 375 |
| shared | 83 | 603 |
| desktop | 51 | 308 |
| ai | 20 | 110 |
| voice | 10 | 99 |
| config | 4 | 21 |
| motion | 2 | 5 |

### 9.2 真机链路

| 脚本 | 结果 | 关键证据 |
|---|---|---|
| `wbfm-m2-verify.cjs` | **13/13 PASS** | sequence completed；走位/拿杯/镜头/灯光；未知/越界/超预算拒绝原因可读 |
| `wbfm-m3-verify.cjs` | **12/12 PASS** | MCP 12 工具；清单 digest `5aa7a41a`；旧 `pet_say` 兼容；内部工具可用 |
| `wbfm-m3b-verify.cjs` | **11/11 PASS** | 导演台 3 步试演；停止 `aborted/cancelled`；节目复用；候选 `motion.nod/bow/point` |
| `wbfm-m4-verify.cjs` | **19/19 PASS** | 双击进私聊、kind=pet、工作台隔离、真实模型回复、字幕优先、退出恢复 |

说明：M4 首次重跑时，M3b 脚本留下的导演台对话框遮罩拦截了「回到工作台」点击，且发送被阻塞；关闭对话框并清理残留私聊/节目后复跑 **19/19**。这是验收脚本串行残留，不是产品回归；M4 脚本已在结束时自清理私聊。

截图与报告：`D:\caches\temp\wbfm-m2-*.png|json`、`wbfm-m3-*.png|json`、`wbfm-m3b-*.png|json`、`wbfm-m4-*.png|json`。

### 9.3 字幕 50 条

`wbfm-m5-subtitle-sample.cjs`：50 条语料逐条经 `/api/pet/perform` 的 `say` 指令上真实桌宠气泡，**50/50 逐字一致**，每条之间气泡清空无残留。
性能口径：抽样前后 canvas 均为 **1**；JS heap **78,908,540 → 70,455,065** 字节（未增长）。
报告：`D:\caches\temp\wbfm-m5-subtitle-report.json`，截图 `wbfm-m5-subtitle.png`。
舞台说明/选项/分隔线过滤由 `@wbfm/shared` 的 3 条单测复核通过。

### 9.3.1 50 条不同语音真机抽样（2026-12-02 追加）

首轮 `say` 抽样只验证了字幕渲染，未经过 TTS。追加一轮**真实语音**抽样：

- 语料：50 条互不相同的陈述句（8–16 字），分 5 片、每片 10 条，避免 dev server 内存重启打断；
- 链路：临时「复读机」助手 → `/api/chat/stream`（`voice:{tts:true}`）→ 本地 MeloTTS 合成 → 主窗语音中继 → 桌宠 IPC `subtitle`/`state` → 气泡 DOM；
- 判定：助手回复原句、IPC 语音字幕逐字等于原句、气泡 DOM 文本等于原句、本轮出现 `speaking`；
- 结果：**50/50 PASS**（reply 50/50、IPC 字幕 50/50、DOM 气泡 50/50、speaking 50/50）；第 41 条首次因气泡 DOM 捕获窗口过短记为未捕获，语音字幕已命中，单独重跑后捕获成功（报告中标记 `retried`）；
- 报告：`D:\caches\temp\wbfm-m5-voice-report.json`（分片 `wbfm-m5-voice-report-{0,10,20,30,40}.json`），气泡截图 `wbfm-m5-voice-bubble.png`；
- 清理：临时助手/会话全部删除，dev 库恢复为 14 条 `work` 会话、0 条 `pet`。

补充观察：把 50 句放在**一次**回复里时，模型流式输出很快，5 句 TTS 帧在末尾数百毫秒内涌出，气泡可能来不及逐句绘制；逐轮对话（正常使用形态）不受影响。该现象记入发行说明「已知边界」，本轮不修改实现。

### 9.4 备份与升级

- 新增 `restore-conversation-kind.test.ts`：pet 保留 / 旧档缺省 work / 导出带 kind，**3/3 PASS**；
- `pnpm --filter @wbfm/database test`：**103 文件 / 375 用例 PASS**，含 v067 新库、旧库升级、默认 work；
- dev 库只读核对：`user_version = 67`；验收前 `conversations` 为 14 条 `work`、0 条 `pet`，验收后已清理回 0 条 `pet`。

### 9.5 打扰率

安静/勿扰/睡眠门控由既有单测（`pet-directive` / `use-pet-directive`）覆盖，M5 未逐项在真机切换状态复测；本版未新增打扰率统计面板。结论按「门控未回归」记录，不写成「打扰率已统计」。

### 9.6 发布收口

- 版本 **6.3.0**：root / web / desktop / shared `version.ts` 同步，`sync-version:check` 通过；
- `docs/roadmap/v6.3.0-release-notes.md`、路线图当前状态与索引、`docs/plan/v6.3/README.md`（状态 + M5 行）、`blog/v6.3` 4 篇、`blog/README.md` 索引已更新；
- 提交与 tag：`5f66fbd6 chore(release): v6.3.0 她能听你导戏` 已推 tencent `main`；annotated tag `v6.3.0` 已推 tencent。Gitea Release 未在本轮创建。
