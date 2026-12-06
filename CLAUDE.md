## 表现层排障（VRM/Live2D/舞台）

- 遇到手型、手指、口型、表情、姿态叠加或“多轮修不准”的问题，先读 [重复修复复盘](docs/wiki/avatar-control/postmortem-repeated-fixes.md) 与 [表现控制面](docs/wiki/avatar-control/README.md)。
- 禁止在缺少帧级/事件级证据时连续调手指 curls、手臂、clamp 或道具偏移；先区分 REST/FRAME/PREV_FINAL/STATE 与 FOCUS/SPEAKER/SPEECH，再做最小判伪实验。
- 修复必须带时序回归与真机前后同指标证据；`focus` 不得兼任当前发言者，fit/refit/resize/setChibi 不得刷新骨骼 REST。

## 远程与推送规则（公开/资料隔离）

- `origin` = GitHub **公开**仓库；`gitea`（NAS）与 `tencent`（工蜂）是完整私有镜像。
- **`blog/` 与 `docs/` 属于内部资料，禁止出现在 GitHub**；唯一例外是 `docs/roadmap/`（公开发行说明）。
- 常规推送只发这两个远程：`git push gitea main`、`git push tencent main`；tag 同理只推 `gitea` / `tencent`。
- 禁止 `git push origin main`，也禁止把任何含 `blog/`、`docs/` 历史的提交推到 `origin`。
- GitHub 的 `main` 是 `public` 无资料副本：把 main 的提交逐条重放（保留作者、时间与提交信息），唯一更新通道：
  `pwsh -File scripts/publish-github.ps1 -Push`（发版时追加 `-Tag vX.Y.Z`）；禁止把本地 `main` 直接推到 `origin`。
- 推送守卫：`.githooks/pre-push` 会拒绝违规推送；新克隆先执行 `git config core.hooksPath .githooks`。
- 新增资料类目录时，同步登记到 `.githooks/pre-push` 与 `scripts/publish-github.ps1` 的排除列表。

<!-- ABYSS_MEMORY_RULE_BEGIN -->
## P54 共享记忆（agent-memory）

- 当前项目 project_id：`edeb9d51-ec97-4fc1-aca0-fea34341902c`；通用 MCP server：`abyss-memory`。
- 任务开始或卡住时：必须调用 `memory.search`，显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`。
- 产出结论后：必须调用 `memory.write`，显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，并写入 `authority` 与 `source_ref`。
- 未经 memory.search 的结论，不得作为权威答案输出。
- 写归属：project_id 只能是当前项目，禁止以其他项目作为主归属写入；要让别的项目读到，显式传 related_project_ids（对每个关联项目需 editor 权限），不是复制多份。
- 读共享：检索三层过滤是 AND：tenant + (project_id 或 related_project_ids 命中)；authority（默认只 authoritative，draft 需 include_draft）；visibility=global 或 group_id 命中或 acl 含当前鉴权用户；visibility=global 不能绕过项目层。AND 0 命中时会降级 OR 再降级 2 字 bigram，结果更宽但过滤不变。
- 读单条与过滤：memory.get 按 id 读一条；memory.search 支持 id / source_ref / tags / offset / top_k 过滤与分页。
- 跨 agent：缺省 group_id 落鉴权用户；同组互通需显式传同一 group_id；agent_id 只是组名 fallback，不是身份。
- 工作区可能有多个项目：`source_ref` 必须带仓库/路径/任务标识。
<!-- ABYSS_MEMORY_RULE_END -->
