'use client';

import * as React from 'react';
import {
  SETTINGS_PANELS,
  type SettingsPanel,
  type SettingsPanelId,
} from '@/lib/settings/catalog';

/**
 * v7.70 ARC-06：设置面板逐面板按需加载。
 * 40+ 个面板不再静态进入设置页首屏 chunk；面板首次渲染（进入视口/搜索命中/深链）时才加载对应模块。
 * 供应商列表（providers）由页面注入节点，保持同步。
 */
const LazyDemoModePanel = React.lazy(() => import('../providers/demo-mode-panel').then((m) => ({ default: m.DemoModePanel })));
const LazyDefaultsPanel = React.lazy(() => import('../providers/defaults-panel').then((m) => ({ default: m.DefaultsPanel })));
const LazyAppearancePanel = React.lazy(() => import('../appearance/appearance-panel').then((m) => ({ default: m.AppearancePanel })));
const LazyBackgroundSettingsPanel = React.lazy(() => import('../appearance/background-settings-panel').then((m) => ({ default: m.BackgroundSettingsPanel })));
const LazyStagePreferencePanel = React.lazy(() => import('../appearance/stage-preference-panel').then((m) => ({ default: m.StagePreferencePanel })));
const LazyMcpPanel = React.lazy(() => import('../mcp/mcp-panel').then((m) => ({ default: m.McpPanel })));
const LazyPermissionPanel = React.lazy(() => import('../tools/permission-panel').then((m) => ({ default: m.PermissionPanel })));
const LazyToolBreakerPanel = React.lazy(() => import('../tools/tool-breaker-panel').then((m) => ({ default: m.ToolBreakerPanel })));
const LazyToolDebugPanel = React.lazy(() => import('../tools/tool-debug-panel').then((m) => ({ default: m.ToolDebugPanel })));
const LazySearchSettingsPanel = React.lazy(() => import('../tools/search-settings-panel').then((m) => ({ default: m.SearchSettingsPanel })));
const LazySkillsPanel = React.lazy(() => import('../skills/skills-panel').then((m) => ({ default: m.SkillsPanel })));
const LazyMemoryPanel = React.lazy(() => import('@/features/memory').then((m) => ({ default: m.MemoryPanel })));
const LazyWorkspacePanel = React.lazy(() => import('@/features/memory').then((m) => ({ default: m.WorkspacePanel })));
const LazyBackupPanel = React.lazy(() => import('../storage/backup').then((m) => ({ default: m.BackupPanel })));
const LazyArtifactPackPanel = React.lazy(() => import('../storage/artifact-pack-panel').then((m) => ({ default: m.ArtifactPackPanel })));
const LazyStorageCleanupPanel = React.lazy(() => import('../storage/storage-cleanup-panel').then((m) => ({ default: m.StorageCleanupPanel })));
const LazyWorkspaceRootsPanel = React.lazy(() => import('../storage/workspace-roots').then((m) => ({ default: m.WorkspaceRootsPanel })));
const LazyAboutPanel = React.lazy(() => import('../storage/about-panel').then((m) => ({ default: m.AboutPanel })));
const LazyHelpCenterPanel = React.lazy(() => import('@/features/help-center').then((m) => ({ default: m.HelpCenterPanel })));
const LazyVoicePreferencePanel = React.lazy(() => import('@/features/voice').then((m) => ({ default: m.VoicePreferencePanel })));
const LazyMusicLibraryPanel = React.lazy(() => import('@/features/music').then((m) => ({ default: m.MusicLibraryPanel })));
const LazyAudioOutputPanel = React.lazy(() => import('@/features/audio').then((m) => ({ default: m.AudioOutputPanel })));
const LazyKnowledgeRetrievalPanel = React.lazy(() => import('../storage/knowledge-retrieval-panel').then((m) => ({ default: m.KnowledgeRetrievalPanel })));
const LazyEmotionPanel = React.lazy(() => import('../dialog/emotion-panel').then((m) => ({ default: m.EmotionPanel })));
const LazyInteractionGraphPanel = React.lazy(() => import('../dialog/interaction-graph-panel').then((m) => ({ default: m.InteractionGraphPanel })));
const LazyRelationshipPanel = React.lazy(() => import('../dialog/relationship-panel').then((m) => ({ default: m.RelationshipPanel })));
const LazyEventPanel = React.lazy(() => import('../events/event-panel').then((m) => ({ default: m.EventPanel })));
const LazyScriptSchedulePanel = React.lazy(() => import('../script/script-schedule-panel').then((m) => ({ default: m.ScriptSchedulePanel })));
const LazyReminderPanel = React.lazy(() => import('@/features/reminders').then((m) => ({ default: m.ReminderPanel })));
const LazyCharacterCardsPanel = React.lazy(() => import('@/features/character-cards').then((m) => ({ default: m.CharacterCardsPanel })));
const LazyTuningPanel = React.lazy(() => import('@/features/tuning').then((m) => ({ default: m.TuningPanel })));
const LazyVrmImportSection = React.lazy(() => import('../appearance/vrm-import-section').then((m) => ({ default: m.VrmImportSection })));
const LazyVrmAvatarList = React.lazy(() => import('../appearance/vrm-avatar-list').then((m) => ({ default: m.VrmAvatarList })));
const LazyMotionImportSection = React.lazy(() => import('../appearance/motion-import-section').then((m) => ({ default: m.MotionImportSection })));
const LazyMotionList = React.lazy(() => import('../appearance/motion-list').then((m) => ({ default: m.MotionList })));
const LazyModPackPanel = React.lazy(() => import('../storage/mod-pack-panel').then((m) => ({ default: m.ModPackPanel })));
const LazyRelationshipReportPanel = React.lazy(() => import('../dialog/relationship-report-panel').then((m) => ({ default: m.RelationshipReportPanel })));
const LazyWorkSignalPanel = React.lazy(() => import('../dialog/work-signal-panel').then((m) => ({ default: m.WorkSignalPanel })));
const LazySubagentPanel = React.lazy(() => import('../subagent/subagent-panel').then((m) => ({ default: m.SubagentPanel })));
const LazyCapabilityTrustSection = React.lazy(() => import('../tools/capability-trust-section').then((m) => ({ default: m.CapabilityTrustSection })));
const LazyAgentGovernanceSection = React.lazy(() => import('../tools/agent-governance-section').then((m) => ({ default: m.AgentGovernanceSection })));
const LazyBranchLimitsPanel = React.lazy(() => import('../branch/limits-panel').then((m) => ({ default: m.BranchLimitsPanel })));
const LazySelfPanel = React.lazy(() => import('@/features/self').then((m) => ({ default: m.SelfPanel })));

interface PanelRenderOptions {
  autoCreateCard: boolean;
  /** 搜索时只创建匹配面板，避免为已过滤的重型组件生成 React 节点。 */
  panelIds?: ReadonlySet<SettingsPanelId>;
  /** 供应商列表节点由页面注入（依赖页面级查询与弹窗状态） */
  providers: React.ReactNode;
}

type PanelRenderer = (options: PanelRenderOptions) => React.ReactNode;

function withSuspense(node: React.ReactNode): React.ReactNode {
  return (
    <React.Suspense
      fallback={
        <div
          className="min-h-24 animate-pulse rounded-lg border bg-muted/20"
          data-testid="settings-panel-loading"
          aria-hidden="true"
        />
      }
    >
      {node}
    </React.Suspense>
  );
}

const PANEL_RENDERERS: Record<SettingsPanelId, PanelRenderer> = {
  'demo-mode': () => withSuspense(<LazyDemoModePanel />),
  providers: ({ providers }) => providers,
  defaults: () => withSuspense(<LazyDefaultsPanel />),
  appearance: () => withSuspense(<LazyAppearancePanel />),
  background: () => withSuspense(<LazyBackgroundSettingsPanel />),
  'stage-preference': () => withSuspense(<LazyStagePreferencePanel />),
  'avatar-import': () => withSuspense(<LazyVrmImportSection />),
  'avatar-list': () => withSuspense(<LazyVrmAvatarList />),
  'motion-import': () => withSuspense(<LazyMotionImportSection />),
  'motion-list': () => withSuspense(<LazyMotionList />),
  'voice-preference': () => withSuspense(<LazyVoicePreferencePanel />),
  'audio-output': () => withSuspense(<LazyAudioOutputPanel />),
  'music-library': () => withSuspense(<LazyMusicLibraryPanel />),
  'work-signal': () => withSuspense(<LazyWorkSignalPanel />),
  emotion: () => withSuspense(<LazyEmotionPanel />),
  relationship: () => withSuspense(<LazyRelationshipPanel />),
  'relationship-report': () => withSuspense(<LazyRelationshipReportPanel />),
  'interaction-graph': () => withSuspense(<LazyInteractionGraphPanel />),
  self: () => withSuspense(<LazySelfPanel />),
  events: () => withSuspense(<LazyEventPanel />),
  'script-schedule': () => withSuspense(<LazyScriptSchedulePanel />),
  reminder: () => withSuspense(<LazyReminderPanel />),
  'search-settings': () => withSuspense(<LazySearchSettingsPanel />),
  mcp: () => withSuspense(<LazyMcpPanel />),
  permissions: () => withSuspense(<LazyPermissionPanel />),
  'tool-breaker': () => withSuspense(<LazyToolBreakerPanel />),
  'tool-debug': () => withSuspense(<LazyToolDebugPanel />),
  'capability-trust': () => withSuspense(<LazyCapabilityTrustSection />),
  'agent-governance': () => withSuspense(<LazyAgentGovernanceSection />),
  'branch-limits': () => withSuspense(<LazyBranchLimitsPanel />),
  skills: () => withSuspense(<LazySkillsPanel />),
  subagent: () => withSuspense(<LazySubagentPanel />),
  tuning: () => withSuspense(<LazyTuningPanel />),
  'character-cards': ({ autoCreateCard }) => withSuspense(<LazyCharacterCardsPanel autoCreate={autoCreateCard} />),
  'knowledge-retrieval': () => withSuspense(<LazyKnowledgeRetrievalPanel />),
  'mod-pack': () => withSuspense(<LazyModPackPanel />),
  memory: () => withSuspense(<LazyMemoryPanel />),
  'memory-workspace': () => withSuspense(<LazyWorkspacePanel />),
  'workspace-roots': () => withSuspense(<LazyWorkspaceRootsPanel />),
  backup: () => withSuspense(<LazyBackupPanel />),
  'artifact-pack': () => withSuspense(<LazyArtifactPackPanel />),
  'storage-cleanup': () => withSuspense(<LazyStorageCleanupPanel />),
  'help-center': () => withSuspense(<LazyHelpCenterPanel />),
  about: () => withSuspense(<LazyAboutPanel />),
};

interface SettingsPanelEntry {
  meta: SettingsPanel;
  /** 惰性创建：分组未接近视口时不执行重型面板渲染器。 */
  render: () => React.ReactNode;
}

export function createSettingsPanelEntries(options: PanelRenderOptions): SettingsPanelEntry[] {
  return SETTINGS_PANELS
    .filter((meta) => !options.panelIds || options.panelIds.has(meta.id))
    .map((meta) => ({ meta, render: () => PANEL_RENDERERS[meta.id](options) }));
}
