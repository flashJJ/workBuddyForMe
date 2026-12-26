import type { OwnershipLanguage } from '../task-ownership';

/** v7.37 任务控制固定话术（中英双语，不调用模型；D-3） */

export type ReplyLanguage = OwnershipLanguage;

const TITLE_MAX_CHARS = 30;

function clipTitle(title: string): string {
  const text = title.replace(/\s+/g, ' ').trim() || '任务';
  return text.length > TITLE_MAX_CHARS ? `${text.slice(0, TITLE_MAX_CHARS - 1)}…` : text;
}

export function replyPaused(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Paused task "${t}". Say "continue" to resume.`
    : `已暂停任务「${t}」。回复「继续」可恢复。`;
}

export function replyResumed(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Resumed task "${t}".`
    : `已继续任务「${t}」。`;
}

export function replyAlreadyRunning(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Task "${t}" is already running.`
    : `任务「${t}」正在运行中，无需继续。`;
}

export function replyMultipleRunning(count: number, lang: ReplyLanguage): string {
  return lang === 'en-US'
    ? `${count} tasks are already running.`
    : `当前有 ${count} 个任务都在运行中，无需恢复。`;
}

export function replyStopped(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Stopped task "${t}".`
    : `已停止任务「${t}」。`;
}

export function replySteered(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Forwarded your update to task "${t}"; it will take effect at the next step.`
    : `已把你的补充要求转达给任务「${t}」，将在下一步生效。`;
}

export function replyClarify(titles: readonly string[], lang: ReplyLanguage): string {
  const list = titles
    .slice(0, 3)
    .map((title) => (lang === 'en-US' ? `"${clipTitle(title)}"` : `「${clipTitle(title)}」`))
    .join(lang === 'en-US' ? ', ' : '、');
  const more = titles.length > 3 ? (lang === 'en-US' ? ` and ${titles.length - 3} more` : `等 ${titles.length} 个`) : '';
  return lang === 'en-US'
    ? `Multiple active tasks matched (${list}${more}); nothing was changed to avoid mistakes. Please operate the target task from the Tasks page.`
    : `当前有多个进行中的任务（${list}${more}），为避免误操作未执行；请到任务页选择目标任务操作。`;
}

export function replyNeedsConfirm(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Stop task "${t}"? Reply "confirm cancel" to proceed; any other message cancels this request.`
    : `要终止任务「${t}」吗？回复「确认终止」执行，其他消息会取消本次操作。`;
}

export function replyTaskGone(title: string, lang: ReplyLanguage): string {
  const t = clipTitle(title);
  return lang === 'en-US'
    ? `Task "${t}" is no longer active; nothing was changed.`
    : `任务「${t}」已不在运行，未执行操作。`;
}
