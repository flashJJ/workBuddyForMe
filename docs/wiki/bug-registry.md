# Bug 记录表

> 归档范围：v4.16 CI 稳定性专项期间的「CI 故障 + 深度排查缺陷」。
> 每条记录包含现象、根因、修复与回归方式；提交号对应 `main` 分支。
> 配套：[验收清单（失败路径与边界场景）](./acceptance-checklist.md) —— 同类问题的常规回归门禁。
> 配套：[缺陷预防手册（P1–P8 失效模式与巡检清单）](./bug-prevention-playbook.md) —— 新缺陷归档时标注对应模式编号。
> 回归列写出的 `*.test.ts(x)` / `*.spec.ts` 文件名由 `pnpm check:bug-regression` 校验存在性。
> 级别：P0 进程/数据风险 ｜ P1 功能不可用或必现失败 ｜ P2 体验/边界缺陷 ｜ P3 健壮性加固。

## 一、CI 与 E2E

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-01 | P0 | 自动验收 | 日志已打印 `6/6 通过`，CI 步骤仍挂起约 3 小时 | `pnpm → next` 孙进程残留，脚本未显式退出 | spawn `detached` + POSIX 进程组 kill、结尾 `process.exit` | 本地 `node scripts/acceptance/run.mjs` 退出码 0、无残留监听 | `ccc7fdcf` |
| B-02 | P1 | CI | E2E 步骤 35 分钟被强杀，尾部用例未跑 | 140+ 用例串行 + serial 组整组重试 + 软件渲染重型用例 | 步骤 70 分钟、job 150 分钟，E2E 前移到验收之前 | CI 全量 E2E 19.2 分钟完成 | `9d089357` |
| B-03 | P1 | E2E | Live2D ⑤ 在 CI 必失败（60s 轮询超时） | 默认 `avatarModelId` 是内置 VRM，⑤ 挂载 VrmCanvas，永远等不到 Live2D 资源；本地因复用历史设置而不复现 | `beforeAll` 显式固定 `avatarModelId=haru` | CI Live2D ①–⑥ 通过 | `9d089357` |
| B-04 | P1 | E2E | Live2D ② 在 serial 重试中必失败（形象栏数量 1≠0） | ⑤ 失败后 ④ 写入的 `avatarEnabled=true` 残留，重试从组头开始 | 同一 `beforeAll` 复位 `avatarEnabled=false` | 重试幂等 | `9d089357` |
| B-05 | P2 | E2E | stage「场景保存/读取/删除」超过 120s 用例上限 | CI 软件渲染下 openStage 约 50s，多次下拉交互叠加 | 单用例 `setTimeout(210_000)` | CI 该用例通过 | `9d089357` |
| B-06 | P2 | E2E | Live2D ⑦ 断言选择器 5 项，实际 8 项 | v2.0 起选择器加入 3 套内置 VRM，用例未同步 | 只筛选 5 套 Live2D 角色再断言 | CI ⑦ 通过 | `13bcf58a` |
| B-29 | P0 | 工具评测 | promptfoo 3/3 通过后步骤仍挂到 15 分钟超时 | POSIX 上只 SIGTERM shell，pnpm/next 孙进程残留并占住管道；脚本只设 `exitCode` 不退出 | 子进程 `detached` + 进程组 SIGTERM/SIGKILL，结尾显式 `process.exit` | 本地 `tool-eval` 3/3、退出码 0、端口无残留 | 本批 |
| B-30 | P3 | Eval 包装器 | `with-server` 在 POSIX 同样只杀 shell，next 孙进程变孤儿占端口 | 同 B-29 的进程树回收缺失 | 整组 kill + 显式退出 | 其他 eval 步骤既有通过记录 | 本批 |
| B-47 | P2 | E2E | 免手 VAD ③ 失败后组内重试从 ① 开始，同名供应商叠加，标题断言命中 2/3 个元素，重试必失败 | ① 依赖全新数据根，未做幂等清理（同 B-04 类） | ① 创建前按名称清理残留供应商，组结束 `afterAll` 再清一次 | 重试可从 ① 干净重跑 | 本批 |
| B-48 | P0 | E2E | 41 个 spec 共用一个数据根，跨文件残留造成顺序依赖与「重试必败」（B-03/04/47 同一病根），只能逐条打清理补丁 | 缺文件级隔离；E2E 串行执行让污染被字母序掩盖 | 新增仅 mock 模式挂载的 `POST /api/testing/reset`（停常驻定时器/丢弃语音运行时与编译队列单例→关库→清数据根→重建容器）；41 个 spec 统一 `beforeAll` 重置；原跨套件依赖改为 `tests/e2e/seed.ts` 自行播种 | 生产构建全量 150 例：147 通过 / 3 跳过 / 0 失败（19.1 分钟） | 本批 |
| B-49 | P1 | 服务端容器 | 容器重建后旧路由 chunk 仍持旧实例，旧 SQLite 连接不释放（Windows 删数据根 EPERM），/api/voice/* 命中已关闭连接 | `container.ts` 模块级单例在 Next 多 chunk 打包下各自漂移；VoiceRuntime 等 globalThis 单例同样绑旧库 | 单例只保留 `globalThis` 一份；重置前停调度器/流程补偿定时器、丢弃 VoiceRuntime 单例并关闭容器 DB | reset 连续调用均 200，数据根可清理，语音路由正常 | 本批 |
| B-53 | P1 | Nightly | 夜间验收在干净检出上构建 Web 必失败：`Can't resolve '@wbfm/shared/pet'`（另有 `@wbfm/shared/constants`） | 工作区包子路径 exports 的生产条件指向 gitignore 的 `dist/`；夜间直接 `build:web`，未先构建依赖。CI 因先跑 `typecheck`（turbo `^build`）顺带产出 dist 而幸免 | 根 `build:web` 改为 `turbo run build --filter=@wbfm/web`，由 `dependsOn: ["^build"]` 自动构建工作区依赖 | 清空 `packages/*/dist` 后 `pnpm build:web` 成功；`check:exports` 6/6；手动重跑夜间 `44851702148` 全绿 | `22f1711e` |
| B-54 | P2 | Nightly | 视觉巡检每晚以 `EADDRINUSE 127.0.0.1:43102` 启动失败（非阻断但恒红），基线比对实际从未在 CI 生效 | 测试类固定端口取 42339–42342 / 43101–43104，全部落在 Linux 临时端口段（32768–60999）；前序步骤的出站连接随机占用该端口后，显式 bind 即失败 | 测试端口整体下移到 32xxx（E2E 32339、验收 32341、工具评测 32342、eval 32340、夹具 32101–32104），并在 `development.md` 固化约定 | `grep` 全仓无残留旧端口；`pnpm check` 全绿；下一次夜间运行视觉步骤可正常启动 | 本次 |

## 二、运行时缺陷

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-07 | P1 | AI 流式 | 上游僵死时 UI 永久转圈，120s 空闲超时从不生效 | 看门狗调用 `response.body.cancel()`，而 body 已被 `parseSse` 的 reader 锁定 → `TypeError: ReadableStream is locked` 被吞 | 内部 `AbortController` + `AbortSignal.any` 中止 fetch | `chat-stream-idle` 真实 SSE 回归测试 | `13bcf58a` |
| B-08 | P1 | 桌面启动 | 托管服务健康检查失败后，已 fork 的 Next 进程成为孤儿 | 失败路径未调用 `stopChild`，`will-quit` 也不知道该子进程 | try/catch 内回收子进程后重抛 | `server-manager.test` 新增用例 | `9d089357` |
| B-09 | P2 | 语音播放 | 每次 barge-in/停止后播放泵永久悬挂，泄漏音源引用 | `cancelAll` 先置 `onended=null` 再 `stop()`，`play()` 的 Promise 永不 resolve | `pendingResolvers` 映射 + 显式 resolve | voice 单测 25 条 | `9d089357` |
| B-10 | P2 | 语音录制 | 权限弹窗未决时切走页面，麦克风轨道不释放（指示灯常亮） | `getUserMedia` await 后无取消守卫，在已卸载组件上建 AudioContext | 启动代际 token，取消/卸载即作废并归还轨道 | `use-voice-recorder` 单测 | `9d089357` |
| B-11 | P2 | 网页抓取 | GBK/GB2312 中文站点经 `fetch_webpage`/剪藏后整页乱码 | 响应体固定按 UTF-8 解码，无 charset 兜底 | 按 `content-type`/`<meta charset>` 解码，gb2312 归一到 gbk | `safe-web-fetch.test` 4 条 | `9d089357` |
| B-12 | P2 | 对话流 | 急停后立即再发时，旧流的收尾把新一轮 `streaming` 置为 false | `finish/cleanup` 未校验自己是否仍是当前 controller | 收尾前校验 controller 身份 | `use-chat-stream` 竞态用例 | `13bcf58a` |
| B-13 | P3 | 桌面启动 | 服务监听但不应答时，30s 健康检查 deadline 失效（最长可卡 5 分钟） | 单次 fetch 无超时 | 每轮 `AbortSignal.timeout(min(5s, 剩余))` | `wait-for-server` 单测 | `13bcf58a` |
| B-14 | P3 | 对话旁路 | 后台任务拒绝时可能产生 unhandledRejection | `void job.finally(...)` 未吞拒绝 | 登记时 `catch` 后再跟踪 | `background-jobs` 单测 | `13bcf58a` |
| B-50 | P2 | 任务事件流 | 展开已结束的任务时，每隔约 3 秒重连一次 `/api/tasks/:id/events`，服务端反复回放全部步骤 | `useTaskEvents` 收到 `run_finished` 后未关闭 `EventSource`；服务端正常关流触发浏览器自动重连 | 终态帧到达即 `es.close()` 并置状态 closed | `use-tasks.test.tsx` 2 条 | 本批 |
| B-51 | P3 | 会议 / 舞台 | 会议 SSE 进行中切换页面或关窗，控制台出现 `AbortError` 未处理拒绝（dev 态弹错误覆盖层） | 流式段异步 IIFE 没有 try/catch，卸载 abort 的拒绝无人接收 | 流式段收敛异常并加 `stopped` 守卫，卸载后不再写状态 | `meeting-sse-unmount.test.tsx` 2 条（MSW 挂起请求） | 本批 |
| B-52 | P3 | SSE 服务端 | 观察者断开后服务端仍持续消费事件生成器；总线迭代器 `return()` 也无法唤醒挂起的 `next()` | `sseResponse` 无 `cancel()` 且吞掉 enqueue 异常；`makeIterator.return()` 清空 resolver 但不唤醒 | `cancel()` 置位并在 enqueue 失败即停；`return()` 置 stopped 并唤醒等待者 | `sse-stream.test.ts` + `run-event-bus.test.ts` | 本批 |
| B-55 | P3 | 工作流运行 | 长会话里每次把流程当工具调用一次，进程内就跑一次 override 内存累积（B-25 只修了队列路径） | `runOverrides` 在 createRun 时对所有触发器写入，但 chat 运行由 `invokeFromChat` 直接执行，不经过队列的 `finally` | `createChatInvoker` 增加 `releaseRun` 钩子，在 finally 回收 override；抛错路径同样回收 | `chat-invoke.test.ts` 覆盖成功/抛错两条路径 | 本批 |
| B-56 | P2 | MCP | MCP 服务器「禁用 → 再启用」后永久停在 disconnected，必须改配置或重启应用才恢复 | `reconcileAll` 禁用分支只断开连接、不删 registry 条目；`configSignature` 刻意忽略 `enabled`，重新启用时命中「签名相同」分支直接跳过 | 禁用时 `entries.delete(server.id)`，重新启用按全新条目连接 | `registry.test.ts` 新增「禁用后再启用会重新连接」（修复前稳定失败） | 本批 |
| B-57 | P1 | 打包 | 干净检出上 `pnpm dist:win` 打包必失败（`Can't resolve '@wbfm/shared/...'`），与 B-53 同源 | 桌面 `dist:win`/`pack:dir` 仍用 `pnpm --filter @wbfm/web build`，不触发 turbo 的 `^build`，工作区包 dist 缺失 | 两条脚本改为 `pnpm -w run build:web`，复用 turbo 依赖构建 | 干净 `packages/*/dist` 下执行 `pnpm dist:win` 成功出包 | 本批 |
| B-58 | P2 | 测试稳定性 | 并行跑 `pnpm test:unit` 时 `repo-invariants` 偶发 20s 超时（单跑 182ms） | 扫描根包含 `apps/desktop/resources/server`——prepare-server 归集的 standalone 带了 1418 个 `apps/web/src` 副本，并行构建期磁盘争用放大耗时 | 不变量扫描忽略 `resources`（构建产物不是源码） | `pnpm test:unit` 全量通过；单测扫描恢复毫秒级 | 本批 |
| B-59 | P0 | 桌面打包 | 安装版 4.15.0 打开后「供应商加载失败」「MCP 服务加载失败」，几乎所有数据面板报错重试 | v4.15 桌宠发起聊天让 preload 从 `@wbfm/shared/pet` 取运行时符号，依赖树把 zod 留成 `require("zod")`；`sandbox:true` 的 preload 只能 require('electron')，加载即失败 → `window.wbfm` 不存在 → 渲染层无托管 token → 全站 API 401 | preload 改为 type-only import + 内联常量/校验；新增构建门禁 `check-preload-bundle.mjs`（只允许 require electron，覆盖 index/splash） | Electron sandbox harness：修复前 `module not found: zod`、`window.wbfm` 缺失；修复后 token 正常注入；`build` 门禁双产物通过 | 本批 |
| B-60 | P1 | 对话编排 | 搜索类回合「边解说边调工具」到轮数上限后静默结束：只有过程性旁白，没有最终回答，看起来像没跑完 | 工具轮耗尽只在 `full` 正文为空时才补收尾轮；模型前几轮已流出旁白，`full` 非空 → 跳过收尾，直接落库 | 记录 `hitRoundLimit`（最后一轮仍有未执行调用），无论是否有旁白都追加一次 `tools=[]` 收尾轮；旁白与结论用空行拼接 | `chat-orchestrator-tools.test.ts` 新增「工具轮耗尽但已有进度文本」用例（回退修复前稳定失败） | 本批 |
| B-61 | P2 | 助手工具 | 助手编辑里勾选 MCP 工具（如 filesystem 多个）并保存，重新打开后勾选消失，只剩前 20 个 | 工具上限 20 是仅有 19 个内置工具时代的约束：`enabledToolsSchema.max(20)` 与 `buildAssistantBody` 的 `uniqueStrings(...,20,...)` 会静默截断；MCP 工具追加在内置之后，超限时整组被丢弃 | 上限提为共享常量 `ASSISTANT_ENABLED_TOOLS_MAX=128`（容纳全部内置 + 一个 50 工具的 MCP 服务器），选择界面达到上限后禁用未勾选项并提示，避免提交时静默丢失 | 本地库实证 `enabled_tools` 恰为 20 且仅剩 1 个 MCP；`assistant-form-body.test.ts` 新增 23 项内置+MCP 不被截断；`assistant-tools-field.test.tsx` 覆盖上限禁用提示；schema 边界改为 128/129 | 本批 |
| B-62 | P2 | 助手/流程配置 | 助手勾选第 21 个技能或第 11 个知识库后保存，勾选静默消失；流程 start 可添加第 21 个入参、agent 节点可勾选第 11 个知识库，保存出的流程调用时才校验失败 | 同 B-61：上限在 zod schema、前端提交体、画布表单三处各自写死字面量，UI 未拦截（技能 20、知识库 10、入参 20） | 上限抽为共享常量 `ASSISTANT_SKILL_NAMES_MAX`/`ASSISTANT_KNOWLEDGE_BASES_MAX`/`FLOW_INPUTS_MAX`/`FLOW_AGENT_KNOWLEDGE_BASES_MAX`，schema 与表单同源；UI 达上限禁用未选项并提示 | schema 边界用例（技能 20/21、知识库 10/11、流程 20/21、10/11）+ 表单兜底截断 + 技能字段上限禁用；`pnpm check` 全绿 | 本批 |
| B-63 | P3 | 配置上限 | 能力信任公钥上限与 MCP 服务器名称长度在 UI 里仍是字面量（20 / 40），与 schema 常量重复；当前数值相同，但任一侧后续调整都会重新产生静默截断或保存失败 | P1 模式的残余：UI 未复用共享常量，仅靠人工保持一致 | 两处改为引用 `CAPABILITY_TRUSTED_KEYS_MAX` / `MCP_SERVER_NAME_MAX`；`repo-invariants` 新增断言，禁止字面量回潮 | 不变量测试覆盖两处引用与旧字面量；`pnpm check` 全绿 | 本批 |
| B-64 | P2 | 能力中心 | 已安装的 MCP 服务器仍显示可勾选复选框，用户无法判断它已经可用还是需要重新选择；再次勾选安装只会得到“同名服务器已存在”并跳过 | 卡片仅用 `existing` 渲染“已存在”徽标，复选框、`selectRecommended` 与批量安装计数都未排除已安装项，选择状态与安装状态混在一起 | 已安装卡片改为只读：去掉复选框，显示连接状态徽标（已连接·N 个工具 / 已安装·未启用 / 已启用·连接异常）与“去下方服务器列表管理”提示；选择、全选、安装计数统一过滤已安装项，安装成功后从选中集合移除 | `mcp-panel.test.tsx` 新增用例：已安装 filesystem 无复选框且展示状态与指引、未安装项仍可勾选、安装按钮在无有效选择时禁用；`pnpm check` 全绿 | 本批 |
| B-65 | P2 | 桌宠 | 配置了背景壁纸时，点击角色上方的背景空白会穿透到桌面（截图红框区域）：窗口看起来整张不透明，行为却像透明窗 | 鼠标穿透判定只由模型包围盒与 UI 面板组成，背景画框未纳入命中区；有背景时视觉上整窗不透明，但命中逻辑仍按“透明桌宠”处理 | 有背景（kind≠none）时把内缩 7px 的整张画框作为 UI 命中矩形上报；`buildPetHitProxy` 支持无模型轮廓时仅由 UI 矩形组成命中区，角色未加载也能拦住空白穿透 | `hit-proxy.test.ts` 新增画框命中与退化视口用例；`pet-window.test.ts` 13 项通过；`pnpm check` 全绿 | 本批 |
| B-66 | P2 | 主窗交互 | 拖动侧栏导航或按钮时会弹出浏览器原生链接浮层，显示本地地址 `http://127.0.0.1:...`，看起来像应用异常 | 导航项是 `<a>`，Chromium 默认可拖拽并显示链接 URL 提示；应用内没有需要保留的链接拖拽语义 | 全局样式对 `a` / `button` / `[role=button]` 关闭 `-webkit-user-drag`；侧栏导航额外设置 `draggable={false}` | `app-shell.test.tsx` 断言导航链接 `draggable="false"`；`pnpm check` 全绿 | 本批 |

## 三、数据与桌面（深度排查批次）

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-15 | P1 | 知识库 | 删除从未成功嵌入过的文档/知识库直接报错，删不掉 | `chunks_vec` 首次嵌入才懒建，`deleteVectorsByDocument` 无条件 DELETE → `no such table` | 无向量维度记录时直接返回 | `document-service` 用例复现并覆盖 | `3e063f17` |
| B-16 | P2 | 知识库 | 删除文档/知识库后 `chunks_fts` 残留，删除内容留在索引里并挤占召回名额 | `chunks_fts` 是普通 FTS 表，不随外键级联 | 文档删除事务内同步清 FTS；新增 `deleteByKnowledgeBase` | FTS 仓储 + document-service 用例 | `3e063f17` |
| B-17 | P1 | 桌面窗口 | 拔掉扩展屏/改分辨率后主窗启动在屏幕外，表现为「双击没反应」 | 持久化坐标未做可见性校验 | `ensureVisibleWindowState`（<80px 可见即视为离屏，丢坐标居中） | `window-state` 4 条单测 | `3e063f17` |
| B-18 | P2 | 舞台窗 | 窗口化退出后拔屏，舞台重开在屏幕外 | 同上，bounds 直接使用 | 复用 `ensureVisibleWindowState`，离屏回落主屏居中 | `stage-window` 单测 | `3e063f17` |
| B-19 | P2 | 自动更新 | 更新事件可能发往已销毁窗口；`updater:set-channel` 接受任意字符串写坏状态文件 | 缺 `isDestroyed` 守卫；IPC 边界未校验 | 发送前判销毁；`isUpdateChannel` 拦截非法值 | `updater` 17 条单测 | `3e063f17` |
| B-20 | P1 | 模型设置 | 删除模型/供应商后新对话报「对话模型不存在：<uuid>」 | 设置是 JSON 无外键，默认模型绑定不随删除清理 | `clearDefaultModelReferences` 清空三个默认模型键 | `model-reference-cleanup` 2 条 | `3e063f17` |
| B-21 | P2 | 语音下载 | 取消下载后卡片永久停在「下载中」，重启也无法重新下载 | AbortError 分支不落持久化状态，`status=downloading` 且无活动任务 | `markCancelled` 回 missing（保留字节续传）+ 前端防御映射 | `voice-model-repo` 单测 | `3e063f17` |
| B-22 | P2 | MCP 进程 | MCP 子进程退出瞬间写 stdin 可能拖垮宿主；Windows 禁用/重载后 npx 下真实服务残留 | `child.stdin` 无 `error` 监听（EPIPE 属未处理事件）；`kill()` 只杀直接子进程 | stdin/stdout/stderr 补 error 监听；Windows 改 `taskkill /T /F` 整树终止 | `stdio-transport` + 真实子进程集成测试 | 本批 |

## 四、生命周期（分支 / 子代理 / 工作流）

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-23 | P2 | 会话分支 | 终态落账异常时产生未处理拒绝，且分支永久停在 running，持续占用并发名额与预留 token | `.then(finalize)` 无 catch，`void promise.finally` 放大拒绝 | `markBranchRunFailure` 兜底收敛 failed 并释放预留 | `branch-service` 新增用例 | 本批 |
| B-24 | P2 | 外部代理 | 审批/审计/证据写入抛错时运行永久停在 queued/running，`void execute` 变成未处理拒绝 | `start()` 未 catch 执行链 | `finalizeInternalFailure` 收敛 failed 并释放 pending | `subagent-run-service` 新增用例 | 本批 |
| B-25 | P2 | 工作流运行 | 认领后编译或执行体异常 → run 永久 running（只能重启恢复），运行 override 泄漏 | `loadCompiledGraph` 在 try 外，异常只被队列记录日志 | 全流程 try/catch 落 `run_failed` + `finishRun`，finally 清 override | `run-service` 既有用例 | 本批 |
| B-26 | P1 | MCP 工具 | 工具名含 `.` 等服务端调用报 unknown tool：净化后的名字被当成真实名发出 | `listTools` 只保留安全名，`callTool` 直接回传安全名 | 安全名→原始名映射，调用时还原；同名净化冲突追加后缀 | `mcp/client.test` 新增用例 | 本批 |
| B-27 | P3 | MCP 工具 | 不规范服务器重复返回同一 `nextCursor` 时无限翻页 | 分页循环只判空、不判重复 | 记录已见游标，重复即终止 | `mcp/client.test` 新增用例 | 本批 |
| B-28 | P2 | MCP 连接 | 修改配置重连时，旧进程迟到的 close 会清掉新 client 并误标 error | `onClose` 无条件清 entry，无连接代际判断 | 按 client 身份守卫 close/工具刷新；连接逻辑抽到 `registry-connection` | MCP 17 条测试 | 本批 |

## 五、工具运行时与权限边界

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-31 | P1 | MCP 权限 | 外部 MCP 工具一律按 read 放行：`confirm_each` 下写操作不弹审批，`plan_only` 下也照常执行 | `createMcpTool` 硬编码 `permission:'read'`，`tools/list` 的 annotations 从未采集 | 按 `readOnlyHint`/`destructiveHint` 推导 read/write/danger，未声明按 write 保守处理；描述符同步 | `mcp/client.test` 权限用例 + `descriptor` 用例 | 本批 |
| B-32 | P2 | MCP HTTP | HTTP 传输下工具名含 `.` 等字符时调用报 unknown tool；净化重名未消歧；重复 cursor 可无限翻页 | 仅 stdio 客户端做了安全名→原始名映射与游标去重，HTTP 传输未同步 | 复用 `uniqueToolName` + raw 名映射，游标去重与 stdio 对齐 | `http-transport.test` 新增用例 | 本批 |
| B-33 | P3 | 工具审批 | 模型给 `capability_install` 传 `"null"` 参数时整轮对话中断 | `confirmationDetailsOf` 直接对 `JSON.parse('null')` 结果取属性 | 非对象参数直接返回 undefined，审批详情降级为空 | `chat/tools/__tests__/confirmation-details.test.ts` | 本批 |

## 六、备份与导入边界

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-34 | P1 | 备份恢复 | 导入恶意/损坏备份可把文件写到数据根之外（如 `attachments/../../x`）；超大 gzip 条目可撑爆内存 | 恢复端不校验 tar 条目名，附件与技能落盘直接 `path.join`；解压无体积上限，导出侧 500MB 限制未覆盖恢复 | 条目名拒绝穿越/绝对路径/反斜杠/控制字符；单条 32MB、整包 1GB、10 万条目上限；技能名校验后落盘 | `backup/__tests__/archive-safety.test.ts` 5 条 | 本批 |
| B-35 | P2 | 检索 / 记忆 | 切换嵌入模型（维度变化）后，绑定知识库的对话直接报「查询向量维度不一致」；记忆召回与新建/编辑同样抛错 | 向量表维度固定；检索与记忆路径遇到维度不一致直接抛异常，缺少「脏索引降级」分支 | 混合检索跳过向量通道只走 FTS，纯向量路径返回空；记忆召回/写入在维度不一致时降级为关键词且照常落库 | `retrieval.test` + `memory-service.test` 新增用例 | 本批 |
| B-36 | P2 | 事件引擎 | `sink.release` 或用量记账抛错时，演出终态永不落定，director 永久 busy，后续所有剧本卡死 | `EventRunner.run()` 的 finally 与 `onSettled` 未隔离异常，靠 Promise 链向上传递 | 两处捕获并告警，终态落定与队列补位照常执行 | `runner.test` / `director-gates.test` 新增用例 | 本批 |
| B-37 | P2 | 内容包导入 | 恶意 `.wbfm-pack` 声明高压缩比条目时，预检在逐条大小校验前先整包解压，可耗尽内存 | 只有解压后的单条目大小校验，缺少中央目录层面的总体积上限 | 解压前按 `uncompressedSize` 求和，超过 4×包上限（80MB）直接判 `tooLarge` | `pack-inspect.test` 压缩炸弹用例 | 本批 |

## 七、服务端常驻与内存回收

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-38 | P2 | 服务端调度 | 调度依赖（关系检查点/到期扫描）抛错时，10s tick 变成未处理拒绝，Node 直接退出，桌面端显示服务已停止 | `void runServerSchedulerTick().finally()` 没有 catch，拒绝沿 Promise 链逃逸 | 补 `.catch` 告警；单次失败不阻断下个周期 | `server-scheduler.test` 新增用例 | 本批 |
| B-39 | P3 | 工作流事件 | 每次运行结束仍把完整事件数组留在进程内，长会话内存随运行次数增长 | `FlowEventBus.dispose` 只有测试调用，队列与对话触发路径都不回收 | 两条执行路径终态后 `dispose(runId)`；迟到观察者走落库回放 | `run-service.test` + `chat-invoke.test` 新增用例 | 本批 |
| B-40 | P3 | 会议 | 已结束/跨进程会议打开 SSE 时新建永不关闭的总线：连接悬挂不结束，buses 随会议数泄漏 | `observe()` 未按契约判断 active；`finish/abort` 只 close 不 delete | 非 active 返回 null；结束后 close + delete，交给落库回放 | `meeting-service.test` 新增用例 | 本批 |
| B-41 | P2 | 文档解析 | 上传 10MB 内的恶意 docx/xlsx/pptx 可解压出数 GB（压缩炸弹），解析时撑爆服务进程 | OOXML 解析直接在原始 buffer 上解包，没有解压后体积上限；pptx 直接 `unzipSync` 整包 | 解析前扫描 ZIP 中央目录，解压后总体积超 256MB 即拒绝；zip64 哨兵一律拒绝 | `office-parsers.test` 压缩炸弹用例 | 本批 |

## 八、资源边界（语音 / OCR / 解压体积）

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-42 | P2 | 语音引擎 | 启动预热与首句朗读同时发生时加载出两个 TTS worker，被覆盖的那个连同模型内存常驻到进程结束 | `ensureTts` 无并发去重：两路同时看到「无引擎」各自创建，后完成者覆盖前者 | 进行中的创建共享 `ttsPending` Promise，落定后清理；创建期间配置切换则按最新设置重建 | `voice-runtime.test` 并发首句 / 预热并发 2 条 | 本批 |
| B-43 | P3 | 语音 worker | worker 加载超过 30s 就绪超时后线程不终止；每次重试再建一个，内存持续增长 | `WorkerTtsEngine.create` 只在就绪成功后接管 worker，`waitReady` 失败路径没有 `terminate` | 就绪失败即终止 worker 并原样抛错 | `tts-worker.test` 假 worker + 假定时器用例 | 本批 |
| B-44 | P2 | 文档 OCR | 无视觉模型时上传超大画幅（异常 MediaBox）的扫描 PDF，tesseract 渲染单页位图可达数 GB，服务进程 OOM | 视觉路径有 200 万像素预算，tesseract 路径渲染未传 `maxPixels`，且批量预渲染后整批 PNG 常驻 | 新增 `OCR_TESSERACT_MAX_PIXELS`（1600 万像素）等比缩回；标准 A4@3x（≈450 万像素）不受影响 | `ocr-runner.test` tesseract 渲染参数断言 | 本批 |
| B-45 | P2 | 能力包 | 上传 20MB 内的能力包 ZIP 可声明数百 MB～数 GB 解压体积，`unzipSync` 直接撑爆服务进程（安装与升级两个入口） | 能力包解析只做了路径/校验和/entry 大小校验，没有中央目录层面的解压总体积上限（与 B-37/B-41 同类） | `parseCapabilityZip` 解压前先按中央目录求和，超过 80MB 即拒绝；错误文案按「能力包」区分 | `capabilities/__tests__/capability-zip-bomb.test.ts` 2 条 | 本批 |
| B-46 | P2 | 文档解析 | B-41 修完后，docx/xlsx/pptx 仍可经「结构解析」路径触发压缩炸弹：`extractDocumentText` 先走 `parseDocumentStructure`，该路径直接调用解析器 | 预算校验只加在纯文本入口 `readDocumentText`，`readDocxHtml`/`readXlsx`/`readPptx` 自身不校验，结构解析路径绕过 | 预算下沉到三个 Office 解析器入口（含可选预算参数供测试注入），结构/纯文本两条路径共用同一闸门 | `office-parsers.test` 解析器入口炸弹用例 | 本批 |

## 九、易用性一致性（v4.17）

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-67 | P2 | 工具上限 | 达上限时未选项已禁用，但旧提示文案与实际上限/剩余额度不同步，用户不知道还能不能选 | 上限提示散落在各表单内联文案，未复用统一组件 | 统一 `LimitHint`（已达上限 / 还可选 N 项），助手工具选择接入；`repo-invariants` 增加保存路径无静默截断断言 | `limit-hint.test` 2 条 + `assistant-tools-field.test` 达上限断言 | 本批 |
| B-68 | P3 | 能力状态 | 能力中心、MCP 目录、技能列表各自用不同徽标表达可用/已启用/异常，同一状态颜色语义不一致 | 每处手写 badge variant 与文案映射 | 新增 `CapabilityStatusBadge` 四态统一 variant 与 i18n 键，三处接入 | `capability-status-badge.test` 4 条 | 本批 |
| B-69 | P3 | 结构门禁 | 新增通用组件使 `components/common` 直接文件 13 > 12；桌宠命令跨域深引用 `pet-bridge` 被拦截 | 新组件平铺在公共目录；跨域未走子域 barrel | 拆出 `common/limits`、`common/status` 子域 barrel；命令改引 `@/features/pet/bridge`；`use-ttfv` 移入 `chat/page` | `node scripts/check-structure.mjs` 通过 | 本批 |
| B-70 | P3 | 测试门禁 | 检索弹层测试用 `stubGlobal('fetch')` 触发 MSW 收敛门禁 | 新增测试沿用了旧的 fetch stub 写法 | 测试改为 mock `use-message-search` 返回值，不再 stub fetch | `message-search-dialog.test` 2 条；`check:msw` 通过 | 本批 |
| B-71 | P3 | E2E 稳定性 | `voice-vad.spec` ③ 免手武装后 60s 内未等到 `/api/voice/asr` 请求，多次重试失败 | 假帧序列在点击后瞬间走完并发出 ASR，而用例先点击再注册 `waitForRequest`，请求已发生导致监听错过；超时截图里消息与回复其实都已出现。此外采集管线还依赖假麦克风与音频上下文自动播放状态 | 先注册请求监听再点击；假环境同时桩掉 `getUserMedia` 与 `AudioContext.state/resume/close`，去掉环境依赖 | 本地生产模式 `playwright test tests/e2e/voice-vad.spec.ts` 4/4 通过 | 本批 |

## 十、v5.0.1 封版后排查（质量工程回归）

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-72 | P1 | 失败补偿 | 无人值守流程补偿重放后触发方式退化为 `manual`，停用/权限语义随之漂移 | `sweep` 调用 `replayOne` 时未传根运行的 `trigger` | 补偿重放显式沿用根运行触发方式 | `compensation-service.matrix.test.ts` | `3769e68d` |
| B-73 | P0 | 失败补偿 | 进程重启后停留在 `retrying` 的补偿没有 `next_retry_at`，永久卡死 | `recover()` 未覆盖 claim 后崩溃、重放被中断与 lastRun 缺失 | `recover()` 按 lastRun 状态收敛：回到 pending / 耗尽 / 恢复 / 取消 | `compensation-service.failpoint.test.ts`、`compensation-service.matrix.test.ts` | `3769e68d`、`5583447e` |
| B-74 | P1 | 失败分类 | 中文错误与 429 限流被误判为不可重试，补偿直接放弃 | 分类器只覆盖英文关键词与少数状态码 | 补齐中英关键词与限流优先级 | `failure-classifier.test.ts` | `3769e68d` |
| B-75 | P2 | 运行列表 | 按流程筛选时 `workflowId` 未下推 SQL，小 `limit` 下会被其他流程挤掉 | 先全局查询再内存过滤 | `workflowId/trigger/status` 全部下推 SQL | `workflow-run-repo.test.ts` | `37552523` |
| B-76 | P2 | 运行列表 | 列表与保留清理读取 `graph_snapshot_json`，轮询反复搬运大字段 | 投影包含快照列 | 列表/清理投影排除快照，详情按需读取 | `workflow-run-repo.test.ts` | `37552523` |
| B-77 | P1 | 保留清理 | 长跑运行刚结束就被保留策略删除 | 过期判断用 `created_at` 而非 `finished_at` | 按 `finished_at` 判定并回退 `created_at` | `workflow-run-repo.test.ts` | `37552523` |
| B-78 | P1 | 重放与调度 | 停用流程仍可重放、批量重放重复执行、`missed_count` 不封顶 | 缺少前置状态校验、去重与上限 | 重放校验流程状态、批量去重并限 20 条、错过次数封顶 | `run-replay-service.test.ts`、`scheduler-missed.test.ts` | `3769e68d` |
| B-79 | P2 | 运行中心 | 触发器筛选缺 `schedule/webhook/file`；Webhook HMAC 配置无法切回 | UI 枚举与策略选项未覆盖全量触发方式 | 筛选选项对齐 `FLOW_TRIGGERS`，策略可逆 | `repo-invariants.test.ts`、`trigger-service.test.ts` | `3769e68d`、`37552523` |
| B-80 | P1 | 运行详情 | 多个失败节点时取第一个，版本差异与续跑定位错误 | 失败节点选择未取最后一个 | `failedNodeId` 取最后一个 failed 节点 | `route.test.ts` | `3769e68d`、`5583447e` |

## 十一、v5.1 文件安全与回滚

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-81 | P1 | 文件边界 | 内置文件工具与产物写入可落到任意路径（含系统目录） | 无统一路径守卫，各工具自行拼路径 | FileGuard：默认工作区 + 用户根 + 系统目录/盘根/UNC 拒绝 + realpath 防链接逃逸 | `file-guard.test.ts` | `9a818b4e` |
| B-82 | P2 | 快照配额 | 超大文件或配额耗尽时快照失败或占满磁盘 | 快照无单文件上限、无总配额与过期清理 | 20MB 单文件上限、512MB 配额、30 天清理、内容寻址去重 | `snapshot-service.test.ts` | `9a818b4e` |
| B-83 | P1 | 回滚 | 回滚覆盖用户新改动，或单个文件失败阻断其余文件 | 无冲突检测与逐文件结果 | 写入后哈希比对、force 确认、部分失败不阻断 | `rollback-service.test.ts` | `9a818b4e` |
| B-84 | P2 | 回滚 API | 冲突时先写一半再报错，状态不可预期 | 缺少执行前预览 | 非 dry-run 先跑预览，冲突返回 409 + 预览 details | `route.test.ts` | `9a818b4e` |
| B-85 | P3 | 质量门禁 | 状态机与文件安全只有主线用例 | 缺少随机序列与跨层自测 | 1000 步固定种子属性测试 + selftest 5 场景 | `compensation-service.property.test.ts`、`selftest-scenarios.test.ts` | 本批 |

## 十二、v5.10 自我时间与测试子系统

| ID | 级别 | 领域 | 现象 | 根因 | 修复 | 回归 | 提交 |
|---|---|---|---|---|---|---|---|
| B-86 | P2 | 自我时间线 | 东八区凌晨创建的条目在时间线上显示为前一天 | 数据库存 ISO UTC，UI 直接 `iso.slice(0, 10)` 截断，没有回到本地日 | 抽出 `localDayLabel`，按本地年月日格式化 | `self-panel-v510.test.tsx`（面板）+ 人工本地日期核对 | 本批 |
| B-87 | P3 | 周回顾 | 纪念日就是今天时，卡片显示「还有 0 天」 | 文案只覆盖「还有 N 天」，没有 0 天分支 | 增加 `nextToday` 文案与分支 | `self-panel-v510.test.tsx` | 本批 |
| B-88 | P2 | 纪念日表单 | 导入的纪念日 `leadDays=4/6` 在编辑时下拉没有对应项，保存会被静默改成 0 | 下拉选项写死为 0/1/2/3/5/7，未覆盖 0–7 全量 | 选项改为 0–7；预检补齐年份与提前天数范围 | `self-date-form.test.ts` | 本批 |
| B-89 | P2 | 主动发起 | 审计事件超过 200 条后，纪念日额度与周回顾去重会误判为已用 | 额度/去重从最近 200 条审计列表里过滤，窗口会漏事件 | 新增 `countSince` / `latestSince`，按动作与时间窗直查 | `self-date-repo.test.ts`、`selftest-temporal.test.ts` | 本批 |
| B-90 | P2 | 主动发起预检 | `canInitiate` 在没有纪念日时也返回可用，面板/测试与实际领取结果不一致 | 预检只判断「当天还有日期额度」，没有判断「是否真有日期命中」 | 预检同时要求 `findDueSelfDate` 命中；日期分支独立额度保持不变 | `self-initiative.test.ts` | 本批 |
| B-91 | P2 | 跨版本接缝 | 桌宠安静模式开启后，主窗隐藏时仍可能收到主动发起系统通知 | v5.6 的 `quiet` 只用于 TTS/视觉出口，没有传给 v5.8/v5.9 主动发起；通知通道绕过了本地抑制 | `useProactiveChat` 增加 `quiet`：不武装、不触发；companion 传入安静状态 | `use-proactive-chat-notify.test.tsx` | 本批 |
| B-92 | P3 | 自我时间 | 多助手场景下「上次聊天」可能取到另一个助手的会话 | 会话查询只排除当前会话，未按当前助手过滤 | `latestMessageAtExcept` 增加助手参数；时间块与概览统一按当前助手查询 | `self-time.test.ts` | 本批 |
| B-93 | P3 | 审计 | 日期提醒与周回顾走通知通道后，审计摘要无法区分气泡/通知 | v5.9 只给心愿发送补了通道后缀，v5.10 新增来源没有接上 | `claimDateReminder` / `claimWeeklyReview` 接收 `channel` 并写入摘要 | `self-initiative.test.ts` | 本批 |
| B-94 | P3 | 重置说明 | 重置她的自我后纪念日仍保留，确认文案没有交代 | v5.9 重置契约早于 v5.10 日期表，文案未同步 | 重置提示明确「档案与记下的日子保留」 | `self-panel-v510.test.tsx`（人工核对文案） | 本批 |
| B-95 | P1 | 主动发起 | 忽略冷却可能失效：高频 `initiative.blocked` 审计挤占最近 200 条窗口，`send`/`ignored` 被挤出后连击归零 | v5.8 结果回收与冷却评估共用 `events.list(200)`，而空闲心跳每 5 分钟写一条阻塞记录 | `evaluateInitiativeOutcomes` 改用 `listByActions` 只取三类事件；`block` 同原因 30 分钟去重 | `self-initiative.test.ts`（塞 200 条阻塞记录后仍判冷却） | 本批 |
| B-96 | P2 | 多助手接缝 | A 助手主动发起后，用户在 B 助手回话也被判定为「有回应」，忽略连击不累积 | `hasUserReply` 直接查 `messages` 未按助手过滤 | 按当前助手 join `conversations` 过滤；助手不可判定时退回全局口径 | `self-initiative.test.ts` | 本批 |
| B-97 | P2 | 配置接缝 | 关闭「自我记忆」但开着「主动发起」时，开关区无提示、通知通道仍武装并周期性请求空轮 | `claimSelfInitiative` 以记忆开关为前提，前端只检查主动发起；日期列表只判断两个 self 开关 | 开关区增加记忆关闭提示；通知通道与日期列表统一要求三开关（含主动搭话） | `self-panel-v510.test.tsx` | 本批 |
| B-98 | P3 | 自我面板 | 时间线停留在第二页后重新展开，面板期间新增的纪念日/记忆看不到；分页切换瞬间还会把旧页数据当新页合并 | 展开只翻转布尔值，`offset` 与已合并列表一直保留；effect 未校验数据属于哪个偏移 | 展开回到第一页；返回页回显 `offset`，组件只在偏移匹配时合并 | `self-panel-v510.test.tsx` | 本批 |
| B-99 | P1 | 桌宠字幕 | 桌宠气泡经常只显示半句（如「之后每次出场，」），和聊天里的完整句子不一致 | TTS 为压低首音延迟会在首个逗号提前切块；中继把每个 fragment 直接当字幕替换，切句碎片就变成了独立气泡 | 同句碎片先拼接再下发，句末才换缓冲；停止朗读/切会话清空缓冲；超长句保留最新一段 | `use-pet-voice-relay.test.ts` | 本批 |
| B-100 | P2 | 桌宠字幕 | 朗读过程中摸头/低语的本地短句会顶掉语音字幕，出现「文字和正在发生的事不同」 | 气泡取值固定 `line || subtitle`，本地短句永远优先 | 朗读中语音字幕优先，本地短句只在空闲时抢占 | 人工核对（朗读中点按/低语） | 本批 |
| B-101 | P1 | 角色手部 | 点击角色/预览动作几次后，手腕保持扭转（掌心外翻、手指朝上），切换模型才恢复 | 待机 clip 带动手臂时 `relaxWeight=0`，垂臂/手型层整体让位；idle clip 一般不含手骨轨道，上一段手势/反应/预览写下的腕 roll 永久残留；掌心意图还是模块级全局 Map，同页多画布可能互相污染 | 新增 `settleHands`：待机且无其他手部写者时按当前前臂方向滚回垂臂掌心并恢复自然手型；掌心意图改为按骨架 Map 隔离 | `solver-palm-ownership.test.ts` | 本批 |

## 排查方法

- **CI 侧**：从失败步骤日志与 Playwright 归档（`playwright-artifacts` 的 `error-context.md`）反推真实断言与页面快照。
- **代码侧**：按「异步竞态 / 资源泄漏 / 事务与级联 / 跨系统边界校验 / 屏幕与生命周期」五类逐目录通读；每个结论都必须能指出触发条件与后果。
- **回归侧**：修复必须附带可复现的单测或 E2E；环境相关的用例（如 CI 软件渲染）用显式复位与超时隔离，不依赖历史状态。
