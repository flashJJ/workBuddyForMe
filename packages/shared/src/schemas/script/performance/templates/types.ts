/**
 * v6.0 M4：演出类型模板参数与结果契约。
 *
 * 模板是纯函数：参数 → Scene v2；不依赖渲染、i18n 文案与 web 端注册表。
 * 台词默认走 `line` 池；调用方传 `lines` 时改走 `speak`。
 */

import type { PetLinePoolId } from '../../../interaction/pet-lines';
import type { Scene } from '../../scene';
import type { ShowType } from '../../show';

export const SHOW_TEMPLATE_MIN_MS = 30_000;
export const SHOW_TEMPLATE_MAX_MS = 180_000;
export const SHOW_TEMPLATE_MAX_CAST = 3;
export const SHOW_TEMPLATE_MAX_PROPS = 4;
export const SHOW_TEMPLATE_MAX_LINES = 20;
export const SHOW_TEMPLATE_MAX_LINE_LENGTH = 200;
export const SHOW_TEMPLATE_DEFAULT_BPM = 96;

export interface ShowTemplateParams {
  /** 场景 id；建议 `show.<type>.<slug>` */
  id: string;
  /** 主题：参与确定性动作/表情变体，并写入结果元数据 */
  theme: string;
  /** 参演角色（裸 id 自动补 `actor:`），1–3 人，首个为主角 */
  cast: readonly string[];
  /** 目标时长（毫秒），30–180 秒 */
  durationMs: number;
  /** 可选道具；按模板语义消费，最多 4 件 */
  props?: readonly string[];
  /** 台词池；缺省按演出类型选择 */
  linePool?: PetLinePoolId;
  /** 外部台词；提供时改用 speak cue（≤20 条，每条 ≤200 字） */
  lines?: readonly string[];
  /** song 专用 BPM，40–200，缺省 96 */
  bpm?: number;
  /** 确定性变体种子，缺省 1 */
  seed?: number;
}

export interface ShowTemplateResult {
  scene: Scene;
  showType: ShowType;
  title: string;
  theme: string;
  cast: string[];
}

export class ShowTemplateParamError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`演出模板参数非法：${issues.join('；')}`);
    this.name = 'ShowTemplateParamError';
    this.issues = issues;
  }
}
