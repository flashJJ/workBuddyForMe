import type { MessageNode } from './types';
import { zhCommon } from './messages/common';
import { zhNav } from './messages/nav';
import { zhCommandPalette } from './messages/command-palette';
import { zhSettings } from './messages/settings';
import { zhSettingsQuick } from './messages/settings-quick';
import { zhSettingsProviders } from './messages/settings-providers';
import { zhSettingsMcp } from './messages/settings-mcp';
import { zhSettingsBackup } from './messages/settings-backup';
import { zhAbout } from './messages/about';
import { zhChat } from './messages/chat';
import { zhChatMessages } from './messages/chat-messages';
import { zhOpsMode } from './messages/ops-mode';
import { zhToast } from './messages/toast';
import { zhErrors } from './messages/errors';
import { zhAssistants } from './messages/assistants';
import { zhKnowledge } from './messages/knowledge';
import { zhKnowledgeReparse } from './messages/knowledge-reparse';
import { zhKnowledgeRelationSettings } from './messages/knowledge-relation-settings';
import { zhKnowledgeCompare } from './messages/knowledge-compare';
import { zhDocumentViewer } from './messages/document-viewer';
import { zhMemory } from './messages/memory';
import { zhStoryLine } from './messages/story-line';
import { zhTasks } from './messages/tasks';
import { zhFlows } from './messages/flows';
import { zhFlowRuns } from './messages/flow-runs';
import { zhShare } from './messages/share';
import { zhShortcuts } from './messages/shortcuts';
import { zhOnboarding } from './messages/onboarding';
import { zhHelp } from './messages/help';
import { zhFlowEditor } from './messages/flow-editor';
import { zhVoice } from './messages/voice';
import { zhVoiceRoaming } from './messages/voice-roaming';
import { zhVoiceWindowEdge } from './messages/voice-window-edge';
import { zhVoiceObservation } from './messages/voice-observation';
import { zhAudio } from './messages/audio';
import { zhBackground } from './messages/background';
import { zhPet } from './messages/pet';
import { zhAvatar } from './messages/avatar';
import { zhFlowExecution } from './messages/flow-execution';
import { zhRuns } from './messages/runs';
import { zhToolDebug } from './messages/tool-debug';
import { zhToolTrace } from './messages/tool-trace';
import { zhAgents } from './messages/agents';
import { zhAgentTrace } from './messages/agent-trace';
import { zhEmotion } from './messages/emotion';
import { zhEvent } from './messages/event';
import { zhReminders } from './messages/reminder';
import { zhEventM5 } from './messages/event-m5';
import { zhCharacterCards } from './messages/character-cards';
import { zhTemplates } from './messages/templates';
import { zhTuning } from './messages/tuning';
import { zhContextInsights } from './messages/context-insights';
import { zhStage } from './messages/stage';
import { zhMeeting } from './messages/meeting';
import { zhRelationship } from './messages/relationship';
import { zhModPack } from './messages/mod-pack';
import { zhRelationshipReport } from './messages/relationship-report';
import { zhSettingsGraph } from './messages/settings-graph';
import { zhReports } from './messages/reports';
import { zhApprovals } from './messages/approvals';
import { zhAudit } from './messages/audit';
import { zhPlans } from './messages/plans';
import { zhTimeline } from './messages/timeline';
import { zhRunGraph } from './messages/run-graph';
import { zhBranch } from './messages/branch';
import { zhCapabilities } from './messages/capabilities';
import { zhSubagent } from './messages/subagent';
import { zhMusic } from './messages/music';
import { zhBoot } from './messages/boot';
import { zhSelf } from './messages/self';
import { zhCapabilityCenter } from './messages/capability-center';
import { zhSettingsSimple } from './messages/settings-simple';
import { zhProject } from './messages/project';

/**
 * 简体中文完整字典（i18n 结构唯一真源）。按 namespace 拆分到 messages/*，
 * 此处仅做组合；新增域时同步 en-US.ts 与 messages 索引。
 * 约定：跨模块复用文案固定落 common.*，业务文案落模块前缀；
 * 插值 {name}；复数 {count, plural, one {# 项} other {# 项}}（中文恒 other）。
 */
export const zhCN = {
  common: zhCommon,
  nav: zhNav,
  commandPalette: zhCommandPalette,
  settings: zhSettings,
  settingsQuick: zhSettingsQuick,
  settingsProviders: zhSettingsProviders,
  settingsMcp: zhSettingsMcp,
  settingsBackup: zhSettingsBackup,
  settingsGraph: zhSettingsGraph,
  about: zhAbout,
  chat: zhChat,
  chatMessages: zhChatMessages,
  toast: zhToast,
  errors: zhErrors,
  assistants: zhAssistants,
  characterCards: zhCharacterCards,
  templates: zhTemplates,
  tuning: zhTuning,
  contextInsights: zhContextInsights,
  stage: zhStage,
  meeting: zhMeeting,
  knowledge: zhKnowledge,
  knowledgeReparse: zhKnowledgeReparse,
  knowledgeRelationSettings: zhKnowledgeRelationSettings,
  knowledgeCompare: zhKnowledgeCompare,
  documentViewer: zhDocumentViewer,
  memory: zhMemory,
  storyLine: zhStoryLine,
  tasks: zhTasks,
  flows: zhFlows,
  flowRuns: zhFlowRuns,
  share: zhShare,
  shortcuts: zhShortcuts,
  onboarding: zhOnboarding,
  help: zhHelp,
  flowEditor: zhFlowEditor,
  voice: zhVoice,
  voiceRoaming: zhVoiceRoaming,
  voiceWindowEdge: zhVoiceWindowEdge,
  voiceObservation: zhVoiceObservation,
  audio: zhAudio,
  background: zhBackground,
  pet: zhPet,
  avatar: zhAvatar,
  flowExecution: zhFlowExecution,
  runs: zhRuns,
  toolDebug: zhToolDebug,
  toolTrace: zhToolTrace,
  agents: zhAgents,
  agentTrace: zhAgentTrace,
  emotion: zhEmotion,
  event: zhEvent,
  reminders: zhReminders,
  customTriggers: zhEventM5.customTriggers,
  eventStats: zhEventM5.eventStats,
  relationship: zhRelationship,
  modPack: zhModPack,
  relationshipReport: zhRelationshipReport,
  reports: zhReports,
  approvals: zhApprovals,
  audit: zhAudit,
  plans: zhPlans,
  timeline: zhTimeline,
  runGraph: zhRunGraph,
  branch: zhBranch,
  capabilities: zhCapabilities,
  subagent: zhSubagent,
  music: zhMusic,
  boot: zhBoot,
  self: zhSelf,
  capabilityCenter: zhCapabilityCenter,
  settingsSimple: zhSettingsSimple,
  project: zhProject,
  opsMode: zhOpsMode,
} satisfies MessageNode;

export type ZhDictionary = typeof zhCN;
