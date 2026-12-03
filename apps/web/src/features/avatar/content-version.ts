/**
 * v6.15 M0：当前窗口已加载内容版本标记。
 *
 * 内容 hooks 加载成功时写入，演出快照导出时读取：
 * 只回答「导出这一场时用的是哪份内容」，不发起请求、不参与渲染。
 */
let propVersion = 'none';
let sceneVersion = 'none';

export function recordPropContentVersion(version: string): void {
  propVersion = version;
}

export function recordSceneContentVersion(version: string): void {
  sceneVersion = version;
}

/** 形如 `prop:packs:abc123+scene:none` */
export function getContentVersion(): string {
  return `${propVersion}+${sceneVersion}`;
}
