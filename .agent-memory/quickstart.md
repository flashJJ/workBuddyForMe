# 共享记忆 3 步使用

1. 把 `mcp.<tool>.json` 放到你的编程 AI 工具配置（见 runbook）。
2. 加载环境变量：`set -a; . ./.env.memory; set +a`（PowerShell: `Get-Content .env.memory | ForEach-Object { $_ -split '=',2 | ForEach-Object { [Environment]::SetEnvironmentVariable($_[0],$_[1]) } }`）。
3. 或直接运行：

```bash
node scripts/memory-cli.mjs write --agent coding-agent --task T123 --summary "结论摘要" --authority authoritative
node scripts/memory-cli.mjs search --task T123 --query "历史结论"
```

验证：`node scripts/memory-onboard.mjs doctor --out e:\code\traeWork\workBuddyForMe\.agent-memory`
