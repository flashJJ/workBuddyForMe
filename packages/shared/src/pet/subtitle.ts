/**
 * v6.3 M4：桌宠字幕口径（纯函数）。
 *
 * 优先级：表演台词 > 语音字幕 > 本地短句；
 * 舞台说明 / 选项列表 / 分隔线不朗读、不进气泡。
 */

/** 整段舞台说明（【微笑】）、选项（A. / A、）或纯分隔线（—— / ---） */
export function isStageDirectionFragment(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^【[^】]*】$/.test(trimmed)) return true;
  if (/^[A-Za-z][.、)）]\s*\S/.test(trimmed)) return true;
  if (/^[—\-－]{2,}$/.test(trimmed)) return true;
  return false;
}

/** 去掉句中/句首的舞台说明括号内容（【微笑】等），保留正常台词 */
export function stripStageDirections(text: string): string {
  return text.replace(/【[^】]*】/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface PetSubtitleInput {
  /** 安静模式：整块隐藏 */
  quiet: boolean;
  /** 表演指令台词（say）——最高优先级 */
  performance: string;
  /** 当前是否在朗读 */
  speaking: boolean;
  /** 主窗中继的语音字幕 */
  voiceSubtitle: string;
  /** 本地短句（摸头/低语/打字） */
  localLine: string;
}

/** 桌宠气泡最终显示文本；空串表示不显示 */
export function resolvePetSubtitle(input: PetSubtitleInput): string {
  if (input.quiet) return '';
  if (input.performance) return input.performance;
  if (input.speaking && input.voiceSubtitle) return input.voiceSubtitle;
  if (input.localLine) return input.localLine;
  return input.voiceSubtitle;
}
