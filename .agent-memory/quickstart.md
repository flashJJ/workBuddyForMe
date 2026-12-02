# 共享记忆 3 步使用

1. MCP 配置二选一：工具只有全局 MCP 时导入 `mcp.shared.json`（server=`abyss-memory`）；工具支持项目级 MCP 时导入对应 `mcp.<tool>.json`（server=`abyss-memory-workBuddyForMe`）。
2. 无论哪种模式，调用 memory 工具都必须显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`。
3. CLI/SDK 可从 `.env.memory` 自动读取 project_id：

```bash
node scripts/memory-cli.mjs write --agent coding-agent --task T123 --summary "结论摘要" --authority authoritative
node scripts/memory-cli.mjs search --task T123 --query "历史结论"
```

验证：`node scripts/memory-onboard.mjs doctor --out .agent-memory`
