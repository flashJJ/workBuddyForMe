'use client';

import type { MessageKey } from '@wbfm/shared/i18n';
import { STAGE_LIGHTING_STYLES } from '@wbfm/shared/schemas';
import { useI18n } from '@/lib/i18n/use-i18n';
import type { DegradedCueKind } from './script-motion';
import { StageDirectorConsole } from './director';
import { SessionPanel } from '../session';
import type { StageScriptPlayer } from './use-stage-script';
import { useScriptBgm } from './use-script-bgm';

const BTN =
  'rounded-md border border-white/15 bg-white/10 px-2 py-1 text-[11px] text-white/90 transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40';

/** 降级原因文案：与 cue 类型一一对应 */
const DEGRADED_REASON: Readonly<Record<DegradedCueKind, MessageKey>> = {
  motion: 'stage.script.degradedReason.motion',
  behavior: 'stage.script.degradedReason.behavior',
  pose: 'stage.script.degradedReason.pose',
  scene: 'stage.script.degradedReason.scene',
  actor: 'stage.script.degradedReason.actor',
  prop: 'stage.script.degradedReason.prop',
  guest: 'stage.script.degradedReason.guest',
};

const PROP_ACTION_KEYS: Readonly<Record<string, MessageKey>> = {
  hold: 'stage.script.propActions.hold',
  use: 'stage.script.propActions.use',
  give: 'stage.script.propActions.give',
  place: 'stage.script.propActions.place',
  'put-away': 'stage.script.propActions.put-away',
  show: 'stage.script.propActions.show',
  hide: 'stage.script.propActions.hide',
  attach: 'stage.script.propActions.attach',
  detach: 'stage.script.propActions.detach',
};

/**
 * v6.0 M5：今晚有戏的舞台叠层。
 *
 * 只负责灯光染色、加载幕、进度与暂停/重播/退出；
 * 台词、表情、动作仍由 StageDialogBox / StageActor 消费。
 */
export function ScriptStageLayer(props: {
  player: StageScriptPlayer;
  loading: boolean;
  onToggle: () => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const { t } = useI18n();
  const { player, loading } = props;
  // v6.1 L5：sound cue 驱动 BGM；暂停/未就绪跟随演出状态停声
  useScriptBgm({
    enabled: Boolean(player.scene),
    playing: player.playing,
    ready: player.ready && !loading,
    cue: player.soundCue,
  });
  const style = STAGE_LIGHTING_STYLES[player.lighting];
  const propText = player.propLabel ? player.propLabel.split(':') : null;
  const propAction = propText?.[0] ?? '';
  const propId = propText?.[1] ?? '';
  const actionKey = PROP_ACTION_KEYS[propAction];
  // v6.13 M4：演出会话面板数据（演员/客串状态、场景组、缩放、镜头、降级）
  const sessionActors = player.cast.members.map((member) => ({
    slot: member.slot,
    name: member.displayName,
    kind: member.refId.startsWith('guest:') ? ('guest' as const) : ('resident' as const),
    failed: player.failedActors.includes(member.slot),
  }));
  const sessionScenes = Object.entries(player.sceneCues).flatMap(([slot, cue]) =>
    cue ? [{ slot, scene: cue.scene }] : [],
  );
  const sessionScales = Object.entries(player.scales).flatMap(([slot, state]) =>
    state ? [{ slot, scale: state.scale }] : [],
  );

  return (
    <>
      <div
        className="pointer-events-none absolute inset-0 z-[6]"
        aria-hidden="true"
        data-testid="stage-script-lighting"
        style={{
          backgroundColor: style.color,
          opacity: style.opacity,
          mixBlendMode: style.blendMode,
        }}
      />
      <StageDirectorConsole director={player.director} />
      <div
        className="pointer-events-auto absolute right-3 top-3 z-40 space-y-1 rounded-lg border border-white/10 bg-black/55 px-3 py-2 text-[11px] text-white/85 backdrop-blur-md"
        data-testid="stage-script-status"
      >
        <p className="text-xs font-semibold">{t('stage.script.title')}</p>
        {player.total > 0 && (
          <p className="text-white/60">
            {t('stage.script.line', { index: player.index, total: player.total })}
          </p>
        )}
        {propId && (
          <p className="text-white/60">
            {t('stage.script.prop', {
              prop: `${actionKey ? t(actionKey) : propAction} ${propId}`,
            })}
          </p>
        )}
        {player.degraded > 0 && (
          <div className="text-amber-200/80">
            <p>{t('stage.script.degraded', { count: player.degraded })}</p>
            <ul className="mt-0.5 space-y-0.5">
              {player.degradedCues.map((item) => (
                <li
                  key={`${item.kind}:${item.id}`}
                  data-testid="stage-script-degraded-item"
                  className="text-[10px] text-amber-200/70"
                >
                  {item.id}
                  {item.count > 1 ? ` ×${item.count}` : ''} · {t(DEGRADED_REASON[item.kind])}
                </li>
              ))}
            </ul>
          </div>
        )}
        <SessionPanel
          actors={sessionActors}
          scenes={sessionScenes}
          scales={sessionScales}
          camera={player.director.effectiveCamera}
          degraded={player.degradedCues}
        />
      </div>

      {(loading || (player.scene && !player.ready)) && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-black/70 text-white">
          <p className="text-sm">{t('stage.script.loading')}</p>
          {!loading && player.readyTotal > 0 && (
            <p className="text-xs text-white/60">
              {t('stage.script.loadingCount', {
                done: player.readyCount,
                total: player.readyTotal,
              })}
            </p>
          )}
        </div>
      )}

      {!loading && !player.scene && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/70 text-white">
          <p className="text-sm">{t('stage.script.noScene')}</p>
          <button type="button" className={BTN} onClick={props.onExit}>
            {t('stage.script.exit')}
          </button>
        </div>
      )}

      {player.ended && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-black/60 text-white">
          <p className="text-lg font-semibold">{t('stage.script.ended')}</p>
          <button type="button" className={BTN} data-testid="stage-script-restart" onClick={props.onRestart}>
            {t('stage.script.restart')}
          </button>
          <button type="button" className={BTN} onClick={props.onExit}>
            {t('stage.script.exit')}
          </button>
        </div>
      )}

      {player.scene && !player.ended && !loading && (
        <div className="pointer-events-auto absolute bottom-3 right-3 z-40 flex gap-1">
          <button type="button" className={BTN} data-testid="stage-script-toggle" onClick={props.onToggle}>
            {player.playing ? t('stage.script.pause') : t('stage.script.resume')}
          </button>
          <button type="button" className={BTN} data-testid="stage-script-replay" onClick={props.onRestart}>
            {t('stage.script.restart')}
          </button>
          <button type="button" className={BTN} onClick={props.onExit}>
            {t('stage.script.exit')}
          </button>
        </div>
      )}
    </>
  );
}
