// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import type { ContentPackRow } from '@wbfm/core/services';
import {
  ContentPacksView,
  PACK_MANAGER_QUERY_KEY,
  type ContentPacksViewProps,
} from './content-packs-panel';
import { ContentPackManager } from './content-pack-manager';
import { API } from '@/lib/api/endpoints';

const BASE: ContentPacksViewProps = {
  ready: true,
  propVersion: 'packs:abc123',
  sceneVersion: 'none',
  packs: [{ id: 'com.test.pack', version: '1.2.0' }],
  counts: { props: 29, scenes: 0, guests: 1, scripts: 0 },
  licenses: ['CC0-1.0'],
  problems: ['scene.picnic: prop:unknown:missing-prop'],
};

describe('v6.14 M1：内容与注册表体检面板', () => {
  it('展示版本、启用包、登记数量、许可与问题', () => {
    renderWithProviders(<ContentPacksView {...BASE} />);

    expect(screen.getByTestId('content-packs-version').textContent).toContain('packs:abc123');
    expect(screen.getByTestId('content-packs-packs').textContent).toContain(
      'com.test.pack@1.2.0',
    );
    expect(screen.getByTestId('content-packs-summary').textContent).toContain('客串 1');
    expect(screen.getByTestId('content-packs-licenses').textContent).toContain('CC0-1.0');
    expect(screen.getByTestId('content-packs-problems').textContent).toContain(
      'prop:unknown:missing-prop',
    );
    expect(screen.queryByTestId('content-packs-ok')).toBeNull();
  });

  it('没有内容包且无问题时提示只用内置内容', () => {
    renderWithProviders(
      <ContentPacksView
        {...BASE}
        propVersion="none"
        packs={[]}
        counts={{ props: 28, scenes: 0, guests: 0, scripts: 0 }}
        problems={[]}
      />,
    );

    expect(screen.getByTestId('content-packs-empty')).toBeTruthy();
  });

  it('加载中只显示占位；失败原因进入问题列表', () => {
    const { unmount } = renderWithProviders(<ContentPacksView {...BASE} ready={false} />);
    expect(screen.getByTestId('content-packs-loading')).toBeTruthy();
    unmount();

    renderWithProviders(
      <ContentPacksView
        {...BASE}
        packs={[]}
        counts={{ props: 28, scenes: 0, guests: 0, scripts: 0 }}
        problems={['content:unavailable']}
      />,
    );
    expect(screen.getByTestId('content-packs-problems').textContent).toContain(
      'content:unavailable',
    );
    expect(screen.getByTestId('content-packs-panel')).toBeTruthy();
  });
});

const PACK_ROW: ContentPackRow = {
  id: 'com.test.pack',
  name: '测试包',
  version: '1.2.0',
  kind: 'prop-pack',
  status: 'enabled',
  sourceDir: 'capabilities/com.test.pack',
  checksums: 3,
  licenses: ['CC0-1.0'],
  counts: { props: 2, scenes: 0, sceneSets: 1, guests: 1 },
  problems: [],
  lastError: null,
};

describe('v6.15 M1：内容包管理', () => {
  it('B-106：舞台内容包使用独立查询键，不与知识库内容包共用缓存', () => {
    expect(PACK_MANAGER_QUERY_KEY).not.toEqual(API.contentPacks);
  });

  it('展示来源、版本、许可、校验和与登记数量，可发起停用', () => {
    const onToggle = vi.fn();
    renderWithProviders(
      <ContentPackManager
        ready
        rows={[PACK_ROW]}
        busyId={null}
        error={null}
        onToggle={onToggle}
        onRefresh={() => {}}
      />,
    );

    const row = screen.getByTestId('content-pack-row-com.test.pack');
    expect(row.textContent).toContain('com.test.pack@1.2.0');
    expect(row.textContent).toContain('prop-pack');
    expect(row.textContent).toContain('capabilities/com.test.pack');
    expect(row.textContent).toContain('校验和 3 项');
    expect(row.textContent).toContain('CC0-1.0');
    expect(row.textContent).toContain('道具 2 · 场景 0 · 场景组 1 · 客串 1');
    expect(screen.getByTestId('content-pack-status-com.test.pack').textContent).toContain('已启用');

    const toggle = screen.getByTestId('content-pack-toggle-com.test.pack');
    expect(toggle.textContent).toContain('停用');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith(PACK_ROW);
  });

  it('有问题的停用包拒绝启用并逐条展示原因', () => {
    const onToggle = vi.fn();
    renderWithProviders(
      <ContentPackManager
        ready
        rows={[
          {
            ...PACK_ROW,
            id: 'com.test.broken',
            name: '坏包',
            status: 'disabled',
            problems: ['道具包 payload 不是合法 JSON'],
          },
        ]}
        busyId={null}
        error={null}
        onToggle={onToggle}
        onRefresh={() => {}}
      />,
    );

    expect(screen.getByTestId('content-pack-problems-com.test.broken').textContent).toContain(
      '不是合法 JSON',
    );
    const toggle = screen.getByTestId('content-pack-toggle-com.test.broken') as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.textContent).toContain('启用');
    fireEvent.click(toggle);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('空列表与加载失败都有明确提示', () => {
    const { unmount } = renderWithProviders(
      <ContentPackManager
        ready
        rows={[]}
        busyId={null}
        error={null}
        onToggle={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByTestId('content-pack-empty')).toBeTruthy();
    unmount();

    renderWithProviders(
      <ContentPackManager
        ready
        rows={[]}
        busyId={null}
        error="内容包列表加载失败"
        onToggle={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(screen.getByTestId('content-pack-error').textContent).toContain('加载失败');
  });
});
