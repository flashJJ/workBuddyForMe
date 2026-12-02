# 给私聊一个真正的窗口：frameless、位置记忆，以及一个会「长大」的 bug

上一版的私聊是主窗的紧凑模式：隐藏侧栏、导航和阶段条，看起来像个小窗，实际还是同一个 `BrowserWindow`。双击桌宠会把工作台当前会话切走，用户想一边看资料一边和她说话，做不到。

这一版把私聊拆成独立窗口。拆窗口本身不难，难的是窗口生命周期里的那些小事：位置记忆、关闭语义、高 DPI 下的尺寸漂移。

## 页面复用，窗口新建

没有为新窗口写第二套聊天 UI。私聊窗加载的还是同一个聊天页，只是多一个 query：

```text
/chat?pet=1&host=pet-window
```

`host` 只是布局提示：隐藏工作台专属控件、按窄窗排版、渲染自绘标题栏；它不承担权限或身份。桌面端的窗口身份由主进程的 `BrowserWindow` 实例决定，渲染层自报的 role 一律不认。

会话也没有按窗口分家。两个窗口共用同一条 `kind='pet'` 会话，创建接口幂等。窗口只是视图，不是数据边界。

## frameless 的代价：自己画标题栏

窗口用 `frame: false`，标题栏由 CSS 绘制：

```tsx
<header
  style={{ WebkitAppRegion: 'drag' }}
  className="flex h-9 items-center justify-between border-b"
>
  <p>和她说</p>
  <div style={{ WebkitAppRegion: 'no-drag' }}>
    <button onClick={() => bridge.focusMain()}>工作台</button>
    <button onClick={() => bridge.minimize()}>—</button>
    <button onClick={() => bridge.close()}>×</button>
  </div>
</header>
```

三个按钮都保留 `aria-label` 和键盘焦点。拖拽区与按钮区用 `drag` / `no-drag` 分区，避免点按钮时把窗口拖走。

窗口默认 420×640、可缩放、不置顶；不做亚克力与模糊——透明窗在部分显卡上会发灰、残影，收益不值这个风险。圆角由 CSS 画，卡片保持不透明。

## 位置记忆：写 JSON，不进数据库

窗口位置属于本机偏好，不属于用户数据。存在 `<userData>/pet-chat-window.json`：

```json
{ "version": 1, "bounds": { "x": 2461, "y": 178, "width": 462, "height": 696 }, "maximized": false }
```

打开前按当前显示器工作区夹取：历史坐标越界就回收到工作区；尺寸下限 360×480；文件损坏或版本不符就回落到桌宠右侧，绝不因为状态文件坏了就打不开窗。

关闭语义也定死：关私聊窗只关窗，不退出应用、不关桌宠；主窗关闭时级联关闭私聊窗；创建失败（浏览器调试、权限异常）回退到 `/chat?pet=1` 的主窗模式。

## 那个每开一次就长大一圈的 bug

验收时我们量了窗口尺寸，发现一个很怪的现象：每次关闭再打开，窗口都会宽 6px、高 8px，位置还会上移 8px。开五次，窗口就明显变大了。

原因在 Windows 的非整数缩放（这台机器是 175%）：

- 创建窗口时传的是「想要的矩形」；
- `getBounds()` 返回的是「系统实际矩形」，四周带了不可见边框，比创建参数大几个像素；
- 关闭时把 `getBounds()` 原样写进 JSON；
- 下次用这个更大的值创建，系统再外扩一次。

于是每开关一次就累加一次。`useContentSize` 也救不了：实测内容尺寸同样会漂。

修法不是去猜边框常量，而是**只落盘「用户真正改变的增量」**：

```ts
// 显示后等系统把矩形校正完，记下基准
setTimeout(() => {
  lastActual = win.getBounds();
  settled = true;
}, 600);

// 用户拖动/缩放时，只把这次增量叠加到落盘值
function handleGeometryChange(win) {
  if (!settled) return;
  const actual = win.getBounds();
  persisted = {
    x: persisted.x + (actual.x - lastActual.x),
    y: persisted.y + (actual.y - lastActual.y),
    width: persisted.width + (actual.width - lastActual.width),
    height: persisted.height + (actual.height - lastActual.height),
  };
  lastActual = actual;
  save(persisted);
}
```

没有用户操作时，落盘的永远是创建参数本身；系统外扩只影响实测矩形，不会写回文件。用户真的拖动或缩放了，增量照常记录。反复开关，尺寸稳定。

这个 bug 单测很难覆盖——它只在特定缩放比例的真机上出现。最后是「关闭 → 重开 → 比尺寸」的真机循环把它抓出来的。

## 取舍

- 不做窗口内嵌 3D 形象：那会多一个渲染进程和一份 VRM，本版不背这个成本；
- 不做置顶/贴边/多显示器策略的开关：先把「开得出来、关得掉、记得住」做稳；
- 不做独立的聊天实现：布局可以分叉，消息、重试、语音链路必须共用。

窗口形态是最容易被低估的部分。用户看到的只是一个 420×640 的小窗，背后是 IPC 通道、发送方校验、位置夹取、关闭级联和 DPI 兼容。把这些做完，私聊才真的「单独住一间」。
