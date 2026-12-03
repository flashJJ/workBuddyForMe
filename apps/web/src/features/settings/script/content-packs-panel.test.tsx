// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ContentPacksView, type ContentPacksViewProps } from './content-packs-panel';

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
