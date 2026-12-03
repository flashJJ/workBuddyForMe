'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { usePropContent, useSceneContent } from '@/features/avatar';

/**
 * v6.14 M1：内容与注册表只读体检。
 *
 * 回答「装了什么内容、版本是什么、登记了多少、许可是什么、哪里加载失败」；
 * 不做安装/启停（留给 v6.15 内容管理）。
 */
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

/** 数据容器：从运行时注册表读取；渲染与测试只看 ContentPacksView */
export function ContentPacksPanel() {
  const propContent = usePropContent();
  const sceneContent = useSceneContent(true);
  const propSpecs = Object.values(propContent.props);
  const licenses = [...new Set(propSpecs.map((spec) => spec.license))].sort();
  const problems = [...new Set([...propContent.problems, ...sceneContent.problems])];

  return (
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
  );
}
