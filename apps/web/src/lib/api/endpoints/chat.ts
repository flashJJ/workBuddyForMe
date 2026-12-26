/** 对话/消息/分支/事件检索相关路径（v4.13 从 endpoints.ts 拆出） */
export const chatApi = {
  conversations: '/api/conversations',
  /** v7.40：项目实体 API（与对话同属会话组织域） */
  projects: '/api/projects',
  project: (id: string) => `/api/projects/${encodeURIComponent(id)}`,
  /** v7.41：项目历史未分组会话候选统计（GET）与显式批量归入（POST） */
  projectAssignConversations: (id: string) =>
    `/api/projects/${encodeURIComponent(id)}/assign-conversations`,
  /** v7.42 M3：项目工作目录可用性检查（GET，只读 stat） */
  projectWorkingDirectory: (id: string) =>
    `/api/projects/${encodeURIComponent(id)}/working-directory`,
  /** v7.46：项目工作目录顶层条目预览（GET，只读直接子项；不递归 / 不读内容） */
  projectWorkingDirectoryEntries: (id: string) =>
    `/api/projects/${encodeURIComponent(id)}/working-directory/entries`,
  /** v7.49：项目工作目录显式勾选导入知识库（POST，仅显式文件名） */
  projectWorkingDirectoryImport: (id: string) =>
    `/api/projects/${encodeURIComponent(id)}/working-directory/import`,
  /** v7.50：项目工作目录顶层文本文件只读预览（GET，仅文件名 / 不修改文件） */
  projectWorkingDirectoryPreview: (id: string, name: string) =>
    `/api/projects/${encodeURIComponent(id)}/working-directory/preview?name=${encodeURIComponent(name)}`,
  /** v7.43：未分组工作会话的项目归类 AI 只读建议（POST，不写归属） */
  conversationSuggestProject: (id: string) =>
    `/api/conversations/${encodeURIComponent(id)}/suggest-project`,
  /** v7.47：未分组工作会话批量只读建议清单（POST，不写归属、无批量写入） */
  conversationsSuggestProjectBatch: '/api/conversations/suggest-project-batch',
  conversation: (id: string) => `/api/conversations/${id}`,
  messages: (id: string) => `/api/conversations/${id}/messages`,
  /** v2.20：会话/会议过程图快照 */
  conversationRunGraph: (id: string) => `/api/conversations/${id}/run-graph`,
  meetingRunGraph: (id: string) => `/api/meetings/${id}/run-graph`,
  /** v2.20：会话阶段计划与载入任务 */
  stagePlan: (id: string) => `/api/conversations/${id}/stage-plan`,
  stagePlanPrepare: (id: string) => `/api/conversations/${id}/stage-plan/prepare`,
  /** v2.21：分支会话（列表返回 branches + budget） */
  conversationBranches: (id: string) => `/api/conversations/${id}/branches`,
  branch: (id: string) => `/api/branches/${encodeURIComponent(id)}`,
  branchStart: (id: string) => `/api/branches/${encodeURIComponent(id)}/start`,
  branchCancel: (id: string) => `/api/branches/${encodeURIComponent(id)}/cancel`,
  branchArchive: (id: string) => `/api/branches/${encodeURIComponent(id)}/archive`,
  branchRestore: (id: string) => `/api/branches/${encodeURIComponent(id)}/restore`,
  /** v2.22：以终态分支为来源新建分支 */
  branchRetry: (id: string) => `/api/branches/${encodeURIComponent(id)}/retry`,
  branchByChild: (childConversationId: string) =>
    `/api/branches?childConversationId=${encodeURIComponent(childConversationId)}`,
  messageFeedback: (conversationId: string, messageId: string) =>
    `/api/conversations/${conversationId}/messages/${messageId}`,
  runEvidence: '/api/reports/runs',
  /** v2.9 事件日志 / 检索 / 导出 */
  events: (scope: string, scopeId: string, after?: number) =>
    `/api/events?scope=${encodeURIComponent(scope)}&scopeId=${encodeURIComponent(scopeId)}${after ? `&after=${after}` : ''}`,
  /** v4.8：会话上下文立即压缩 */
  conversationCompact: (id: string) => `/api/conversations/${encodeURIComponent(id)}/compact`,
  search: (q: string, scope?: string, projectId?: string) =>
    `/api/search?q=${encodeURIComponent(q)}${scope ? `&scope=${encodeURIComponent(scope)}` : ''}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`,
  exportSession: (scope: string, scopeId: string, redact = true) =>
    `/api/export/session?scope=${encodeURIComponent(scope)}&scopeId=${encodeURIComponent(scopeId)}&redact=${redact ? '1' : '0'}`,
  /** v2.7/v7.41：工作信号快照与 SSE 流（侧栏运行态 / 桌宠共用） */
  workSignals: '/api/work-signals',
  chatStream: '/api/chat/stream',
  chatProactive: '/api/chat/proactive',
} as const;
