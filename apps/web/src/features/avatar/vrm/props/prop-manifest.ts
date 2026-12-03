/**
 * 道具 manifest（S2/S4/S5）：运行时只认注册表里的 id，剧本/AI 不能引用未登记资产。
 *
 * v6.10：契约类型在 `prop-spec.ts`、注册数据在 `prop-registry.ts`（控制单文件行数）；
 * 旧导入路径（类型与 `PROPS` / `PROP_IDS` / `PROP_PAIRS`）继续从本文件转发。
 */
export type {
  PropKind,
  PropLicense,
  PropPairSpec,
  PropRegistry,
  PropSpec,
} from './prop-spec';
export { PROPS, PROP_IDS, PROP_PAIRS } from './prop-registry';
