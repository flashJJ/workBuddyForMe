import type { DeepPartialMessages } from './types';
import type { ZhDictionary } from './zh-CN';
import { enCommon } from './messages/common';
import { enNav } from './messages/nav';
import { enCommandPalette } from './messages/command-palette';
import { enSettings } from './messages/settings';
import { enSettingsQuick } from './messages/settings-quick';
import { enSettingsProviders } from './messages/settings-providers';
import { enSettingsMcp } from './messages/settings-mcp';
import { enSettingsBackup } from './messages/settings-backup';
import { enAbout } from './messages/about';
import { enChat } from './messages/chat';
import { enChatMessages } from './messages/chat-messages';
import { enOpsMode } from './messages/ops-mode';
import { enToast } from './messages/toast';
import { enErrors } from './messages/errors';
import { enAssistants } from './messages/assistants';
import { enKnowledge } from './messages/knowledge';
import { enKnowledgeReparse } from './messages/knowledge-reparse';
import { enKnowledgeRelationSettings } from './messages/knowledge-relation-settings';
import { enKnowledgeCompare } from './messages/knowledge-compare';
import { enDocumentViewer } from './messages/document-viewer';
import { enMemory } from './messages/memory';
import { enStoryLine } from './messages/story-line';
import { enTasks } from './messages/tasks';
import { enFlows } from './messages/flows';
import { enFlowRuns } from './messages/flow-runs';
import { enShare } from './messages/share';
import { enShortcuts } from './messages/shortcuts';
import { enOnboarding } from './messages/onboarding';
import { enHelp } from './messages/help';
import { enFlowEditor } from './messages/flow-editor-en';
import { enVoice } from './messages/voice-en';
import { enVoiceRoaming } from './messages/voice-roaming';
import { enVoiceWindowEdge } from './messages/voice-window-edge';
import { enVoiceObservation } from './messages/voice-observation';
import { enAudio } from './messages/audio-en';
import { enBackground } from './messages/background';
import { enPet } from './messages/pet';
import { enAvatar } from './messages/avatar';
import { enFlowExecution } from './messages/flow-execution';
import { enRuns } from './messages/runs';
import { enToolDebug } from './messages/tool-debug';
import { enToolTrace } from './messages/tool-trace';
import { enAgents } from './messages/agents-en';
import { enAgentTrace } from './messages/agent-trace-en';
import { enEmotion } from './messages/emotion';
import { enEvent } from './messages/event-en';
import { enReminders } from './messages/reminder-en';
import { enEventM5 } from './messages/event-m5-en';
import { enCharacterCards } from './messages/character-cards';
import { enTemplates } from './messages/templates';
import { enTuning } from './messages/tuning';
import { enContextInsights } from './messages/context-insights';
import { enStage } from './messages/stage-en';
import { enMeeting } from './messages/meeting-en';
import { enRelationship } from './messages/relationship';
import { enModPack } from './messages/mod-pack';
import { enRelationshipReport } from './messages/relationship-report';
import { enSettingsGraph } from './messages/settings-graph';
import { enReports } from './messages/reports';
import { enApprovals } from './messages/approvals';
import { enAudit } from './messages/audit';
import { enPlans } from './messages/plans';
import { enTimeline } from './messages/timeline';
import { enRunGraph } from './messages/run-graph';
import { enBranch } from './messages/branch';
import { enCapabilities } from './messages/capabilities';
import { enSubagent } from './messages/subagent';
import { enMusic } from './messages/music';
import { enBoot } from './messages/boot-en';
import { enSelf } from './messages/self-en';
import { enCapabilityCenter } from './messages/capability-center';
import { enSettingsSimple } from './messages/settings-simple';
import { enProject } from './messages/project';

/**
 * English dictionary (DeepPartial of zh-CN structure).
 * P0 paths must be complete; missing keys mechanically fall back to zh-CN.
 * 各片段按对应 zh 片段类型约束（DeepPartial），组合后整体仍受 ZhDictionary 校验。
 */
export const enUS: DeepPartialMessages<ZhDictionary> = {
  common: enCommon,
  nav: enNav,
  commandPalette: enCommandPalette,
  settings: enSettings,
  settingsQuick: enSettingsQuick,
  settingsProviders: enSettingsProviders,
  settingsMcp: enSettingsMcp,
  settingsBackup: enSettingsBackup,
  settingsGraph: enSettingsGraph,
  about: enAbout,
  chat: enChat,
  chatMessages: enChatMessages,
  toast: enToast,
  errors: enErrors,
  assistants: enAssistants,
  characterCards: enCharacterCards,
  templates: enTemplates,
  tuning: enTuning,
  contextInsights: enContextInsights,
  stage: enStage,
  meeting: enMeeting,
  knowledge: enKnowledge,
  knowledgeReparse: enKnowledgeReparse,
  knowledgeRelationSettings: enKnowledgeRelationSettings,
  knowledgeCompare: enKnowledgeCompare,
  documentViewer: enDocumentViewer,
  memory: enMemory,
  storyLine: enStoryLine,
  tasks: enTasks,
  flows: enFlows,
  flowRuns: enFlowRuns,
  share: enShare,
  shortcuts: enShortcuts,
  onboarding: enOnboarding,
  help: enHelp,
  flowEditor: enFlowEditor,
  voice: enVoice,
  voiceRoaming: enVoiceRoaming,
  voiceWindowEdge: enVoiceWindowEdge,
  voiceObservation: enVoiceObservation,
  audio: enAudio,
  background: enBackground,
  pet: enPet,
  avatar: enAvatar,
  flowExecution: enFlowExecution,
  runs: enRuns,
  toolDebug: enToolDebug,
  toolTrace: enToolTrace,
  agents: enAgents,
  agentTrace: enAgentTrace,
  emotion: enEmotion,
  event: enEvent,
  reminders: enReminders,
  customTriggers: enEventM5.customTriggers,
  eventStats: enEventM5.eventStats,
  relationship: enRelationship,
  modPack: enModPack,
  relationshipReport: enRelationshipReport,
  reports: enReports,
  approvals: enApprovals,
  audit: enAudit,
  plans: enPlans,
  timeline: enTimeline,
  runGraph: enRunGraph,
  branch: enBranch,
  capabilities: enCapabilities,
  subagent: enSubagent,
  music: enMusic,
  boot: enBoot,
  self: enSelf,
  capabilityCenter: enCapabilityCenter,
  settingsSimple: enSettingsSimple,
  project: enProject,
  opsMode: enOpsMode,
};
