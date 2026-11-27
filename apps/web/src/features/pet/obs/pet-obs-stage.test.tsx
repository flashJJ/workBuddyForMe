// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/features/avatar', () => ({
  AvatarCanvasRouter: () => <div data-testid="obs-avatar" />,
}));

import { PetObsStage } from './pet-obs-stage';

describe('PetObsStage（v5.7 只读）', () => {
  it('只渲染角色，不挂命中盒/气泡/字幕/菜单', () => {
    render(<PetObsStage modelId="haru" />);
    expect(screen.getByTestId('pet-obs-stage')).toBeInTheDocument();
    expect(screen.getByTestId('obs-avatar')).toBeInTheDocument();
    expect(screen.queryByTestId('pet-hit-body')).toBeNull();
    expect(screen.queryByTestId('pet-hit-head')).toBeNull();
    expect(screen.queryByTestId('pet-subtitle-bubble')).toBeNull();
    expect(screen.queryByTestId('pet-motion-menu')).toBeNull();
  });
});
