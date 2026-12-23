/** VrmController 动作/指令/姿势转发（从 vrm-controller.ts 外提，守 260 行预警） */
import type { VrmPoseLayer } from '../vrm-pose-layer';
import type { VrmFaceLayer } from '../vrm-face-layer';
import type { MotionMixer } from '../vrm-motion-mixer';
import type { VrmDirectivePlayer } from '../runtime/vrm-directive-player';
import type { VrmPropLayer } from '../props/vrm-prop-layer';
import type { VrmControllerLike } from '../session/vrm-controller-like';
import { motionUsesHand } from '../motion-hand';
import { playVrmTapReaction } from '../runtime/vrm-tap-reaction';
import { createVrmTapReactionHost } from '../runtime/vrm-tap-host';

export interface VrmMotionActionHost {
  isDisposed: () => boolean;
  pose: () => VrmPoseLayer;
  props: () => VrmPropLayer;
  directivePlayer: () => VrmDirectivePlayer;
  face: () => VrmFaceLayer;
  mixer: () => MotionMixer;
  controller: () => VrmControllerLike;
}

export function createVrmMotionActions(host: VrmMotionActionHost) {
  let tapVrmaRequestKey: string | null = null;
  return {
    /** 点击触发：动作池路由（内置动作 / 内置 VRMA / 导入 VRMA / 程序化兜底；通道互斥防串动作） */
    tap(): void {
      if (host.isDisposed()) return;
      if (tapVrmaRequestKey) {
        host.directivePlayer().stop(tapVrmaRequestKey);
        tapVrmaRequestKey = null;
      }
      playVrmTapReaction(createVrmTapReactionHost({
        pose: host.pose(),
        mixer: host.mixer(),
        playBuiltinVrma: (id) => {
          if (host.isDisposed()) return false;
          const requestKey = `tap-vrma:${id}:${Date.now()}`;
          tapVrmaRequestKey = requestKey;
          void host.directivePlayer().play(id, requestKey, { fadeMs: 150 }).then(
            (result) => {
              if (!result.ok) console.warn(`[VrmTap] 内置 VRMA ${id} 播放失败：${result.detail}`);
            },
            (error: unknown) => {
              console.warn(`[VrmTap] 内置 VRMA ${id} 播放异常`, error);
            },
          );
          return true;
        },
        blink: () => host.face().triggerBlink(),
      }), host.controller());
    },
    /** P8 桥接点 3：剧本动作专用槽（全身体，独立于触摸反应）；返回 false = 未注册 */
    playScriptMotion(id: string, options?: { loop?: boolean; fadeMs?: number }): boolean {
      const hold = host.props().hold;
      return !host.isDisposed() && !(hold && motionUsesHand(id, hold.hand)) && host.pose().playScriptMotion(id, options);
    },
    stopScriptMotion(id?: string): boolean {
      if (host.isDisposed()) return false;
      if (id?.startsWith('vrma:')) return host.directivePlayer().stop(id);
      const stoppedClip = id === undefined ? host.directivePlayer().stop() : false;
      return host.pose().stopScriptMotion(id) || stoppedClip;
    },
    /** U2-2：程序化动作完成回执；非 loop 等自然结束/停止，loop 启动即返回。 */
    playScriptMotionDirective(id: string, options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; requestKey?: string }) {
      const hold = host.props().hold;
      if (host.isDisposed()) return Promise.resolve({ ok: false as const, reason: 'unsupported' as const, detail: 'VRM 已销毁' });
      if (hold && motionUsesHand(id, hold.hand)) return Promise.resolve({ ok: false as const, reason: 'unsupported' as const, detail: `动作 ${id} 被持物手占用` });
      return host.pose().playScriptMotionDirective(id, options);
    },
    playVrmaDirective(id: string, requestKey: string, options?: { loop?: boolean; fadeMs?: number; signal?: AbortSignal; purpose?: 'story' | 'preview' }) {
      if (host.isDisposed()) return Promise.resolve({ ok: false as const, reason: 'unsupported-rig', detail: 'VRM 已销毁' });
      host.pose().stopReaction(); // v7.14 隐藏风险加固：VRMA 指令抢占时收掉触摸叠加反应，避免与混音器 clip 同时写手臂
      return host.directivePlayer().play(id, requestKey, options);
    },
    stopVrmaDirective(requestKey?: string): boolean {
      return !host.isDisposed() && host.directivePlayer().stop(requestKey);
    },
    /** v4.0：内容包姿势预览（限时叠加）；clearPose 按 id 匹配。 */
    playPose(id: string, holdMs = 2400): boolean {
      return !host.isDisposed() && host.pose().playPose(id, holdMs);
    },
    clearPose(id?: string): void {
      if (!host.isDisposed()) host.pose().clearPose(id);
    },
  };
}
