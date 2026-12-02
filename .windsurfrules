

<!-- ABYSS_MEMORY_RULE_BEGIN -->
## P54 共享记忆（agent-memory）

- 当前项目 project_id：`edeb9d51-ec97-4fc1-aca0-fea34341902c`；通用 MCP server：`abyss-memory`。
- 任务开始或卡住时：必须调用 `memory.search`，显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`。
- 产出结论后：必须调用 `memory.write`，显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`，并写入 `authority` 与 `source_ref`。
- 未经 memory.search 的结论，不得作为权威答案输出。
- 工作区可能有多个项目：禁止跨项目写入；`source_ref` 必须带仓库/路径/任务标识。
<!-- ABYSS_MEMORY_RULE_END -->
