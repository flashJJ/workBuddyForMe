// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { RelationshipAvatarsList } from './relationship-avatars-list';

const { state } = vi.hoisted(() => ({
  state: {
    currentSelfKey: 'vrm:builtin:xuetuan',
    avatars: [] as unknown[],
  },
}));

vi.mock('@/lib/hooks/assistant', () => ({
  useSelfRelationshipAvatars: () => ({
    data: { currentSelfKey: state.currentSelfKey, avatars: state.avatars },
  }),
}));

describe('v5.16 各形象关系概览', () => {
  beforeEach(() => {
    state.currentSelfKey = 'vrm:builtin:xuetuan';
    state.avatars = [];
  });

  it('当前形象高亮，名称优先用户命名，未知形象回落 selfKey', () => {
    state.avatars = [
      {
        selfKey: 'vrm:builtin:xuetuan',
        current: true,
        level: 3,
        highestLevelEver: 3,
        intimacy: 80,
        trust: 70,
        milestones: 2,
        updatedAt: '2026-11-29T08:00:00.000Z',
        userAvatarName: '雪团',
      },
      {
        selfKey: 'vrm:builtin:feibi',
        current: false,
        level: 1,
        highestLevelEver: 2,
        intimacy: 20,
        trust: 15,
        milestones: 0,
        updatedAt: null,
        userAvatarName: null,
      },
      {
        selfKey: 'custom:unknown',
        current: false,
        level: 0,
        highestLevelEver: 0,
        intimacy: 0,
        trust: 0,
        milestones: 1,
        updatedAt: null,
        userAvatarName: null,
      },
    ];

    renderWithProviders(<RelationshipAvatarsList />);

    expect(screen.getByText('各形象的关系')).toBeInTheDocument();
    const current = screen.getByTestId('relationship-avatar-current');
    expect(current).toHaveTextContent('雪团');
    expect(current).toHaveTextContent('当前');
    expect(current).toHaveTextContent('2 个里程碑');
    expect(screen.getByTestId('relationship-avatar-vrm:builtin:feibi')).toHaveTextContent(
      '兔耳娘-菲比',
    );
    expect(screen.getByTestId('relationship-avatar-custom:unknown')).toHaveTextContent(
      'custom:unknown',
    );
    expect(screen.getByTestId('relationship-avatar-custom:unknown')).toHaveTextContent(
      '1 个里程碑',
    );
  });

  it('没有形象数据时不渲染', () => {
    const { container } = renderWithProviders(<RelationshipAvatarsList />);
    expect(container.querySelector('[data-testid="relationship-avatars"]')).toBeNull();
  });
});
