'use client';

import type { VoiceDraft } from '@/features/voice/draft';
import type { ChatSession } from '../../hooks/use-chat-session';
import type { VoiceCompanion } from '../../hooks/use-chat-voice-companion';
import { Composer } from '../../composer/composer';
import { ChatVoiceControls } from '../../composer/chat-voice-controls';
import { ChatSetupBanner } from './chat-setup-banner';

interface Props {
  hasChatModel: boolean;
  session: ChatSession;
  playback: VoiceCompanion['playback'];
  voiceSettings: VoiceCompanion['voiceSettings'];
  ttsEnabled: boolean;
  onTtsToggle: (next: boolean) => void;
  handsfree: VoiceCompanion['handsfree'];
  voiceDraft: VoiceDraft;
  conversationId: string | null;
  visionEnabled: boolean;
  /** v6.3 M4：私聊模式的自定义输入提示 */
  placeholder?: string;
  taskMode: boolean;
  /** 私聊模式不传：隐藏「任务模式」开关 */
  onTaskModeChange?: (next: boolean) => void;
  draft: string;
  onDraftChange: (next: string) => void;
  focusToken: number;
  onSend: (content: string, attachmentIds?: string[]) => void;
  onStop: () => void;
}

/**
 * v6.0：输入区容器。
 *
 * 有对话模型时就是原来的 Composer；没有模型但有历史消息时换成配置条，
 * 让消息区继续可读（深链回看不再被整块引导遮住）。
 */
export function ChatComposerArea(props: Props) {
  if (!props.hasChatModel) return <ChatSetupBanner />;
  return (
    <Composer
      streaming={props.session.streaming}
      visionEnabled={props.visionEnabled}
      placeholder={props.placeholder}
      taskMode={props.taskMode}
      onTaskModeChange={props.onTaskModeChange}
      leading={
        <ChatVoiceControls
          ttsEnabled={props.ttsEnabled}
          onTtsToggle={props.onTtsToggle}
          asrEnabled={Boolean(props.voiceSettings?.asrEnabled)}
          inputMode={props.voiceSettings?.inputMode}
          handsfree={props.handsfree}
          streaming={props.session.streaming}
          messages={props.session.messages}
          playback={props.playback}
          conversationId={props.conversationId}
          voiceDraft={props.voiceDraft}
        />
      }
      draftValue={props.draft}
      onDraftChange={props.onDraftChange}
      focusToken={props.focusToken}
      onSend={props.onSend}
      onStop={props.onStop}
    />
  );
}
