import type {
  DesktopMode,
  DesktopModeChangeResult,
  DesktopModeLanguage,
  DesktopModeRequestResult,
} from './types';

/** v7.39 三模式固定话术（中英双语，不调用模型） */

export const DESKTOP_MODE_LABELS: Record<DesktopMode, { zh: string; en: string }> = {
  companion: { zh: '陪伴模式', en: 'companion mode' },
  background: { zh: '托管模式', en: 'background mode' },
  control: { zh: '接管模式', en: 'control mode' },
};

function label(mode: DesktopMode, lang: DesktopModeLanguage): string {
  return lang === 'en-US' ? DESKTOP_MODE_LABELS[mode].en : DESKTOP_MODE_LABELS[mode].zh;
}

export function replyModeSwitched(
  result: Pick<DesktopModeChangeResult, 'mode' | 'changed' | 'paused' | 'resumed' | 'manual'>,
  lang: DesktopModeLanguage,
): string {
  if (!result.changed) {
    return lang === 'en-US'
      ? `Already in ${label(result.mode, lang)}; nothing changed.`
      : `当前已经是「${label(result.mode, lang)}」，未做改动。`;
  }
  if (lang === 'en-US') {
    const parts = [`Switched to ${label(result.mode, lang)}.`];
    if (result.paused.length > 0) {
      parts.push(`Paused ${result.paused.length} active task(s) to release the desktop.`);
    }
    if (result.resumed) parts.push('Resumed the earliest released task.');
    if (result.manual.length > 0) {
      parts.push(`${result.manual.length} other task(s) stay paused — resume them manually when ready.`);
    }
    return parts.join(' ');
  }
  const parts = [`已切换到「${label(result.mode, lang)}」。`];
  if (result.paused.length > 0) {
    parts.push(`已让出桌面：暂停 ${result.paused.length} 个进行中的任务，切回「接管模式」可继续。`);
  }
  if (result.resumed) parts.push('已恢复最早被让出的任务。');
  if (result.manual.length > 0) {
    parts.push(`其余 ${result.manual.length} 个任务保持暂停，需要时请手动继续。`);
  }
  return parts.join('');
}

export function replyControlRequested(
  result: Pick<DesktopModeRequestResult, 'accepted' | 'mode' | 'reason'>,
  lang: DesktopModeLanguage,
): string {
  if (result.accepted) {
    return lang === 'en-US'
      ? 'Control requested (proposal only; mode unchanged). Say "switch to control mode" when ready.'
      : '已请求接管桌面（仅记录请求，不会自动切换）。确认后回复「切到接管模式」即可继续。';
  }
  if (result.reason === 'already_control') {
    return lang === 'en-US'
      ? 'Already in control mode.'
      : '当前已经是「接管模式」，无需再请求。';
  }
  if (result.reason === 'companion_readonly') {
    return lang === 'en-US'
      ? 'Companion mode does not touch computer tasks. Switch to background or control mode first.'
      : '当前是「陪伴模式」，不会操作电脑任务；请先切到「托管模式」或「接管模式」再请求。';
  }
  return lang === 'en-US'
    ? 'Control request was not recorded.'
    : '未能记录接管请求。';
}
