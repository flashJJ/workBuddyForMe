/** settingsMcp.permission / breaker 分册（从 settings-mcp.ts 拆出守行数门禁） */
export const zhSettingsMcpTail = {
  permission: {
    title: '工具权限',
    description: '管理已授权的 write/danger 级工具调用权限',
    empty: '暂无授权记录。write/danger 级工具首次被调用时，会在对话中弹出确认弹窗。',
    scopeGlobal: '全局',
    scopeAssistant: '助手 {id}',
    grantedAt: '授权于 {date}',
    revoked: '已撤销授权',
    revoke: '撤销',
    revokeFailed: '撤销失败',
  },
  breaker: {
    title: '工具熔断器',
    description: '连续失败达阈值的工具会自动短期跳过执行；冷却 5 分钟后自动半开重试。',
    emptyTitle: '暂无熔断工具',
    emptyDescription: '所有工具运行正常；连续失败的工具会在此展示并支持手动重置。',
    statusOpen: '熔断中',
    statusHalfOpen: '半开试探',
    failuresLine: '连续失败 {count} 次 · 熔断于 {date}',
    resetDone: '已重置 {name} 的熔断状态',
    resetFailed: '重置失败',
  },
};

export const enSettingsMcpTail = {
  permission: {
    title: 'Tool permissions',
    description: 'Manage granted permissions for write/danger-level tool calls',
    empty:
      'No permissions granted. A confirmation dialog appears in chat the first time a write/danger tool is called.',
    scopeGlobal: 'Global',
    scopeAssistant: 'Assistant {id}',
    grantedAt: 'Granted {date}',
    revoked: 'Permission revoked',
    revoke: 'Revoke',
    revokeFailed: 'Revoke failed',
  },
  breaker: {
    title: 'Tool circuit breakers',
    description:
      'Tools that keep failing are skipped for a short cooldown, then retried in a half-open state after 5 minutes.',
    emptyTitle: 'No tripped tools',
    emptyDescription:
      'All tools are healthy. Tools with consecutive failures appear here and can be reset manually.',
    statusOpen: 'Open',
    statusHalfOpen: 'Half-open',
    failuresLine: '{count} consecutive failures · tripped {date}',
    resetDone: 'Circuit breaker for {name} reset',
    resetFailed: 'Reset failed',
  },
};
