'use client';

import * as React from 'react';
import type { Conversation } from '@wbfm/shared/types';
import type { PetChatPromptKey } from '@wbfm/shared/pet';
import type { MessageKey } from '@wbfm/shared/i18n';
import { Spinner } from '@/components/common/state';
import { useToast } from '@/components/common/toast';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useAssistants } from '@/lib/hooks/assistant';
import { useConversations } from '@/lib/hooks/chat';
import { useAllModels, useSettings } from '@/lib/hooks/provider';
import { ConversationRenameDialog } from '../sidebar/conversation-rename-dialog';
import { ConversationShareDialog } from '../sidebar/conversation-share-dialog';
import { ConversationSummaryDialog } from '../sidebar/conversation-summary-dialog';
import { ConversationBudgetHost } from '../sidebar/conversation-budget-host';
import { ConversationSidebar } from '../sidebar/conversation-sidebar';
import { ChatHeader } from './chat-header';
import { MessageList } from '../message/message-list';
import { ChatComposerArea } from './setup/chat-composer-area';
import { ToolConfirmHost } from '../overlay/tool-confirm';
import { LocalSearchStartHost } from '../overlay/local-search/local-search-start-host';
import { useChatVoiceCompanion } from '../hooks/use-chat-voice-companion';
import { useConversationActions } from './use-conversation-actions';
import { ProactiveBubbleBar } from '../overlay/proactive-bubble';
import { useVoiceDraft } from '@/features/voice/draft';
import { useChatEvents } from '../hooks/use-chat-events';
import { useFirstAsk } from '../hooks/use-first-ask';
import { ChatSetupGuide } from './chat-setup-guide';
import { RecalledMemoriesBar } from '../overlay/recalled-memories-bar';
import { MemoryConfirmBar } from '../overlay/confirm/memory-confirm-bar';
import { BudgetWarningBar } from '../overlay/budget';
import { useChatDeepLink } from '../hooks/use-chat-deep-link';
import { useTtfv } from './use-ttfv';
import { ChatStageBar, useChatModelView } from '../stage';
import { FirstTokenBudgetHost } from '../perf/first-token-budget-host';
import { useFirstTokenBudget } from '../perf/use-first-token-budget';
import { getPetBridge } from '@/features/pet/bridge';
import { PetDirectorDialog } from '@/features/pet/director';
import { LazyChatAvatarRail } from './chat-avatar-rail-lazy';
/** v4.15：桌宠「聊两句」语义键 → 草稿文案（只预填，不发送） */
const PET_CHAT_PROMPT_MESSAGE: Record<PetChatPromptKey, MessageKey> = {
  greet: 'pet.chat.greet',
  comfort: 'pet.chat.comfort',
  play: 'pet.chat.play',
};

export function ChatPage({
  deepLinkConversationId = null,
  deepLinkMessageId = null,
}: {
  deepLinkConversationId?: string | null;
  deepLinkMessageId?: string | null;
} = {}) {
  const { data: assistants, isLoading: assistantsLoading } = useAssistants();
  const { data: settings } = useSettings();
  const { data: models } = useAllModels();
  const toast = useToast();
  const { t } = useI18n();

  const [assistantId, setAssistantId] = React.useState<string>('');
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [renaming, setRenaming] = React.useState<Conversation | null>(null);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [summaryOpen, setSummaryOpen] = React.useState(false);
  const [budgetOpen, setBudgetOpen] = React.useState(false);
  // v6.3 M3b：对话内导演台
  const [directorOpen, setDirectorOpen] = React.useState(false);
  // v1.4：任务模式会话级开关（默认关，不跨会话/助手持久化；切换即复位）
  const [taskMode, setTaskMode] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [composerFocus, setComposerFocus] = React.useState(0);
  // v2.25：PTT 识别先入草稿再润色，点发送才发出（免手 VAD 不经过这里）
  const voiceDraft = useVoiceDraft({ draft, onChange: setDraft, requestFocus: () => setComposerFocus((v) => v + 1) });

  // v4.15：桌宠右键「聊两句」→ 只预填草稿并聚焦输入区，是否发送由用户决定
  React.useEffect(() => {
    const bridge = getPetBridge();
    if (!bridge) return;
    return bridge.onChatRequest((key) => {
      setDraft(t(PET_CHAT_PROMPT_MESSAGE[key]));
      setComposerFocus((v) => v + 1);
    });
  }, [t]);

  React.useEffect(() => {
    if (!assistantId && assistants && assistants.length > 0) {
      setAssistantId(assistants[0]!.id);
    }
  }, [assistants, assistantId]);

  const conversationsQuery = useConversations(assistantId || undefined);
  const currentAssistant = assistants?.find((item) => item.id === assistantId) ?? null;
  const currentConversation =
    conversationsQuery.data?.find((item) => item.id === conversationId) ?? null;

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
  });
  const { session, voiceSettings, ttsEnabled, handleTtsToggle, handsfree, petOpen } = companion;
  const firstTokenBudget = useFirstTokenBudget(session.streamTiming);
  useTtfv(session.messages.some((m) => m.role === 'assistant' && m.content.trim().length > 0));

  // v1.7 剧情事件编排（情绪基线/舞台/触发器；桌宠打开时主窗仍承接 TTS 与中继）
  const { expression: avatarExpression, stage: eventStage } = useChatEvents({
    assistantId,
    messages: session.messages,
    proactiveContent: companion.proactiveBubble?.content ?? null,
    settings,
    voiceSettings,
    hasChatModel,
    ttsEnabled,
    ttsReady: Boolean(companion.voiceModelStatus?.ttsReady),
    convLocked: session.streaming || handsfree.voiceState !== 'idle',
    ttsSpeaking: companion.playback.speaking,
    playback: {
      enqueue: companion.playback.enqueue,
      cancel: companion.playback.cancel,
      waitDrained: companion.playback.waitDrained,
    },
  });

  // v2.4 M1 T6：向导 firstAsk 步选中的示例问题，模型就绪后自动发出一次
  useFirstAsk(session.send, hasChatModel);

  const switchAssistant = (id: string) => { session.reset(); setTaskMode(false); setDraft(''); setAssistantId(id); setConversationId(null); };
  const newChat = () => { session.reset(); setTaskMode(false); setDraft(''); setConversationId(null); };
  const selectConversation = (id: string) => { session.reset(); setTaskMode(false); setDraft(''); setConversationId(id); };

  // v2.6 M4：记忆来源深链（/chat?conversation=&message=）
  useChatDeepLink({
    conversationId: deepLinkConversationId,
    onConversation: (conversation) => {
      setAssistantId(conversation.assistantId);
      selectConversation(conversation.id);
    },
  });
  const warnMissingMessage = React.useCallback(() => toast.error(t('memory.sourceMessageMissing')), [toast, t]);

  // Electron 渲染进程不支持 window.prompt，统一使用应用内弹窗
  const { submitRename, remove } = useConversationActions(conversationId, () =>
    setConversationId(null),
  );

  /** HITL 工具确认与预算弹窗由独立容器承接，页面只保留开关状态 */

  if (assistantsLoading) return <Spinner />;

  return (
    <div className="flex h-full" data-testid="chat-page">
      <ConversationSidebar
        conversations={conversationsQuery.data ?? []}
        activeId={conversationId}
        disabled={!assistantId}
        onSelect={selectConversation}
        onNew={newChat}
        onRename={setRenaming}
        onDelete={(conversation) => void remove(conversation)}
      />
      <ConversationRenameDialog
        conversation={renaming}
        onOpenChange={(open) => {
          if (!open) setRenaming(null);
        }}
        onSubmit={submitRename}
      />
      <ConversationShareDialog
        conversationId={conversationId}
        open={shareOpen}
        onOpenChange={setShareOpen}
      />
      <ConversationSummaryDialog conversation={currentConversation} open={summaryOpen} onOpenChange={setSummaryOpen} />
      <ConversationBudgetHost
        conversation={currentConversation}
        open={budgetOpen}
        onOpenChange={setBudgetOpen}
      />
      <PetDirectorDialog open={directorOpen} onOpenChange={setDirectorOpen} />
      <ToolConfirmHost session={session} conversationId={conversationId} />
      <LocalSearchStartHost state={session.localSearchStart} />
      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHeader
          assistants={assistants ?? []}
          assistantId={assistantId}
          currentAssistant={currentAssistant}
          currentConversation={currentConversation}
          onAssistantChange={switchAssistant}
          onShowSummary={() => setSummaryOpen(true)}
          onShare={() => setShareOpen(true)}
          onShowBudget={() => setBudgetOpen(true)}
          onOpenDirector={() => setDirectorOpen(true)}
        />

        {/* v6.0：无模型但有历史（或深链）时保留消息区只读回看，输入区降级为配置条 */}
        {hasChatModel || session.messages.length > 0 || Boolean(deepLinkConversationId) ? (
          <>
            {conversationId && (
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
            <RecalledMemoriesBar memories={session.recalledMemories} />
            {session.budgetWarning && (
              <BudgetWarningBar
                warning={session.budgetWarning}
                onAdjust={() => setBudgetOpen(true)}
                onDismiss={session.dismissBudgetWarning}
              />
            )}
            <MessageList
              messages={session.messages}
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
              onHighlightMissing={warnMissingMessage}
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
              onStop={session.stop}
              onReduceContext={() => setBudgetOpen(true)}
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
              visionEnabled={visionEnabled && !taskMode}
              taskMode={taskMode}
              onTaskModeChange={setTaskMode}
              draft={draft}
              onDraftChange={setDraft}
              focusToken={composerFocus}
              onSend={(content, attachmentIds) =>
                taskMode ? void session.sendTask(content) : session.send(content, attachmentIds)
              }
              onStop={session.stop}
            />
          </>
        ) : (
          <ChatSetupGuide />
        )}
      </div>
      {voiceSettings?.avatarEnabled && hasChatModel && !petOpen && (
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
