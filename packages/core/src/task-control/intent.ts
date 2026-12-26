import type { DesktopMode } from '../desktop-mode';

/**
 * v7.37 统一任务控制意图解析（候选 23）：
 * - 纯规则、零模型调用；动作集固定 pause / resume / cancel / revise / status；
 * - explicitness=explicit 表示明确提到「任务」或完整命令（无活跃任务时返回解释）；
 * - explicitness=contextual 表示依赖当前活跃任务的短句（如「暂停」「继续」「别做了」），
 *   无 owned 活跃任务时由调用方回落正常对话，避免劫持寒暄/续写。
 * v7.39（候选 30）：新增 mode 动作——三模式切换与请求接管，均需显式模式词/动词，避免误伤。
 */

export type TaskControlAction = 'pause' | 'resume' | 'cancel' | 'revise' | 'status' | 'mode';
export type TaskControlExplicitness = 'explicit' | 'contextual';

export interface ParsedTaskControlIntent {
  action: TaskControlAction;
  explicitness: TaskControlExplicitness;
  /** revise 的补充要求正文 */
  requirement?: string;
  /** v7.39：mode 动作的目标模式 */
  mode?: DesktopMode;
  /** v7.39：mode 动作只记录接管请求（不切换模式） */
  requestOnly?: boolean;
  /** 命中规则名（观测/调试） */
  rule: string;
}

const MAX_COMMAND_CHARS = 24;
const MAX_REQUIREMENT_CHARS = 500;

/** 误伤防护：这些短语不当作任务控制（revise 的要求正文不受此限） */
const EXCLUDED_COMMAND_RE = /安静|别说|闭嘴|播放|音乐|视频|音频|歌曲|唱歌/;
/** 多从句混合消息（如「帮我写周报，顺便看任务进度」）：交回正常模型 + 进度块按需注入 */
const MULTI_CLAUSE_RE = /[，,；;]/;

const REVISE_RE = /^(?:请|帮我)?(?:改一下要求|改下要求|修改要求|补充要求|新增要求|再加一条要求|另外加一条要求|把要求改成|要求改成)\s*[：:，,]?\s*(.+)$/;
const REVISE_EN_RE = /^(?:revise|update)(?:\s+the)?\s+(?:requirement|task)(?:\s+to)?\s*[:：]\s*(.+)$/i;

const CANCEL_EXPLICIT_RE =
  /(?:取消|终止|停止|停掉|结束)(?:这个|当前|正在运行的)?(?:的)?(?:任务|活儿)|(?:把|将)?(?:这个|当前)?(?:任务|活儿)(?:先)?(?:停掉|停止|取消|终止|别做了|别弄了|不做了)/;
const CANCEL_CONTEXTUAL_RE =
  /^(?:别做了|别弄了|不做了|不用做了|停了吧?|停下吧?|取消|取消吧|终止|停止|停止吧|算了别做了)$/;
const CANCEL_EN_EXPLICIT_RE = /^(?:cancel|stop|abort)\s+(?:the\s+)?(?:task|work)$/i;
const CANCEL_EN_CONTEXTUAL_RE = /^(?:cancel|stop|abort|never mind)(?:\s+it)?$/i;

const PAUSE_EXPLICIT_RE =
  /(?:暂停|先停)(?:一下|下)?(?:这个|当前|正在运行的)?(?:的)?(?:任务|活儿)|(?:把|将)?(?:这个|当前)?(?:任务|活儿)(?:先)?暂停(?:一下|下)?/;
const PAUSE_CONTEXTUAL_RE = /^(?:先)?暂停(?:一下|下)?(?:吧)?$|^先?停一下(?:吧)?$/;
const PAUSE_EN_EXPLICIT_RE = /^(?:pause|hold)\s+(?:the\s+)?task$/i;
const PAUSE_EN_CONTEXTUAL_RE = /^(?:pause|hold on)(?:\s+it)?$/i;

const RESUME_EXPLICIT_RE =
  /(?:恢复|继续|接着做|继续推进|接着干)(?:一下|下)?(?:这个|当前)?(?:的)?(?:任务|活儿)/;
const RESUME_CONTEXTUAL_RE =
  /^(?:继续推进|继续吧|继续|接着做|接着干|恢复|恢复一下|继续执行)$/;
const RESUME_EN_EXPLICIT_RE = /^(?:resume|continue)\s+(?:the\s+)?task$/i;
const RESUME_EN_CONTEXTUAL_RE = /^(?:resume|continue|carry on)(?:\s+it)?$/i;

const STATUS_EXPLICIT_RE = /(?:任务|活儿)[^。！？\n]{0,8}(?:进度|到哪|怎么样|状态|如何)|任务进度/;
const STATUS_CONTEXTUAL_RE =
  /^(?:现在|目前|当前)?(?:的)?(?:进度|进展)(?:怎么样|如何|呢)?$|^(?:现在|目前|当前)?到哪(?:一步|了|儿)?了?$|^做到哪(?:一步|了|儿)?了?$|^怎么样了$/;
const STATUS_EN_RE = /^(?:what(?:'s| is) the (?:task )?(?:progress|status)\??|(?:task )?(?:progress|status)\??)$/i;

const CONFIRM_RE =
  /^(?:确认终止|确认停止|确认取消|确认|是的?[，,]?\s*确认(?:终止|停止|取消)?|confirm(?:\s+(?:cancel|stop|abort))?)$/i;

/** v7.39：三模式切换/请求接管（窄规则：需显式模式词或明确动词） */
const MODE_SWITCH_ZH_RE = /^(?:请|帮我)?(?:切换?到?|进入|切回|设为|改成)\s*(陪伴|托管|接管)(?:模式)?$/;
const MODE_NAMED_ZH_RE = /^(?:请)?(陪伴|托管|接管)模式$/;
const MODE_SWITCH_EN_RE =
  /^(?:please\s+)?(?:switch\s+to|enter|use|go\s+to)\s+(companion|background|control)(?:\s+mode)?$/i;
const MODE_REQUEST_ZH_RE = /^(?:请)?(?:请求|申请)接管(?:桌面)?$/;
const MODE_REQUEST_EN_RE = /^(?:please\s+)?request\s+(?:desktop\s+)?control$/i;
const MODE_NAME_MAP: Record<string, DesktopMode> = {
  陪伴: 'companion',
  托管: 'background',
  接管: 'control',
  companion: 'companion',
  background: 'background',
  control: 'control',
};

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[。！!？?~～\s]+$/u, '').trim();
}

function clipRequirement(raw: string): string | undefined {
  const clipped = raw.replace(/\s+/g, ' ').trim().replace(/[。！!]+$/u, '').trim();
  if (clipped.length < 2) return undefined;
  return clipped.slice(0, MAX_REQUIREMENT_CHARS);
}

/** 解析任务控制意图；无匹配返回 null（调用方继续正常回合） */
export function parseTaskControlIntent(text: string): ParsedTaskControlIntent | null {
  const raw = text.trim();
  if (!raw) return null;

  const revise = REVISE_RE.exec(raw) ?? REVISE_EN_RE.exec(raw);
  if (revise?.[1]) {
    const requirement = clipRequirement(revise[1]);
    if (requirement) {
      return { action: 'revise', explicitness: 'explicit', requirement, rule: 'revise-explicit' };
    }
  }

  const command = stripTrailingPunctuation(raw);
  if (!command || command.length > MAX_COMMAND_CHARS) return null;
  if (EXCLUDED_COMMAND_RE.test(command) || MULTI_CLAUSE_RE.test(command)) return null;

  if (MODE_REQUEST_ZH_RE.test(command) || MODE_REQUEST_EN_RE.test(command)) {
    return { action: 'mode', mode: 'control', requestOnly: true, explicitness: 'explicit', rule: 'mode-request-control' };
  }
  const modeMatch = MODE_SWITCH_ZH_RE.exec(command) ?? MODE_NAMED_ZH_RE.exec(command) ?? MODE_SWITCH_EN_RE.exec(command);
  if (modeMatch?.[1]) {
    const mode = MODE_NAME_MAP[modeMatch[1].toLowerCase()];
    if (mode) return { action: 'mode', mode, explicitness: 'explicit', rule: 'mode-switch-explicit' };
  }

  if (STATUS_EXPLICIT_RE.test(command) || STATUS_EN_RE.test(command)) {
    return { action: 'status', explicitness: 'explicit', rule: 'status-explicit' };
  }
  if (STATUS_CONTEXTUAL_RE.test(command)) {
    return { action: 'status', explicitness: 'contextual', rule: 'status-question' };
  }
  if (CANCEL_EXPLICIT_RE.test(command) || CANCEL_EN_EXPLICIT_RE.test(command)) {
    return { action: 'cancel', explicitness: 'explicit', rule: 'cancel-explicit' };
  }
  if (CANCEL_CONTEXTUAL_RE.test(command) || CANCEL_EN_CONTEXTUAL_RE.test(command)) {
    return { action: 'cancel', explicitness: 'contextual', rule: 'cancel-short' };
  }
  if (PAUSE_EXPLICIT_RE.test(command) || PAUSE_EN_EXPLICIT_RE.test(command)) {
    return { action: 'pause', explicitness: 'explicit', rule: 'pause-explicit' };
  }
  if (PAUSE_CONTEXTUAL_RE.test(command) || PAUSE_EN_CONTEXTUAL_RE.test(command)) {
    return { action: 'pause', explicitness: 'contextual', rule: 'pause-short' };
  }
  if (RESUME_EXPLICIT_RE.test(command) || RESUME_EN_EXPLICIT_RE.test(command)) {
    return { action: 'resume', explicitness: 'explicit', rule: 'resume-explicit' };
  }
  if (RESUME_CONTEXTUAL_RE.test(command) || RESUME_EN_CONTEXTUAL_RE.test(command)) {
    return { action: 'resume', explicitness: 'contextual', rule: 'resume-short' };
  }
  return null;
}

/** 取消二次确认短语（仅当路由层存在待确认取消时生效） */
export function isCancelConfirm(text: string): boolean {
  return CONFIRM_RE.test(stripTrailingPunctuation(text.trim()));
}

const PROGRESS_QUERY_RE =
  /(?:任务|活儿)[^。！？\n]{0,12}(?:进度|到哪|怎么样|状态|如何)|(?:进度|进展)(?:怎么样|如何|到哪|呢)|到哪一步|做到哪(?:一步|了)?|任务进度/;

/** 是否包含进度问询（混合长消息按需注入只读进度块用） */
export function isProgressQuery(text: string): boolean {
  return PROGRESS_QUERY_RE.test(text.trim());
}
