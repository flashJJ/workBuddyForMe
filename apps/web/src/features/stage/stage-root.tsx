'use client';

import * as React from 'react';
import { useI18n } from '@/lib/i18n/use-i18n';
import { useToast } from '@/components/common/toast';
import { translateSystemText } from '@/lib/i18n/system-text-runtime';
import { cameraRigFor, isVrmAvatarId } from '@wbfm/shared/schemas';
import { StageBackgroundLayer } from './stage-background';
import { StageActor } from './stage-actor';
import { StageOverlays } from './overlays/stage-overlays';
import { useMeetingMouth } from './meeting/mouth/use-meeting-mouth';
import { StageToolbar } from './stage-toolbar';
import { StageMotionMenu } from './motion/stage-motion-menu';
import { StageLive2dLayer, type StageLive2dActor } from './live2d';
import { StageBackground } from '@/features/background';
import { computeActorLayout, meetingPosition, stageFacingYaw } from './stage-layout';
import { useStageController, type StageMode } from './use-stage-controller';
import { StageStatusBadges } from './panels/stage-status-badges';
import { useExitStage } from './panels/use-exit-stage';
import { useNarrowStage } from './panels/use-narrow-stage';
import { useStageKeyboard } from './panels/use-stage-keyboard';
import { resolveActiveLine } from './panels/stage-dialog-state';
import { scriptLayoutPlacement, useStageScript, useStageScriptSource } from './script';
import { useStageRun } from './use-stage-run';
import { useMeetingStage } from './use-meeting-stage';
import { useDebugMeetingCast } from './meeting/debug/use-debug-meeting-cast'; import { useStageSpeech } from './voice/use-stage-speech';
import { theaterActAt, theaterBackdropAt } from './theater/theater-script';
import { TheaterBackdrop } from './theater/theater-backdrop';
import { useStageTheater } from './theater/use-stage-theater';
import { resolveStageMode, useStageTarget, useTheaterEpisode } from './theater/stage-target';
import { useScriptStageView } from './props/use-script-stage-view';
import { outfitForMember } from './props/stage-outfit';
import { useSettings } from '@/lib/hooks/provider';

/**
 * 舞台根：
 * - mock 模式（M1）：本地演示 cast 可演；
 * - run 模式（M2，?run=id）：只读订阅真实协作 run；
 * - meeting 模式（M3，?meeting=id）：只读观看多助手会议（2–4 席）。
 * 后两者零执行控件，关窗不杀后台；快捷键 H/F11/Esc/Ctrl+滚轮。
 */
export function StageRoot() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const target = useStageTarget(); const { runId, meetingId, episodeId, sceneId } = target;
  const mode: StageMode = resolveStageMode(target);
  const c = useStageController(mode);
  const scriptSource = useStageScriptSource(mode === 'script', sceneId);
  // v6.2 M4：观众侧舞台偏好（镜头/灯光/衣橱）；脚本 cue 仍优先
  const { data: settings } = useSettings();
  const script = useStageScript({
    enabled: mode === 'script',
    scene: scriptSource.scene,
    controller: c,
    preferences: settings?.stagePreferences ?? null,
  });
  const { episode, options: episodeOptions, select: setTheaterEpisodeId } = useTheaterEpisode(episodeId, locale);
  const [shareOpen, setShareOpen] = React.useState(false);
  const [meetingSound, setMeetingSound] = React.useState(false);
  const narrow = useNarrowStage();
  const { say, stop, voice } = useStageSpeech({
    mode,
    cast: c.cast,
    sayLine: c.sayLine,
    clearSpeech: c.clearSpeech,
  });
  const theater = useStageTheater({
    enabled: mode === 'theater',
    episode,
    applyDirection: c.applyDirection,
    voice,
    clearSpeech: c.clearSpeech,
    stopVoice: stop,
  });
  useStageRun(runId, c);
  const debugCast = useDebugMeetingCast(mode === 'meeting', c.payload.cast);
  const meeting = useMeetingStage(meetingId, c, mode === 'meeting' ? debugCast ?? c.payload.cast : undefined, mode === 'meeting' && meetingSound);
  const exitStage = useExitStage();
  useStageKeyboard(c, exitStage);
  const rootRef = React.useRef<HTMLDivElement>(null);
  // 鼠标移动唤醒控制栏（pointermove 足够频繁，无需节流，poke 内部幂等重置计时）
  React.useEffect(() => {
    window.addEventListener('pointermove', c.poke);
    return () => window.removeEventListener('pointermove', c.poke);
  }, [c.poke]);

  const onRootWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      c.zoomSceneBy(event.deltaY > 0 ? -0.05 : 0.05);
    }
  };
  // mock：散焦即收台词；其余模式最近一句挂住（跨等待期不空白）
  const activeLine = resolveActiveLine(mode, c.focus, c.speech, c.lastLine);
  const dialogSpeaker = activeLine
    ? c.cast.find((m) => m.slot === activeLine.slot)?.displayName ?? ''
    : '';
  const dialogText = activeLine ? translateSystemText(activeLine.text) || activeLine.text : '';
  const showChrome = !c.uiHidden && c.controlsVisible;

  // v6.2 M1–M3：镜头/灯光 rig 与共享道具（渲染席位 + 本地化落点）
  const { cameraRigForSlot, lightingRig, stagePropOwner, sharedProps } = useScriptStageView(mode, script, c.cast);

  const { setMouth: setMeetingMouth, mouthBySlot } = useMeetingMouth({
    mode, sound: meetingSound, cast: c.cast, speakingSlot: c.speakingSlot,
    speech: c.speech, levelReader: c.levelReader, voice,
  });

  // 每个槽位的布局只算一次：共享 Live2D 层与 DOM 命中盒必须使用同一组坐标
  const actorViews = c.cast.map((member, castIndex) => {
    const slot = member.slot;
    const positionOverride =
      mode === 'meeting'
        ? meetingPosition(castIndex, Math.max(c.cast.length, 2), narrow)
        : mode === 'script'
          ? scriptLayoutPlacement(script.positions[slot], c.payload.slots[slot]?.scale)
          : null;
    return {
      member,
      slot,
      live: c.powerMode === 'live' || slot === c.focus,
      layout: computeActorLayout(slot, c.payload, c.focus, positionOverride, mode === 'script' ? (script.scales[slot] ?? null) : null),
      // v6.2 M4：衣橱试点只作用于对应角色
      outfit: mode === 'script' ? outfitForMember(member, settings?.stagePreferences?.outfit) : null,
    };
  });
  const live2dActors: StageLive2dActor[] = actorViews
    .filter((view) => !isVrmAvatarId(view.member.avatarModelId))
    .map((view) => ({
      slot: view.slot,
      modelId: view.member.avatarModelId,
      layout: view.layout,
      expression: c.expressions[view.slot]!,
      ...(mouthBySlot.get(view.slot) ?? { speaking: false, getLevel: () => 0 }),
    }));
  return (
    <div
      ref={rootRef}
      className="relative h-screen w-screen overflow-hidden bg-black"
      data-testid="stage-root"
      data-mode={mode} data-narrow={narrow}
      data-power={c.powerMode} data-run-status={c.runStatus ?? undefined}
      onWheel={onRootWheel} onPointerMove={c.poke} onPointerDown={c.poke}
    >
      <StageBackground fallback={<><StageBackgroundLayer background={c.payload.background} />{mode === 'theater' && <TheaterBackdrop variant={theaterBackdropAt(episode, theater.index)} focus={c.focus} slots={c.payload.slots} />}</>} />
      {/* 2D 暖光层（不做三维光照） */}
      <div
        className="pointer-events-none absolute inset-0 z-[5]"
        aria-hidden="true"
        data-testid="stage-warm-filter"
        style={{
          backgroundColor: c.payload.warmFilter.color,
          opacity: c.payload.warmFilter.opacity,
          mixBlendMode: 'soft-light',
        }}
      />

      <StageStatusBadges
        mode={mode}
        runStatus={c.runStatus}
        meeting={mode === 'meeting' ? meeting : null}
      />

      {/* 角色（cast 驱动：mock/run 三槽，meeting 2–4 席均布） */}
      <div className="absolute inset-0 z-10" data-testid="stage-cast">
        <StageLive2dLayer actors={live2dActors} powerMode={c.powerMode} focus={c.focus} motionCue={mode === 'theater' ? theater.cue : mode === 'script' ? (script.motionCues[c.focus ?? 'center'] ?? null) : null} motionSlot={mode === 'theater' ? theater.current.slot : mode === 'script' ? c.focus : null} motionKey={mode === 'theater' ? theater.index : mode === 'script' ? script.motionKeys[c.focus ?? 'center'] : undefined} />
        {actorViews.map(({ member, slot, live, layout, outfit }) => (
          <StageActor
            key={slot}
            slot={slot}
            movementGeneration={`${meetingId ?? mode}:${member.refId}`} member={{ ...member, expression: c.expressions[slot]! }}
            layout={layout}
            live={live}
            expression={c.expressions[slot]!} expressionIntensity={c.expressionIntensities[slot]!}
            actionLabelKey={
              mode === 'mock' ? member.actionLabelKey : `stage.run.action.${c.motions[slot]}`
            }
            speaking={mouthBySlot.get(slot)?.speaking ?? false}
            listening={mode === 'meeting' && meeting.turnBusy && c.speakingSlot !== null && c.speakingSlot !== slot}
            showNameplate={c.payload.showNameplates}
            compactNameplate={mode === 'meeting'}
            narrowNameplate={narrow && mode === 'meeting'}
            getLevel={mouthBySlot.get(slot)?.getLevel ?? (() => 0)}
            motionCue={mode === 'theater' && slot === theater.current.slot ? theater.cue : mode === 'script' ? (script.motionCues[slot] ?? null) : null} motionCueKey={mode === 'theater' ? theater.index : mode === 'script' ? script.motionKeys[slot] : undefined}
            propCue={mode === 'script' ? (script.propCues[slot] ?? null) : null} propCueKey={mode === 'script' ? script.propKeys[slot] : undefined}
            seatCue={mode === 'script' ? (script.seatCues[slot] ?? null) : null} seatCueKey={mode === 'script' ? script.seatKeys[slot] : undefined}
            sceneCue={mode === 'script' ? (script.sceneCues[slot] ?? null) : null}
            stageFacing={stageFacingYaw(layout.leftPct, actorViews.filter((view) => view.slot !== slot).map((view) => view.layout.leftPct))}
            cameraRig={mode === 'script' ? cameraRigForSlot(slot) : cameraRigFor('wide')}
            lightingRig={lightingRig}
            outfit={outfit}
            sharedProps={slot === stagePropOwner ? sharedProps : undefined}
            onActorReady={mode === 'script' ? script.markActorReady : theater.markActorReady} onActorError={mode === 'script' ? script.markActorFailed : theater.markActorReady}
            onPlacementChange={c.patchPlacement}
            onTap={mode === 'mock' ? say : undefined}
            onActorScale={(s, scale) =>
              c.patchPlacement(s, {
                x: layout.leftPct / 100,
                y: layout.topPct / 100,
                scale,
              })
            }
          />
        ))}
      </div>

      <StageOverlays
        mode={mode}
        controller={c}
        episode={episode}
        actTitle={theaterActAt(episode, theater.index)?.title}
        theater={theater}
        script={script}
        scriptLoading={scriptSource.loading}
        exitStage={exitStage}
        meetingId={meetingId}
        meeting={meeting}
        voice={voice}
        showChrome={showChrome}
        dialog={{ speakerName: dialogSpeaker, text: dialogText, active: Boolean(activeLine) }}
        shareOpen={shareOpen}
        setShareOpen={setShareOpen}
        onError={(message) => toast.error(message)}
        onScreenshot={() => void c.requestScreenshot()}
        meetingSound={meetingSound}
        onMeetingSoundChange={setMeetingSound}
        onMeetingMouthChange={setMeetingMouth}
      />

      {/* 控制栏（空闲淡出） */}
      <div
        className="pointer-events-none absolute inset-0 z-40 transition-opacity duration-300"
        style={{ opacity: showChrome ? 1 : 0 }}
        data-testid="stage-chrome"
        data-visible={showChrome}
      >
        {mode === 'mock' && <StageMotionMenu cast={c.cast} focus={c.focus} />}
        <StageToolbar
          mode={mode}
          powerMode={c.powerMode}
          autoDegraded={c.autoDegraded}
          onPowerModeChange={c.setPowerMode}
          payload={c.payload}
          onPayloadChange={c.setPayload}
          onNextSpeaker={c.nextSpeaker}
          onSayLine={() => say()}
          onCycleExpression={c.cycleExpression}
          onDefocus={() => {
            stop();
            c.defocus();
          }}
          onScreenshot={() => void c.requestScreenshot()}
          onExit={exitStage}
          onTonight={() => void scriptSource.startTonight()}
          onSwitchMode={(next) => window.location.assign(next === 'theater' ? '/stage?stage=play' : '/stage')}
          script={
            mode === 'script'
              ? {
                  playing: script.playing,
                  ended: script.ended,
                  onToggle: script.toggle,
                  onRestart: script.restart,
                }
              : undefined
          }
          theater={
            mode === 'theater'
              ? {
                  index: theater.index,
                  total: theater.total,
                  playing: theater.playing,
                  shareOpen,
                  onPrev: theater.prev,
                  onNext: theater.next,
                  onRestart: theater.restart,
                  onToggle: theater.toggle,
                  onShare: () => setShareOpen(true),
                  episodes: episodeOptions,
                  episodeId: episode.id,
                  onSelectEpisode: setTheaterEpisodeId,
                }
              : undefined
          }
        />
      </div>

      {/* 快捷键提示（与控制栏同隐显；截图不含） */}
      <div
        className={`pointer-events-none absolute left-1/2 top-2 z-40 -translate-x-1/2 rounded bg-black/40 px-2 py-0.5 text-[11px] text-white/70 transition-opacity duration-300 ${narrow ? 'hidden' : ''}`}
        style={{ opacity: showChrome ? 1 : 0 }}
      >
        {t('stage.ui.hideHint')}
      </div>
    </div>
  );
}
