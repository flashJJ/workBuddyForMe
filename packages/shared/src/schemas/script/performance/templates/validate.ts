/**
 * v6.0 M4：模板参数校验（纯函数）。
 *
 * 返回问题列表而不是直接抛错，便于 M5 回退链记录原因；
 * 模板构建函数统一调用 `assertShowTemplateParams`，非法参数不产出半成品 Scene。
 */

import { SHOW_TYPES, type ShowType } from '../../show';
import { normalizeCast } from './common';
import {
  SHOW_TEMPLATE_MAX_CAST,
  SHOW_TEMPLATE_MAX_LINES,
  SHOW_TEMPLATE_MAX_LINE_LENGTH,
  SHOW_TEMPLATE_MAX_MS,
  SHOW_TEMPLATE_MAX_PROPS,
  SHOW_TEMPLATE_MIN_MS,
  ShowTemplateParamError,
  type ShowTemplateParams,
} from './types';

const MAX_ID_LENGTH = 80;
const MAX_THEME_LENGTH = 40;
const MAX_CAST_ID_LENGTH = 60;
const MAX_PROP_ID_LENGTH = 60;

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/** 参数问题列表；空数组表示合法 */
export function validateShowTemplateParams(
  showType: ShowType,
  params: ShowTemplateParams,
): string[] {
  const issues: string[] = [];
  if (!(SHOW_TYPES as readonly string[]).includes(showType)) {
    issues.push(`未知演出类型 ${String(showType)}`);
    return issues;
  }

  const id = typeof params.id === 'string' ? params.id.trim() : '';
  if (!id) issues.push('id 不能为空');
  else if (id.length > MAX_ID_LENGTH) issues.push(`id 超过 ${MAX_ID_LENGTH} 字`);

  const theme = typeof params.theme === 'string' ? params.theme.trim() : '';
  if (!theme) issues.push('theme 不能为空');
  else if (theme.length > MAX_THEME_LENGTH) issues.push(`theme 超过 ${MAX_THEME_LENGTH} 字`);

  if (!isStringArray(params.cast)) {
    issues.push('cast 必须是字符串数组');
  } else {
    const raw = params.cast.map((item) => item.trim()).filter(Boolean);
    const actors = normalizeCast(params.cast);
    const min = showType === 'skit' ? 2 : 1;
    if (actors.length < min) issues.push(`${showType} 至少需要 ${min} 名角色`);
    if (actors.length > SHOW_TEMPLATE_MAX_CAST) {
      issues.push(`cast 最多 ${SHOW_TEMPLATE_MAX_CAST} 人`);
    }
    if (actors.length !== raw.length) issues.push('cast 不能重复');
    if (raw.some((item) => item.replace('actor:', '').length > MAX_CAST_ID_LENGTH)) {
      issues.push(`cast id 超过 ${MAX_CAST_ID_LENGTH} 字`);
    }
  }

  if (!Number.isInteger(params.durationMs)) {
    issues.push('durationMs 必须是整数');
  } else if (params.durationMs < SHOW_TEMPLATE_MIN_MS || params.durationMs > SHOW_TEMPLATE_MAX_MS) {
    issues.push(`durationMs 需在 ${SHOW_TEMPLATE_MIN_MS}..${SHOW_TEMPLATE_MAX_MS} 之间`);
  }

  if (params.props !== undefined) {
    if (!isStringArray(params.props)) {
      issues.push('props 必须是字符串数组');
    } else {
      const props = params.props.map((item) => item.trim()).filter(Boolean);
      if (props.length > SHOW_TEMPLATE_MAX_PROPS) {
        issues.push(`props 最多 ${SHOW_TEMPLATE_MAX_PROPS} 件`);
      }
      if (new Set(props).size !== props.length) issues.push('props 不能重复');
      if (props.some((item) => item.length > MAX_PROP_ID_LENGTH)) {
        issues.push(`props id 超过 ${MAX_PROP_ID_LENGTH} 字`);
      }
    }
  }

  if (params.lines !== undefined) {
    if (!isStringArray(params.lines)) {
      issues.push('lines 必须是字符串数组');
    } else {
      if (params.lines.length > SHOW_TEMPLATE_MAX_LINES) {
        issues.push(`lines 最多 ${SHOW_TEMPLATE_MAX_LINES} 条`);
      }
      if (params.lines.some((line) => !line.trim() || line.trim().length > SHOW_TEMPLATE_MAX_LINE_LENGTH)) {
        issues.push(`每条台词需在 1..${SHOW_TEMPLATE_MAX_LINE_LENGTH} 字`);
      }
    }
  }

  if (params.bpm !== undefined) {
    if (!Number.isFinite(params.bpm) || params.bpm < 40 || params.bpm > 200) {
      issues.push('bpm 需在 40..200 之间');
    }
  }

  if (params.seed !== undefined && !Number.isFinite(params.seed)) {
    issues.push('seed 必须是有限数');
  }

  return issues;
}

/** 模板构建前置断言；非法参数直接抛出，避免产出半成品 */
export function assertShowTemplateParams(
  showType: ShowType,
  params: ShowTemplateParams,
): void {
  const issues = validateShowTemplateParams(showType, params);
  if (issues.length > 0) throw new ShowTemplateParamError(issues);
}
