/** v5.8 桌宠自我体系 API 路径（面板与桌宠共用） */
export const selfApi = {
  self: '/api/self',
  selfReset: '/api/self/reset',
  /** 首次自述（觉醒）：每个形象只生成一次 */
  selfAwaken: '/api/self/awaken',
  selfMemories: '/api/self/memories',
  selfMemory: (id: string) => `/api/self/memories/${id}`,
  selfDesires: '/api/self/desires',
  selfDesire: (id: string) => `/api/self/desires/${id}`,
  /** 桌宠自发表达领取（服务端限流） */
  selfDesireNext: '/api/self/desires/next',
  selfReflect: '/api/self/reflect',
  selfReflections: '/api/self/reflections',
  selfReflectionApply: (id: string) => `/api/self/reflections/${id}/apply`,
  selfReflectionReject: (id: string) => `/api/self/reflections/${id}/reject`,
  selfStrategies: '/api/self/strategies',
  selfStrategy: (id: string) => `/api/self/strategies/${id}`,
  selfEvents: '/api/self/events',
  selfExport: '/api/self/export',
  /** v5.9 从旧形象导入 */
  selfImport: '/api/self/import',
  /** v5.10 纪念日与时间线 */
  selfDates: '/api/self/dates',
  selfDate: (id: string) => `/api/self/dates/${id}`,
  selfTimeline: '/api/self/timeline',
  /** v5.12 她了解到的全局近况（跨助手最近会话） */
  selfOperator: '/api/self/operator',
  /** v5.18 按一句查询预览她会翻到的旧对话片段 */
  selfOperatorSearch: '/api/self/operator/search',
};
