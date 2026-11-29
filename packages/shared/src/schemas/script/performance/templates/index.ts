/**
 * v6.0 M4：演出类型模板 barrel。
 *
 * 四种类型共用同一参数契约；`renderShowTemplate` 负责分发并补齐
 * M5 剧场日记需要的标题/主题/参演元数据。
 */

import type { Scene } from '../../scene';
import type { ShowType } from '../../show';
import { buildDialogueTemplate } from './dialogue';
import { buildDanceTemplate } from './dance';
import { buildSkitTemplate } from './skit';
import { buildSongTemplate } from './song';
import { assertShowTemplateParams } from './validate';
import type { ShowTemplateParams, ShowTemplateResult } from './types';

export * from './types';
export * from './validate';
export * from './song-plan';
export * from './dialogue';
export * from './song';
export * from './dance';
export * from './skit';

const BUILDERS: Readonly<Record<ShowType, (params: ShowTemplateParams) => Scene>> = {
  dialogue: buildDialogueTemplate,
  song: buildSongTemplate,
  dance: buildDanceTemplate,
  skit: buildSkitTemplate,
};

const TITLES: Readonly<Record<ShowType, string>> = {
  dialogue: '对话剧',
  song: '唱歌',
  dance: '舞蹈',
  skit: '小品',
};

/** 按演出类型渲染场景；非法参数抛 ShowTemplateParamError */
export function renderShowTemplate(
  showType: ShowType,
  params: ShowTemplateParams,
): ShowTemplateResult {
  assertShowTemplateParams(showType, params);
  const scene = BUILDERS[showType](params);
  const theme = params.theme.trim();
  return {
    scene,
    showType,
    theme,
    title: `${TITLES[showType]}《${theme}》`,
    cast: [...(scene.cast ?? [])],
  };
}
