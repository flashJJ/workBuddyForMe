'use client';

import * as React from 'react';

import { Spinner } from '@/components/common/state';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useAssistants } from '@/lib/hooks/assistant';
import { useConversationDetail } from '@/lib/hooks/chat';
import { useAllModels, useProviders, useSettings } from '@/lib/hooks/provider';
import { ConversationSidebar } from '../sidebar/conversation-sidebar';
import { MessageList } from '../message/message-list';
import { ChatComposerArea } from './setup/chat-composer-area';
import { ToolConfirmHost } from '../overlay/tool-confirm';
import { LocalSearchStartHost } from '../overlay/local-search/local-search-start-host';
import { useChatVoiceCompanion } from '../hooks/use-chat-voice-companion';

import { ProactiveBubbleBar } from '../overlay/proactive-bubble';
import { useVoiceDraft } from '@/features/voice/draft';
import { useChatEvents } from '../hooks/use-chat-events';
import { useFirstAsk } from '../hooks/use-first-ask';
import { ChatSetupGuide } from './chat-setup-guide';
import { RecalledMemoriesBar } from '../overlay/recalled-memories-bar';
import { MemoryConfirmBar } from '../overlay/confirm/memory-confirm-bar';
import { BudgetWarningBar } from '../overlay/budget';
import { useTtfv } from './use-ttfv';
import { ChatStageBar, useChatModelView } from '../stage';
import { FirstTokenBudgetHost } from '../perf/first-token-budget-host';
import { useFirstTokenBudget } from '../perf/use-first-token-budget';
import { ChatPageHeader, usePetChatChrome, usePetChatDraftPrefill, usePetChatRoom, usePetChatSessionSwitch } from './pet-chat';
import { useChatBroadcastSync } from '../sync';
import { LazyChatAvatarRail } from './chat-avatar-rail-lazy';
import { ChatPageDialogs } from './workspace/chat-page-dialogs';
import { useChatWorkspaceActions } from './workspace/use-chat-workspace-actions';
import { useChatWorkspaceData } from './workspace/use-chat-workspace-data';
import { useOpsChatEntry } from './workspace/use-ops-chat-entry';

export function ChatPage({
  deepLinkConversationId = null,
  deepLinkMessageId = null,
  petMode = false,
  petWindowHost = false,
}: {
  deepLinkConversationId?: string | null;
  deepLinkMessageId?: string | null;
  /** v6.3 M4：/chat?pet=1 私聊模式；v6.4 M1 增加 host=pet-window 独立窗布局 */
  petMode?: boolean;
  petWindowHost?: boolean;
} = {}) {
  const { data: assistants, isLoading: assistantsLoading } = useAssistants();
  const { data: settings, isLoading: settingsLoading } = useSettings();
  const { data: providers, isLoading: providersLoading } = useProviders();
  const { data: models } = useAllModels();
  const { t } = useI18n();

  const [assistantId, setAssistantId] = React.useState<string>('');
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [taskMode, setTaskMode] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [composerFocus, setComposerFocus] = React.useState(0);
  // v2.25：PTT 识别先入草稿再润色，点发送才发出（免手 VAD 不经过这里）
  const voiceDraft = useVoiceDraft({ draft, onChange: setDraft, requestFocus: () => setComposerFocus((v) => v + 1) });

  // v4.15：桌宠右键「聊两句」→ 只预填草稿并聚焦输入区，是否发送由用户决定
  const prefillFromPet = React.useCallback((text: string) => {
    setDraft(text);
    setComposerFocus((v) => v + 1);
  }, []);
  usePetChatDraftPrefill(prefillFromPet);

  // v6.3 M4：工作面只拉 work；私聊单独走幂等房间接口
  // v7.40：工作区会话列按项目组织（不按助手过滤），草稿归属由 workspace 持有
  const petRoom = usePetChatRoom({ assistantId: petMode ? assistantId : '', enabled: petMode });
  usePetChatChrome(petWindowHost ? 'window' : petMode);
  const workspace = useChatWorkspaceData({ enabled: !petMode, conversationId: petMode ? null : conversationId });
  const conversationDetail = useConversationDetail(petMode ? null : conversationId, !petMode);
  const currentConversation = petMode
    ? petRoom.conversation
    : (conversationDetail.data ?? workspace.listedConversation ?? null);
  const currentAssistant = assistants?.find((item) => item.id === assistantId) ?? null;

  const { hasChatModel, visionEnabled } = useChatModelView({
    assistant: currentAssistant,
    conversation: currentConversation,
    defaultChatModelId: settings?.defaultChatModelId,
    models,
  });

  // 语音伴侣聚合：TTS 播放/PTT/VAD/桌宠中继/F8 主动说话（主窗唯一音频出口）
  const companion = useChatVoiceCompanion({
    assistantId,
    conversationId,
    onConversationCreated: setConversationId,
    hasChatModel,
    projectId: workspace.pendingProjectId,
    // v6.4 M2：窗口角色决定语音出口租约（host=pet-window 可抢占）
    voiceRole: petWindowHost ? 'pet-chat' : 'main',
  });
  const { session, voiceSettings, ttsEnabled, handleTtsToggle, handsfree, petOpen } = companion;
  const chatSync = useChatBroadcastSync({ conversationId, kind: petMode ? 'pet' : 'work', streaming: session.streaming, stop: session.stop }); // v6.4 M3 跨窗同步
  const switchPetRoom = React.useCallback((id: string) => { session.reset(); setTaskMode(false); setDraft(''); setConversationId(id); }, [session]);
  usePetChatSessionSwitch({
    enabled: petMode,
    roomId: petRoom.conversation?.id ?? null,
    activeId: conversationId,
    onSwitch: switchPetRoom,
  });
  const firstTokenBudget = useFirstTokenBudget(session.streamTiming);
  useTtfv(session.messages.some((m) => m.role === 'assistant' && m.content.trim().length > 0));

  // v7.40：项目分组 / 新对话归属 / 会话移动与置顶归档 / 弹窗状态（切换助手不改项目、不改写旧会话）
  const actions = useChatWorkspaceActions({
    assistantId, assistants: assistants ?? [], conversationId, currentConversation, workspace,
    flushSession: () => { session.reset(); setTaskMode(false); setDraft(''); },
    setConversationId, setAssistantId, deepLinkConversationId, enabled: !petMode, globalDefaultKnowledgeBaseIds: settings?.globalDefaultKnowledgeBaseIds });

  // v7.59：页面版桌宠指挥模式入口（创建/复用 kind=ops 会话）
  const opsEntry = useOpsChatEntry({ assistantId, assistants: assistants ?? [], setAssistantId, setConversationId, setPendingProjectId: workspace.setPendingProjectId, flushSession: () => { session.reset(); setTaskMode(false); setDraft(''); } });

  // v1.7 剧情事件编排（情绪基线/舞台/触发器；桌宠打开时主窗仍承接 TTS 与中继）
  const { expression: avatarExpression, stage: eventStage } = useChatEvents({
    assistantId,
    messages: session.messages,
    proactiveContent: companion.proactiveBubble?.content ?? null,
    settings,
    voiceSettings,
    hasChatModel,
    ttsEnabled: companion.ttsGated, // v6.5 M3：窗口静音/失焦降级后事件脚本不再申请 TTS
    ttsReady: Boolean(companion.voiceModelStatus?.ttsReady),
    convLocked: session.streaming || handsfree.voiceState !== 'idle',
    petOpen,
    ttsSpeaking: companion.playback.speaking,
    playback: companion.playback,
  });

  // v2.4 M1 T6：向导 firstAsk 步选中的示例问题，模型就绪后自动发出一次
  useFirstAsk(session.send, hasChatModel);

  // v7.70：设置/供应商/模型列表尚未就绪时先显示加载态，避免刷新对话页闪现「无可用模型」空态
  const modelBootLoading = settingsLoading || providersLoading || (providers !== undefined && models === undefined);
  if (assistantsLoading || modelBootLoading) return <Spinner />;

  return (
    <div className="flex h-full" data-testid="chat-page">
      {!petMode && (
        <ConversationSidebar {...actions.sidebarProps} activeId={conversationId} disabled={!assistantId} onOpenOps={opsEntry.openOpsChat} opsOpening={opsEntry.opsOpening} />
      )}
      <ChatPageDialogs
        actions={actions}
        assistants={assistants ?? []}
        conversationId={conversationId}
        currentConversation={currentConversation}
        currentAssistant={currentAssistant}
      />
      <ToolConfirmHost session={session} conversationId={conversationId} />
      <LocalSearchStartHost state={session.localSearchStart} />
      <div className="flex min-w-0 flex-1 flex-col">
        <ChatPageHeader
          petWindowHost={petWindowHost}
          muted={companion.muted} onToggleMuted={companion.toggleMuted}
          assistants={assistants ?? []} assistantId={assistantId}
          currentAssistant={currentAssistant} currentConversation={currentConversation}
          onAssistantChange={actions.switchAssistant} {...actions.headerActions}
          petMode={petMode} onExitPetChat={() => window.location.assign('/chat')}
          {...actions.projectHeader}
        />
        {/* v6.0：无模型但有历史（或深链）时保留消息区只读回看，输入区降级为配置条 */}
        {hasChatModel || session.messages.length > 0 || Boolean(deepLinkConversationId) ? (
          <>
            {!petMode && conversationId && (
              <ChatStageBar
                conversationId={conversationId}
                streaming={session.streaming}
                draft={draft}
                conversationModelId={currentConversation?.modelId ?? null}
                assistantModelId={currentAssistant?.modelId ?? null}
                defaultModelId={settings?.defaultChatModelId ?? null}
                onTaskPrepared={(text) => { setDraft(text); setComposerFocus((value) => value + 1); }}
              />
            )}
            {!petMode && <RecalledMemoriesBar memories={session.recalledMemories} />}
            {session.budgetWarning && (
              <BudgetWarningBar
                warning={session.budgetWarning}
                onAdjust={() => actions.setModal('budget', true)}
                onDismiss={session.dismissBudgetWarning}
              />
            )}
            <MessageList
              messages={session.messages} petMode={petMode} opsMode={currentConversation?.kind === 'ops'}
              conversationId={conversationId}
              assistantName={currentAssistant?.name ?? t('chat.defaultAssistantName')}
              streaming={session.streaming}
              agentCards={session.agentCards}
              onRetry={hasChatModel ? session.retry : undefined}
              onRetryWithFallback={
                currentAssistant?.fallbackModelId ? session.retryWithFallback : undefined
              }
              onRestoreInput={(text) => {
                setDraft(text);
                setComposerFocus((value) => value + 1);
              }}
              onResend={hasChatModel ? session.send : undefined}
              onFeedback={session.applyFeedback}
              streamTiming={session.streamTiming}
              highlightMessageId={deepLinkMessageId}
              onHighlightMissing={actions.warnMissingMessage}
              onUsePrompt={(text) => { setDraft(text); setComposerFocus((value) => value + 1); }}
              virtualizationEnabled={settings?.chatVirtualizationEnabled !== false}
            />
            {companion.proactiveBubble && (
              <ProactiveBubbleBar
                bubble={companion.proactiveBubble}
                assistantName={currentAssistant?.name ?? t('chat.defaultAssistantName')}
                onDismiss={companion.dismissProactive}
              />
            )}
            <FirstTokenBudgetHost
              budget={firstTokenBudget}
              onStop={chatSync.stop}
              onReduceContext={() => actions.setModal('budget', true)}
            />
            <MemoryConfirmBar conversationId={conversationId} streaming={session.streaming} />
            <ChatComposerArea
              hasChatModel={hasChatModel}
              session={session}
              playback={companion.playback}
              voiceSettings={voiceSettings}
              ttsEnabled={ttsEnabled}
              onTtsToggle={handleTtsToggle}
              handsfree={handsfree}
              voiceDraft={voiceDraft}
              conversationId={conversationId}
              visionEnabled={!petMode && visionEnabled && !taskMode}
              taskMode={!petMode && taskMode}
              onTaskModeChange={petMode ? undefined : setTaskMode}
              placeholder={petMode ? t('chat.petMode.placeholder') : currentConversation?.kind === 'ops' ? t('opsMode.placeholder') : undefined}
              draft={draft}
              onDraftChange={setDraft}
              focusToken={composerFocus}
              onSend={(content, attachmentIds) =>
                taskMode ? void session.sendTask(content) : session.send(content, attachmentIds)
              }
              onStop={chatSync.stop}
            />
          </>
        ) : (
          <ChatSetupGuide />
        )}
      </div>
      {voiceSettings?.avatarEnabled && hasChatModel && !petOpen && !petWindowHost && (
        <LazyChatAvatarRail
          modelId={voiceSettings.avatarModelId || 'haru'}
          expression={avatarExpression}
          eventStage={eventStage}
          getLevel={companion.playback.getLevel}
          speaking={companion.playback.speaking}
        />
      )}
    </div>
  );
}
