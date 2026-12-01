/**
 * v6.3：只读注册表入口（桌宠能力清单用）。
 *
 * 只 re-export 纯数据，不拉起 VRM/React 渲染层，
 * 服务端与构建期脚本可以安全导入。
 */
export { BUILT_IN_SCENES } from '../script/scenes';
export { PROPS } from '../vrm/props/prop-manifest';
export type { PropRegistry, PropSpec } from '../vrm/props/prop-manifest';
