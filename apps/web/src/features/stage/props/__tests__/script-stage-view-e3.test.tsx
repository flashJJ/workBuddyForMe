// @vitest-environment jsdom

import type { StageCastMember, StageSlot } from '@wbfm/shared/schemas';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useScriptStageView } from '../use-script-stage-view';
import type { StageScriptPlayer } from '../../script/use-stage-script';

/** E3：连续台词只更新 current/index 时，同机位 rig 引用必须稳定。 */

const cast: StageCastMember[] = (['left', 'center', 'right'] as const).map((slot) => ({
  slot,
  kind: 'assistant',
  refId: slot,
  displayName: slot,
  avatarModelId: 'avatar:x',
  expression: 'neutral',
}));

function script(cameraTarget: string | null): StageScriptPlayer {
  return {
    ended: false,
    director: { effectiveCamera: 'close', cameraTarget },
    positions: {},
    stageProps: [],
  } as unknown as StageScriptPlayer;
}

type RigSnapshot = Pick<Record<StageSlot, unknown>, 'left' | 'center' | 'right'>;

function View(props: {
  target: string | null;
  line: number;
  onRigs: (rigs: RigSnapshot) => void;
}) {
  const view = useScriptStageView('script', script(props.target), cast);
  props.onRigs({
    left: view.cameraRigForSlot('left'),
    center: view.cameraRigForSlot('center'),
    right: view.cameraRigForSlot('right'),
  });
  return <span data-testid="line">{props.line}</span>;
}

describe('E3 script lines → cameraRig identity', () => {
  it('five line updates with the same target do not change any rig reference', () => {
    const snapshots: RigSnapshot[] = [];
    const { rerender } = render(
      <View target="right" line={1} onRigs={(rigs) => snapshots.push(rigs)} />,
    );
    for (let line = 2; line <= 5; line += 1) {
      rerender(<View target="right" line={line} onRigs={(rigs) => snapshots.push(rigs)} />);
    }

    expect(snapshots).toHaveLength(5);
    for (const slot of ['left', 'center', 'right'] as const) {
      expect(snapshots[0]![slot]).toBe(snapshots[4]![slot]);
    }
  });

  it('cameraTarget change can switch non-target slots between close and wide', () => {
    const snapshots: RigSnapshot[] = [];
    const { rerender } = render(
      <View target="right" line={1} onRigs={(rigs) => snapshots.push(rigs)} />,
    );
    rerender(<View target="left" line={2} onRigs={(rigs) => snapshots.push(rigs)} />);

    // right: target close → non-target wide；left: wide → close。
    expect(snapshots[0]!.right).not.toBe(snapshots[1]!.right);
    expect(snapshots[0]!.left).not.toBe(snapshots[1]!.left);
    expect(snapshots[0]!.center).toBe(snapshots[1]!.center);
  });
});
