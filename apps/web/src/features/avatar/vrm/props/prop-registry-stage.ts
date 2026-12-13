/**
 * v6.10：场景道具注册数据（与手持道具分开，控制单文件行数）。
 *
 * 新增场景道具：先在这里登记，再补 `scripts/avatar/generate-props.mjs` 工厂与 GLB。
 */
import type { PropRegistry, PropSpec } from './prop-spec';

const CC0 = 'CC0-1.0' as const;

export const STAGE_PROPS: PropRegistry = {
  table: {
    id: 'table',
    url: '/props/table.glb',
    kind: 'stage',
    license: CC0,
    position: [0.34, 0, 0.18],
    rotationY: -0.35,
    scale: 0.75,
    topY: 0.26,
  },
  cushion: {
    id: 'cushion',
    url: '/props/cushion.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.3, 0, -0.12],
    rotationY: 0.25,
  },
  lamp: {
    id: 'lamp',
    url: '/props/lamp.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.42, 0, -0.2],
    rotationY: 0.4,
  },
  stool: {
    id: 'stool',
    url: '/props/stool.glb',
    kind: 'stage',
    license: CC0,
    position: [0.3, 0, 0.08],
    rotationY: 0.2,
    scale: 0.9,
    seat: { height: 0.3975, back: false },
  },
  // v6.8：站立伏案场景组（桌面高度与 pose.desk-* 的手落点对齐）
  desk: {
    id: 'desk',
    url: '/props/desk.glb',
    kind: 'stage',
    license: CC0,
    position: [0, 0, 0.3],
    rotationY: 0,
    topY: 0.955,
  },
  laptop: {
    id: 'laptop',
    url: '/props/laptop.glb',
    kind: 'stage',
    license: CC0,
    // 放在桌面上，屏幕朝角色（GLB 屏幕朝 -Z）
    position: [0, 0.955, 0.34],
    rotationY: 0,
    scale: 0.72,
  },
  papers: {
    id: 'papers',
    url: '/props/papers.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.2, 0.955, 0.27],
    rotationY: 0.18,
    scale: 0.9,
  },
  // v6.10：家具（椅子 / 沙发 / 书架 / 白板 / 绿植 / 地毯 / 投影幕）
  chair: {
    id: 'chair',
    url: '/props/chair.glb',
    kind: 'stage',
    license: CC0,
    position: [0.2, 0, 0.15],
    rotationY: -0.4,
    topY: 0.45,
    seat: { height: 0.465, z: 0, back: true },
  },
  sofa: {
    id: 'sofa',
    url: '/props/sofa.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.15, 0, 0.1],
    rotationY: 0.15,
    scale: 0.9,
    topY: 0.42,
  },
  bookshelf: {
    id: 'bookshelf',
    url: '/props/bookshelf.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.4, 0, 0.05],
    rotationY: 0.35,
    scale: 0.8,
  },
  whiteboard: {
    id: 'whiteboard',
    url: '/props/whiteboard.glb',
    kind: 'stage',
    license: CC0,
    position: [-0.25, 0, 0.1],
    rotationY: 0.4,
    scale: 0.8,
  },
  plant: {
    id: 'plant',
    url: '/props/plant.glb',
    kind: 'stage',
    license: CC0,
    position: [0.38, 0, 0.1],
    rotationY: 0,
  },
  rug: {
    id: 'rug',
    url: '/props/rug.glb',
    kind: 'stage',
    license: CC0,
    position: [0, 0, 0.25],
    rotationY: 0,
  },
  'projector-screen': {
    id: 'projector-screen',
    url: '/props/projector-screen.glb',
    kind: 'stage',
    license: CC0,
    position: [0, 0, 0.45],
    rotationY: Math.PI,
    scale: 0.8,
  },
};

export type { PropSpec };
