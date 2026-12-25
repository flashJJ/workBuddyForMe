/** 舞台根纯辅助：滚轮缩放、对话态与角色视图装配（从 stage-root.tsx 外提，守 260 行预警） */
import type { WheelEvent } from 'react';
import type { StageCastMember } from '@wbfm/shared/schemas';
import { isVrmAvatarId } from '@wbfm/shared/schemas';
import { translateSystemText } from '@/lib/i18n/system-text-runtime';
import type { StageLive2dActor } from '../live2d';
import { computeActorLayout, meetingPosition } from '../stage-runtime/stage-layout';
import { resolveActiveLine } from '../panels/stage-dialog-state';
import type { StageController, StageMode } from '../stage-runtime/use-stage-controller';
import { scriptLayoutPlacement, useStageScript } from '../script';
import type { useMeetingMouth } from '../meeting/mouth/use-meeting-mouth';
import { outfitForMember } from '../props/stage-outfit';

export function createRootWheelHandler(zoomSceneBy: StageController['zoomSceneBy']) {
  return (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      zoomSceneBy(event.deltaY > 0 ? -0.05 : 0.05);
    }
  };
}

export function resolveStageDialog(controller: StageController, mode: StageMode) {
  // mock：散焦即收台词；其余模式最近一句挂住（跨等待期不空白）
  const activeLine = resolveActiveLine(mode, controller.focus, controller.speech, controller.lastLine);
  const dialogSpeaker = activeLine
    ? controller.cast.find((m) => m.slot === activeLine.slot)?.displayName ?? ''
    : '';
  const dialogText = activeLine ? translateSystemText(activeLine.text) || activeLine.text : '';
  return { activeLine, dialogSpeaker, dialogText };
}

export function buildStageActors(params: {
  mode: StageMode;
  cast: StageCastMember[];
  payload: StageController['payload'];
  focus: StageController['focus'];
  powerMode: StageController['powerMode'];
  expressions: StageController['expressions'];
  narrow: boolean;
  script: ReturnType<typeof useStageScript>;
  mouthBySlot: ReturnType<typeof useMeetingMouth>['mouthBySlot'];
  outfitPreference: Parameters<typeof outfitForMember>[1];
}) {
  const {
    mode, cast, payload, focus, powerMode, expressions, narrow, script, mouthBySlot, outfitPreference,
  } = params;
  // 每个槽位的布局只算一次：共享 Live2D 层与 DOM 命中盒必须使用同一组坐标
  const actorViews = cast.map((member, castIndex) => {
    const slot = member.slot;
    const positionOverride =
      mode === 'meeting'
        ? meetingPosition(castIndex, Math.max(cast.length, 2), narrow)
        : mode === 'script'
          ? scriptLayoutPlacement(script.positions[slot], payload.slots[slot]?.scale)
          : null;
    return {
      member,
      slot,
      live: powerMode === 'live' || slot === focus,
      layout: computeActorLayout(slot, payload, focus, positionOverride, mode === 'script' ? (script.scales[slot] ?? null) : null),
      // v6.2 M4：衣橱试点只作用于对应角色
      outfit: mode === 'script' ? outfitForMember(member, outfitPreference) : null,
    };
  });
  const live2dActors: StageLive2dActor[] = actorViews
    .filter((view) => !isVrmAvatarId(view.member.avatarModelId))
    .map((view) => ({
      slot: view.slot,
      modelId: view.member.avatarModelId,
      layout: view.layout,
      expression: expressions[view.slot]!,
      ...(mouthBySlot.get(view.slot) ?? { speaking: false, getLevel: () => 0 }),
    }));
  return { actorViews, live2dActors };
}
