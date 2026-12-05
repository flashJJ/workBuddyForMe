# 共享记忆 3 步使用

1. 默认导入 `mcp.shared.local.json`（server=`abyss-memory`，含真实 Key）即可，全局只配一次；`mcp.shared.json` 是可入库模板，`mcp.<tool>.json` 仅作项目级 MCP 高级选项。
2. 调用 memory 工具时必须显式传 `project_id="edeb9d51-ec97-4fc1-aca0-fea34341902c"`。
3. CLI/SDK 可从 `.env.memory` 自动读取 project_id：

```bash
node scripts/memory-cli.mjs write --agent coding-agent --task T123 --summary "结论摘要" --authority authoritative
node scripts/memory-cli.mjs search --task T123 --query "历史结论"
node scripts/memory-cli.mjs relink --project "edeb9d51-ec97-4fc1-aca0-fea34341902c" --map .secrets/memory-project-map.json
```

验证：`node scripts/memory-onboard.mjs doctor --out .agent-memory`
