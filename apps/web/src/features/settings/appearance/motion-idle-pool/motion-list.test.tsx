// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { MotionAsset, PetPerformanceReceipt } from '@wbfm/shared/schemas';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import { projectUnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import { renderWithProviders } from '@/test/render';
import { MotionList } from '../motion-list';

const apiGet = vi.fn();
const apiPut = vi.fn();
const apiDelete = vi.fn();
const apiPatch = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiPut: (...args: unknown[]) => apiPut(...args),
  apiDelete: (...args: unknown[]) => apiDelete(...args),
  apiPatch: (...args: unknown[]) => apiPatch(...args),
}));
vi.mock('@/lib/i18n/use-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

function motion(id: string, name: string, performance: Record<string, unknown>): MotionAsset {
  return {
    id, name, fileRef: `${id}.vrma`, canonicalId: `vrma:${id}`, byteLength: 2048,
    segment: 'single', mood: 'normal', createdAt: '2026-01-01T00:00:00.000Z',
    performance,
  };
}

const idleMotion = motion('idle-1', '待机 A', {
  sourceKind: 'vrma', usage: 'idle', distribution: 'user-import',
  reviewStatus: 'approved', access: ['preview', 'story', 'idlePool'], loopQuality: 'seamless',
  rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
  license: { id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
});
const gestureMotion = {
  ...motion('gest-1', '招手 B', {
    sourceKind: 'vrma', usage: 'gesture', distribution: 'user-import',
    reviewStatus: 'dynamic-passed', access: ['preview', 'story'], loopQuality: 'not-applicable',
    rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
    license: { id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
  }),
  canonicalId: 'vrma:gest-canonical',
};

function catalogFor(rig: 'vrm0' | 'vrm1') {
  return projectUnifiedMotionCatalog({ motions: [], motionAssets: [idleMotion, gestureMotion], rig });
}

function mockApi() {
  apiGet.mockImplementation(async (path: string) => {
    if (path === '/api/motions') return { motions: [idleMotion, gestureMotion], selectedId: null };
    if (path === '/api/voice/settings') {
      return { motionRotationEnabled: true, motionRotationSeconds: 12 };
    }
    if (path.includes('/api/motions/catalog') && path.includes('rig=vrm0')) {
      return { catalog: catalogFor('vrm0') };
    }
    if (path.includes('/api/motions/catalog') && path.includes('rig=vrm1')) {
      return { catalog: catalogFor('vrm1') };
    }
    throw new Error(`unexpected GET ${path}`);
  });
}

function installPetBridge(overrides: Partial<WbfmPetBridge> = {}) {
  const pet = {
    isOpen: vi.fn(async () => true),
    perform: vi.fn(),
    cancelDirective: vi.fn(async () => true),
    ...overrides,
  } as unknown as WbfmPetBridge;
  (window as unknown as { wbfm?: { pet?: WbfmPetBridge } }).wbfm = { pet };
  return pet;
}

beforeEach(() => {
  apiGet.mockReset();
  apiPut.mockReset();
  apiDelete.mockReset();
  apiPatch.mockReset();
  mockApi();
});

afterEach(() => {
  delete (window as unknown as { wbfm?: unknown }).wbfm;
});

describe('MotionList 待机池管理与预览入口', () => {
  it('展示各 rig 待机池汇总与行内状态，并可打开评审', async () => {
    renderWithProviders(<MotionList />);
    await waitFor(() => expect(screen.getByTestId('idle-pool-vrm1').textContent)
      .toContain('1 个可进入待机池'));
    expect(screen.getByTestId('idle-pool-item-vrm1-idle-1').textContent).toBe('待机 A');
    expect(screen.queryByTestId('idle-pool-item-vrm1-gest-1')).toBeNull();
    expect(screen.getByTestId('motion-idle-pool-gest-1').textContent).toContain('用途不是 idle');
    fireEvent.click(screen.getByTestId('motion-review-gest-1'));
    expect(await screen.findByTestId('motion-review-dialog')).toBeTruthy();
  });

  it('预览走桌宠 preview 请求并展示完成/拒绝回执；无桥时禁用', async () => {
    const pet = installPetBridge({
      perform: vi.fn(async () => ({
        requestId: 'r', status: 'completed' as const, ok: true, startedAt: 1, finishedAt: 2,
      })),
    });
    const view = renderWithProviders(<MotionList />);
    const button = await screen.findByTestId('motion-preview-gest-1');
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(pet.perform).toHaveBeenCalledTimes(1));
    const request = vi.mocked(pet.perform).mock.calls[0]![0];
    expect(request.requestId).toMatch(/^mp-/);
    expect(request.command).toEqual({
      kind: 'motion', id: 'vrma:gest-canonical', fadeMs: 200, loop: false, purpose: 'preview',
    });
    await waitFor(() => expect(screen.getByTestId('motion-preview-status').textContent)
      .toContain('预览完成：招手 B'));

    vi.mocked(pet.perform).mockResolvedValueOnce({
      requestId: 'r2', status: 'rejected', ok: false, startedAt: 1, finishedAt: 2,
      reason: 'unsupported_avatar', detail: '动作未通过 preview 准入：access',
    });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId('motion-preview-status').textContent)
      .toContain('无法预览：动作未通过 preview 准入：access'));
    view.unmount();

    delete (window as unknown as { wbfm?: unknown }).wbfm;
    renderWithProviders(<MotionList />);
    const disabled = await screen.findByTestId('motion-preview-gest-1');
    expect((disabled as HTMLButtonElement).disabled).toBe(true);
    expect(disabled.getAttribute('title')).toContain('仅桌面端');
  });

  it('卸载后迟到的 isOpen 结果不再发起 perform', async () => {
    let resolveOpen!: (value: boolean) => void;
    const pet = installPetBridge({
      isOpen: vi.fn(() => new Promise<boolean>((resolve) => { resolveOpen = resolve; })),
    });
    const view = renderWithProviders(<MotionList />);
    const button = await screen.findByTestId('motion-preview-idle-1');
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    view.unmount();
    resolveOpen(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pet.perform).not.toHaveBeenCalled();
  });

  it('切换预览后卸载仍会定向取消上一请求且不发起新 perform', async () => {
    let resolvePerform!: (value: PetPerformanceReceipt) => void;
    let resolveOpen!: (value: boolean) => void;
    let openCalls = 0;
    const pet = installPetBridge({
      perform: vi.fn(() => new Promise<PetPerformanceReceipt>((resolve) => { resolvePerform = resolve; })),
      isOpen: vi.fn(() => {
        openCalls += 1;
        return openCalls === 1
          ? Promise.resolve(true)
          : new Promise<boolean>((resolve) => { resolveOpen = resolve; });
      }),
    });
    const view = renderWithProviders(<MotionList />);
    const idle = await screen.findByTestId('motion-preview-idle-1');
    await waitFor(() => expect((idle as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(idle);
    await waitFor(() => expect(pet.perform).toHaveBeenCalledTimes(1));
    const firstId = vi.mocked(pet.perform).mock.calls[0]![0].requestId;
    fireEvent.click(screen.getByTestId('motion-preview-gest-1'));
    await waitFor(() => expect(pet.cancelDirective).toHaveBeenCalledWith(firstId));
    view.unmount();
    resolveOpen(true);
    resolvePerform({ requestId: firstId, status: 'completed', ok: true, startedAt: 1, finishedAt: 2 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pet.perform).toHaveBeenCalledTimes(1);
  });

  it('预览中可停止并按 requestId 定向取消', async () => {
    let resolveReceipt: (value: PetPerformanceReceipt) => void = () => {};
    const pet = installPetBridge({
      perform: vi.fn(() => new Promise<PetPerformanceReceipt>((resolve) => { resolveReceipt = resolve; })),
    });
    renderWithProviders(<MotionList />);
    const button = await screen.findByTestId('motion-preview-idle-1');
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    const stop = await screen.findByTestId('motion-preview-stop-idle-1');
    fireEvent.click(stop);
    await waitFor(() => expect(pet.cancelDirective).toHaveBeenCalledTimes(1));
    expect(vi.mocked(pet.cancelDirective).mock.calls[0]![0]).toMatch(/^mp-/);
    expect(screen.getByTestId('motion-preview-status').textContent).toContain('已停止预览');
    resolveReceipt({ requestId: 'late', status: 'completed', ok: true, startedAt: 1, finishedAt: 2 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('motion-preview-stop-idle-1')).toBeNull();
  });
});
