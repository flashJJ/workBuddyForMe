import type { MessageKey } from '@wbfm/shared/i18n';
import type { PropRegistry } from '../../../vrm/props/prop-manifest';
import type { ScriptCueSession } from '../../intent/cue-session';
import type { PosePresetActions, VrmCueTarget } from '../contracts';

export const DEFAULT_EXPRESSION_HOLD_MS = 2000;
export const DEFAULT_LINE_MS = 3200;

export interface VrmCueAdapterOptions {
  controller: VrmCueTarget;
  /** 字幕气泡（i18n key，与旧 executor 的 showSubtitle 同口径） */
  showSubtitle?: (key: MessageKey, durationMs?: number) => void;
  /** 指定文案发声（TTS 队列），缺省时 pool speak 回退到字幕 */
  speakText?: (text: string, tts: boolean) => void;
  /** look target=pointer 时的归一化坐标来源（-1..1） */
  getPointer?: () => { x: number; y: number } | null;
  /** 覆盖/扩展内置 pose 预设 */
  presets?: Readonly<Record<string, PosePresetActions>>;
  /** v4.3 M3：内置 + 包内道具注册表；缺省使用内置道具 */
  getProps?: () => PropRegistry | undefined;
  /** U2-1：仅 PetStage 注入；独立预览/测试不做 claim 仲裁。 */
  cueSession?: ScriptCueSession;
}
