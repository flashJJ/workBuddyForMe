# v6.15 契约：演出快照与舞台内容包

> 状态：✅ 随 v6.15.0 定稿（M0/M1/M3）
> 用途：排障与内容作者的最小参考；实现以代码与统一校验器为准。
> 返回：[方案](./README.md) ｜ [任务](./tasks.md) ｜ [发行说明](../../roadmap/v6.15.0-release-notes.md)

## 1. 演出会话快照（M0）

### 1.1 文件格式

`wbfm-session-<sceneId>.json`，UTF-8 JSON：

```json
{
  "format": "wbfm.session-snapshot",
  "version": 1,
  "exportedAt": "2026-12-04T00:00:00.000Z",
  "contentVersion": "prop:packs:abc123+scene:none",
  "sceneId": "show.roundtrip",
  "applied": 2,
  "rejected": 2,
  "claims": [
    {
      "key": "scene:center",
      "owner": "script",
      "priority": 20,
      "at": 0,
      "intentId": "s1",
      "payload": "scene.desk-work"
    }
  ],
  "entries": [
    {
      "kind": "conflict",
      "channel": "scene",
      "owner": "presence",
      "other": "script",
      "at": 20,
      "reason": "resource-owned"
    }
  ]
}
```

| 字段 | 约束 |
|---|---|
| `format` | 固定 `wbfm.session-snapshot` |
| `version` | 固定 `1`；不一致直接拒绝 |
| `exportedAt` | 非空 ISO 字符串 |
| `contentVersion` | 导出时已加载内容版本（道具包 + 场景包） |
| `sceneId` | 字符串或 `null` |
| `applied` / `rejected` | 非负有限数 |
| `claims[]` | `key/owner/intentId` 非空；`priority/at` 非负；`regions` 可选字符串数组 |
| `entries[]` | `kind` ∈ `conflict/degraded`；`channel` ∈ 七通道；`owner/reason` 非空；`at` 非负；`other/region` 可选 |

### 1.2 错误码

解析不抛异常，按 `snapshot:*` 聚合返回：

- `snapshot:json`（JSON 语法错误）、`snapshot:not-object`；
- `snapshot:format`、`snapshot:version`、`snapshot:exportedAt`、`snapshot:contentVersion`、`snapshot:sceneId`、`snapshot:applied`、`snapshot:rejected`；
- `snapshot:claims` / `snapshot:entries`（不是数组）；
- `snapshot:claim:<i>:<field>`、`snapshot:entry:<i>:<field>`（逐条逐字段）。

### 1.3 只读回放保证

- 导入只写 `performanceSession` 的诊断槽位（`loadReplay/getReplay/clearReplay`），**不生成 `SessionIntent`、不调用 writer、不改 claims**；
- 回放投影 `replaySessionSnapshot` 是纯函数：`steps` 按条目顺序编号，`conflicts/degraded` 为计数；
- 入口：舞台「演出会话」面板（导出 / 导入回放 / 清除回放），dev 下 `__stageDebug.replay` 暴露同一份回放；
- 清理：清除回放或离开舞台（`reset`）即释放，不进入生产写路径。

## 2. 舞台内容包（M1）

### 2.1 包结构

能力包目录（`<dataDir>/capabilities/<id>/`）：

```text
wbfm-capability.json        # 清单：id/version/kind/permissions/checksums...
payload/
  prop-pack.json            # kind=prop-pack：道具声明（含 license）
  scene-sets.json           # 可选：场景组
  guests.json               # 可选：客串角色卡
  assets/*.glb              # 道具资源（≤5MB/个，≤20MB/包）
```

`kind=scene-pack` 时改为 `payload/scene-pack.json`（声明式场景，不含脚本代码）。

### 2.2 统一校验

- 加载期（web 内容注册表）、生成期、运行期共用 `validatePerformanceRefs`；
- 道具 id 必须 `pack.` 前缀；客串 id `^[a-z0-9][a-z0-9._-]*$`；场景组/客串跨包 id 冲突整包拒绝；
- 客串 `model` 必须在内置形象目录（内置 VRM + 内置 Live2D）中。

### 2.3 管理接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/prop-content/packs` | 管理列表（含停用包）：来源目录、版本、许可、校验和条目数、计数、问题、最近错误 |
| POST | `/api/capabilities/<id>/enable` | 启用（复用能力包接口，不新增第二条启停路径） |
| POST | `/api/capabilities/<id>/disable` | 停用 |

- 启停即时写入服务端；舞台在下一次进入时使用新集合（面板明确提示）；
- 有问题的停用包在面板里禁用「启用」并逐条展示原因；
- `/api/content-packs` 是 v2.18 的知识内容包目录，与舞台内容包无关，勿混用。

## 3. 生成质量报告（M3）

`GET /api/pet/script/quality/generation` 返回：

```json
{
  "window": { "outcomes": 20, "failed": 3, "succeeded": 17 },
  "failures": [{ "category": "prop", "count": 2, "samples": ["未登记道具 pack.cup"] }],
  "coverage": {
    "poses": { "total": 12, "used": 9, "unused": ["sit-sill"] },
    "behaviors": { "total": 5, "used": 3, "unused": ["behavior.sleep"] },
    "motions": { "total": 40, "used": 22, "unused": ["motion.never"] }
  },
  "degradedTop": [{ "reason": "prop:unknown:pack.none", "count": 1, "sample": "gen.x" }]
}
```

- 失败窗口：进程内最近 20 次生成（定时 tick + 手动生成），重启清空，不写库；
- 类别：`actor/prop/scene/guest/timing/rhythm/primitive/provider/other`；
- 覆盖：遍历 `branch` / `sequence`，按当前原语目录列出从未上台的 id；
- 降级 Top N：对生成队列跑统一引用校验器，按 `reason` 聚合（默认前 5）。
