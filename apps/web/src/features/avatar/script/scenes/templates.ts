/**
 * v6.0 M4：演出类型模板样例场景。
 *
 * 四个样例只用于 dev 真机播放（无触发键、不参与自动轮换）：
 * `__petDebug.playScene('show.dialogue.sample')` 等。
 * 三席同台合成、BGM 实际发声与镜头/灯光渲染随 M5 舞台接入。
 */

import { renderShowTemplate, type Scene } from '@wbfm/shared/schemas';

export const SHOW_TEMPLATE_SAMPLES: readonly Scene[] = [
  renderShowTemplate('dialogue', {
    id: 'show.dialogue.sample',
    theme: '雨后的便利店',
    cast: ['xuetuan', 'rankaluli'],
    durationMs: 90_000,
  }).scene,
  renderShowTemplate('song', {
    id: 'show.song.sample',
    theme: '夏夜的电台',
    cast: ['xuetuan'],
    durationMs: 72_000,
    bpm: 96,
  }).scene,
  renderShowTemplate('dance', {
    id: 'show.dance.sample',
    theme: '月光练习曲',
    cast: ['feibi'],
    durationMs: 96_000,
  }).scene,
  renderShowTemplate('skit', {
    id: 'show.skit.sample',
    theme: '打烊前的最后一杯茶',
    cast: ['xuetuan', 'rankaluli', 'feibi'],
    durationMs: 90_000,
    props: ['table', 'teacup'],
  }).scene,
];
