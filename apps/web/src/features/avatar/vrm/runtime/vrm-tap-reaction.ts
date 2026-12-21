import { TapActionRouter, type TapReactionHost } from './vrm-tap-action-pool';

export type { TapReactionHost } from './vrm-tap-action-pool';

const routers = new WeakMap<object, TapActionRouter>();

/** v7.13：点击走动作池路由（内置动作 / 导入 VRMA / 程序化兜底），不再固定只播 react-flinch。 */
export function playVrmTapReaction(host: TapReactionHost, key?: object): string | null {
  const routerKey = key ?? host;
  let router = routers.get(routerKey);
  if (!router) {
    router = new TapActionRouter();
    routers.set(routerKey, router);
  }
  const picked = router.play(host);
  host.nudgeHead();
  host.blink();
  return picked;
}
