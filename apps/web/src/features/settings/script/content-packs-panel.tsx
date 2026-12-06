'use client';

import * as React from 'react';
import type { ContentPackRow } from '@wbfm/core/services';
import { apiGet, apiPost } from '@/lib/api/client';
import { API } from '@/lib/api/endpoints';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useVisibleQuery } from '@/lib/ui/panel-visibility';
import { GUEST_MODELS, usePropContent, useSceneContent } from '@/features/avatar';
import { ContentPackManager } from './content-pack-manager';
import { GuestCardEditor } from './guests/guest-card-editor';

/**
 * v6.14 M1：内容与注册表只读体检。
 * v6.15 M1：升级为可管理列表（来源/版本/许可/校验和/启停），体检摘要保留。
 */
/** 与知识库内容包（['content-packs']）区分，避免两种包结构共用缓存导致设置页崩溃 */
export const PACK_MANAGER_QUERY_KEY = ['prop-content-packs'] as const;
export interface ContentPacksViewProps {
  ready: boolean;
  propVersion: string;
  sceneVersion: string;
  packs: readonly { id: string; version: string }[];
  counts: { props: number; scenes: number; guests: number; scripts: number };
  licenses: readonly string[];
  problems: readonly string[];
}

export function ContentPacksView(props: ContentPacksViewProps) {
  const { t } = useI18n();
  const packLabel = props.packs.length
    ? props.packs.map((pack) => `${pack.id}@${pack.version}`).join(', ')
    : t('settings.script.content.none');
  const noPacks = props.packs.length === 0 && props.sceneVersion === 'none';

  return (
    <section className="space-y-2 border-t pt-3" data-testid="content-packs-panel">
      <div>
        <p className="text-sm font-medium">{t('settings.script.content.title')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('settings.script.content.hint')}</p>
      </div>
      {!props.ready ? (
        <p className="text-xs text-muted-foreground" data-testid="content-packs-loading">
          {t('settings.script.content.loading')}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-md border bg-ui-row px-2.5 py-2">
              <dt className="text-muted-foreground">{t('settings.script.content.version')}</dt>
              <dd className="mt-0.5 font-medium" data-testid="content-packs-version">
                {props.propVersion} · {props.sceneVersion}
              </dd>
            </div>
            <div className="rounded-md border bg-ui-row px-2.5 py-2">
              <dt className="text-muted-foreground">{t('settings.script.content.packs')}</dt>
              <dd className="mt-0.5 font-medium" data-testid="content-packs-packs">
                {packLabel}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground" data-testid="content-packs-summary">
            {t('settings.script.content.summary', props.counts)}
          </p>
          <p className="text-xs text-muted-foreground" data-testid="content-packs-licenses">
            {t('settings.script.content.licenses')}:{' '}
            {props.licenses.length > 0
              ? props.licenses.join(', ')
              : t('settings.script.content.none')}
          </p>
          {props.problems.length > 0 ? (
            <div>
              <p className="text-xs font-medium text-destructive">
                {t('settings.script.content.problems')}
              </p>
              <ul
                className="mt-0.5 space-y-0.5 text-[11px] text-destructive"
                data-testid="content-packs-problems"
              >
                {props.problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </div>
          ) : noPacks ? (
            <p className="text-xs text-muted-foreground" data-testid="content-packs-empty">
              {t('settings.script.content.empty')}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid="content-packs-ok">
              {t('settings.script.content.ok')}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t('settings.script.content.licenseHint')}
          </p>
        </>
      )}
    </section>
  );
}

/** 数据容器：注册表体检 + 内容包管理（启停走能力包接口，列表即时刷新） */
export function ContentPacksPanel() {
  const { t } = useI18n();
  const propContent = usePropContent();
  const sceneContent = useSceneContent(true);
  const packsQuery = useVisibleQuery({
    queryKey: PACK_MANAGER_QUERY_KEY,
    queryFn: () => apiGet<ContentPackRow[]>('/api/prop-content/packs'),
    staleTime: 30_000,
  });
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [toggleFailed, setToggleFailed] = React.useState(false);

  const propSpecs = Object.values(propContent.props);
  const licenses = [...new Set(propSpecs.map((spec) => spec.license))].sort();
  const problems = [...new Set([...propContent.problems, ...sceneContent.problems])];

  const toggle = async (row: ContentPackRow) => {
    if (busyId) return;
    setBusyId(row.id);
    setToggleFailed(false);
    try {
      await apiPost(
        row.status === 'enabled' ? API.capabilityDisable(row.id) : API.capabilityEnable(row.id),
        {},
      );
      await packsQuery.refetch();
    } catch {
      // 启停失败只影响本次操作：保留列表与状态，提示后可直接重试
      setToggleFailed(true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <ContentPacksView
        ready={propContent.ready && sceneContent.ready}
        propVersion={propContent.version}
        sceneVersion={sceneContent.version}
        packs={propContent.packs}
        counts={{
          props: propSpecs.length,
          scenes: propContent.sceneSets.length,
          guests: propContent.guests.length,
          scripts: sceneContent.scenes.length,
        }}
        licenses={licenses}
        problems={problems}
      />
      <ContentPackManager
        ready={!packsQuery.isPending}
        rows={packsQuery.data ?? []}
        busyId={busyId}
        error={
          packsQuery.isError
            ? t('settings.script.content.managerError')
            : toggleFailed
              ? t('settings.script.content.toggleFailed')
              : null
        }
        onToggle={(row) => void toggle(row)}
        onRefresh={() => void packsQuery.refetch()}
      />
      <GuestCardEditor
        modelOptions={GUEST_MODELS}
        existingIds={propContent.guests.map((card) => card.id)}
      />
    </>
  );
}
