import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { getDataDir } from '@wbfm/config';
import { createCapabilityRepository, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type {
  GuestCard,
  PropPackPayload,
  PropPackProp,
  SceneSetSpec,
} from '@wbfm/shared/schemas';
import {
  readOptionalGuests,
  readOptionalSceneSets,
  readPropAsset,
  readPropPackPayload,
} from '../../../capabilities/effects/prop-pack';
import { readScenePackPayload } from '../../../capabilities/effects/scene-pack';

/** v4.3 M3：聚合已启用的 prop-pack，生成会话级道具快照 */
/** v6.13 M1：同一份快照附带场景组与客串角色卡 */

export interface PropPackSource {
  id: string;
  version: string;
  payload: PropPackPayload;
  sceneSets?: readonly SceneSetSpec[];
  guests?: readonly GuestCard[];
}

export interface PropView extends Omit<PropPackProp, 'file'> {
  /** 资源路由；渲染层直接交给 GLTFLoader */
  url: string;
}

export interface PropContent {
  /** 无包为 'none'；有包为 packs:<sha256(sorted id@version)[:12]> */
  version: string;
  /** v6.14 M1：已启用包来源（按 id 排序，供体检面板展示） */
  packs: { id: string; version: string }[];
  props: PropView[];
  /** v6.13 M1：内容包声明的场景组（已做 schema 校验，跨引用由 web 统一校验器检查） */
  sceneSets: SceneSetSpec[];
  /** v6.13 M1：内容包声明的客串角色卡 */
  guests: GuestCard[];
}

function assetUrl(packId: string, file: string): string {
  const query = new URLSearchParams({ pack: packId, file }).toString();
  return `/api/prop-assets?${query}`;
}

/** 已启用包按能力行顺序聚合；跨包重复 id fail-closed */
export function mergePropContent(sources: readonly PropPackSource[]): PropContent {
  if (sources.length === 0) return { version: 'none', packs: [], props: [], sceneSets: [], guests: [] };
  const props: PropView[] = [];
  const sceneSets: SceneSetSpec[] = [];
  const guests: GuestCard[] = [];
  const seenProps = new Set<string>();
  const seenScenes = new Set<string>();
  const seenGuests = new Set<string>();
  for (const source of sources) {
    for (const prop of source.payload.props) {
      if (seenProps.has(prop.id)) throw ApiError.validation(`道具 id 冲突：${prop.id}`);
      seenProps.add(prop.id);
      const { file, ...rest } = prop;
      props.push({ ...rest, url: assetUrl(source.id, file) });
    }
    for (const spec of source.sceneSets ?? []) {
      if (seenScenes.has(spec.id)) throw ApiError.validation(`场景组 id 冲突：${spec.id}`);
      seenScenes.add(spec.id);
      sceneSets.push(spec);
    }
    for (const card of source.guests ?? []) {
      if (seenGuests.has(card.id)) throw ApiError.validation(`客串 id 冲突：${card.id}`);
      seenGuests.add(card.id);
      guests.push(card);
    }
  }
  const signature = sources
    .map((source) => `${source.id}@${source.version}`)
    .sort()
    .join(',');
  const version = `packs:${createHash('sha256').update(signature).digest('hex').slice(0, 12)}`;
  const packs = sources
    .map(({ id, version: packVersion }) => ({ id, version: packVersion }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { version, packs, props, sceneSets, guests };
}

export interface PropContentServiceDeps {
  db: DatabaseInstance;
  /** 测试注入：能力包根目录（默认 <dataDir>/capabilities） */
  rootDir?: string;
}

export type ContentPackKind = 'prop-pack' | 'scene-pack';

/** v6.15 M1：内容包管理行（含停用包；来源目录用相对路径，不暴露绝对路径） */
export interface ContentPackRow {
  id: string;
  name: string;
  version: string;
  kind: ContentPackKind;
  status: 'enabled' | 'disabled';
  sourceDir: string;
  /** 清单声明的校验和条目数 */
  checksums: number;
  /** 包内声明的资源许可（道具包按 license 去重；场景包无许可字段） */
  licenses: string[];
  counts: { props: number; scenes: number; sceneSets: number; guests: number };
  /** 读取/解析问题；非法包不静默跳过 */
  problems: string[];
  lastError: string | null;
}

export function createPropContentService(deps: PropContentServiceDeps) {
  const repo = createCapabilityRepository(deps.db);
  const rootDir = deps.rootDir ?? getDataDir('capabilities');

  return {
    /** 每次读取磁盘上的已启用包；安装/停用后下一次请求自然生效 */
    get(): PropContent {
      const sources = repo
        .listEnabled()
        .filter((view) => view.manifest?.kind === 'prop-pack')
        .map((view) => {
          const packDir = join(rootDir, view.id);
          return {
            id: view.id,
            version: view.version,
            payload: readPropPackPayload(packDir),
            sceneSets: readOptionalSceneSets(packDir)?.sceneSets ?? [],
            guests: readOptionalGuests(packDir)?.guests ?? [],
          };
        });
      return mergePropContent(sources);
    },

    /** v6.15 M1：内容包管理列表（prop-pack / scene-pack，含停用包与问题） */
    listPacks(): ContentPackRow[] {
      const rows: ContentPackRow[] = [];
      for (const view of repo.list()) {
        if (view.kind !== 'prop-pack' && view.kind !== 'scene-pack') continue;
        const manifest = repo.getManifest(view.id);
        const packDir = join(rootDir, view.id);
        const row: ContentPackRow = {
          id: view.id,
          name: view.name,
          version: view.version,
          kind: view.kind,
          status: view.status,
          sourceDir: `capabilities/${view.id}`,
          checksums: manifest ? Object.keys(manifest.checksums).length : 0,
          licenses: [],
          counts: { props: 0, scenes: 0, sceneSets: 0, guests: 0 },
          problems: [],
          lastError: view.lastError,
        };
        try {
          if (view.kind === 'prop-pack') {
            const payload = readPropPackPayload(packDir);
            row.counts.props = payload.props.length;
            row.licenses = [...new Set(payload.props.map((prop) => prop.license))].sort();
            row.counts.sceneSets = readOptionalSceneSets(packDir)?.sceneSets.length ?? 0;
            row.counts.guests = readOptionalGuests(packDir)?.guests.length ?? 0;
          } else {
            row.counts.scenes = readScenePackPayload(packDir).scenes.length;
          }
        } catch (error) {
          // 包文件缺失/损坏属于可预期状态：记录原因，管理面板拒绝启用
          row.problems.push(error instanceof Error ? error.message : 'content:invalid');
        }
        rows.push(row);
      }
      return rows;
    },

    /** 仅服务已启用包且被 payload 声明的资源，防止任意文件读取 */
    readAsset(packId: string, file: string): { buffer: Buffer; contentType: string } {
      const view = repo.get(packId);
      if (!view || view.status !== 'enabled' || view.kind !== 'prop-pack') {
        throw ApiError.notFound('道具包', packId);
      }
      const payload = readPropPackPayload(join(rootDir, packId));
      if (!payload.props.some((prop) => prop.file === file)) {
        throw ApiError.notFound('道具资源', file);
      }
      return {
        buffer: readPropAsset(join(rootDir, packId), file),
        contentType: 'model/gltf-binary',
      };
    },
  };
}
