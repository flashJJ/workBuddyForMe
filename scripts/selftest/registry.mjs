/**
 * 自测场景注册表：只登记「跨层、真实依赖、可复现」的场景。
 * 新增场景 = 一个 vitest 文件 + 这里一项；不要修改 runner。
 */

export const SELFTEST_TARGETS = [
  {
    id: 'flow-reliability',
    filter: '@wbfm/core',
    file: 'src/flow/reliability/__tests__/selftest-scenarios.test.ts',
    domain: '可靠性',
    since: 'v1.0',
    hints: {
      补偿重启恢复: '检查 compensation-service 的 recover()/sweep() 与重放触发方式',
      能力包验签: '检查 capabilities/signature.ts 的 payload 与信任公钥匹配',
      '保留 dry-run': '检查 retention-service cleanup() 的 dryRun 分支与 finished_at 语义',
      路径越界拒绝: '检查 workspace/file-guard.ts 的根判定、系统目录与 realpath 规范化',
      '回滚 dry-run': '检查 rollback-service 的 dryRun、冲突检测与快照 blob 读取',
    },
  },
  {
    id: 'sandbox',
    filter: '@wbfm/sandbox',
    file: 'src/__tests__/sandbox-selftest.test.ts',
    domain: '沙箱',
    since: 'v5.2',
    hints: {
      沙箱越界拒绝: '检查 sandbox/acl.ts 授权根同步与 host-manager 直接 CreateProcess 的令牌',
      沙箱降级: '检查 sandbox/cli-runner.ts 的 decideSandboxPolicy 与降级审计',
    },
  },
  {
    id: 'self-temporal',
    filter: '@wbfm/core',
    file: 'src/self/__tests__/selftest/selftest-temporal.test.ts',
    domain: '自我时间',
    since: 'v5.10',
    hints: {
      时间感口径: '检查 resolveCompanionStartIso / daysTogether / describeLastChat 的本地日历口径',
      纪念日额度: '检查 claimDateReminder 的独立日额度与 date.remind 审计计数',
      周一回顾: '检查 claimWeeklyReview 的周一判定、每周去重与占用心愿额度',
      时间线只读: '检查 buildSelfTimeline 是否直接聚合源表、删除来源后条目是否消失',
      冷却口径: '检查 evaluateInitiativeOutcomes 是否按动作取事件、block 是否有去重窗口',
      回应归属: '检查 hasUserReply 是否跨助手统计用户消息（她可以穿梭对话）',
      日期提交: '检查 claimDateReminder 是否延迟标记、route 是否在非空 delta 后才 commit',
      全局视野: '检查 buildOperatorSnapshot / buildOperatorSearchBlock 的跨助手口径与关闭闸门',
    },
  },
];

export const SCENARIO_PREFIX = /^\[([^\]]+)\]/;
