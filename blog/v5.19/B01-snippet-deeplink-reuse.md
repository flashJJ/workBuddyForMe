# 从片段回到原对话：复用深链，而不是新增一条路由

预览卡片有了，下一步的动作几乎是必然的：用户看到「登录报错是因为 token 过期」，就想知道当时到底聊了什么。这条从摘要回到原文的路径，工程上有好几种做法，代价差别很大。

这一版只加了一个按钮，一行跳转。

## 先问：这个跳转真的需要新路由吗

聊天页已经支持 `/chat?conversation=<id>`：进入后由页面自己负责切助手、切会话、加载消息。片段数据里本来就带着 `conversationId`，所以缺的只是动作，不是数据。

| 方案 | 代价 |
|---|---|
| 新增 `/chat/snippet/<id>` 之类的路由 | 会话加载、错误提示、助手切换、埋点都要再来一份；两个入口两套行为 |
| 复用 `/chat?conversation=` | 一行 `router.push`；与通知、其他来源跳转完全同一套行为 |

选后者。深链不是「顺手」，它已经是这个应用里被验证过的入口——新增一条平行路径，等于给自己制造一处「只有一个入口会被修」的分叉。

## 深链解析已经处理了失败

已有的解析 hook 只做三件事：按 id 取会话、成功交给页面、失败弹一条可读的 toast（来源已删除之类），并且不阻断普通对话。

```ts
React.useEffect(() => {
  if (!conversationId) return;
  let cancelled = false;
  void apiGet(API.conversation(conversationId))
    .then((conversation) => { if (!cancelled) apply.current(conversation); })
    .catch(() => { if (!cancelled) toastRef.current.error(...); });
  return () => { cancelled = true; };
}, [conversationId]);
```

两个细节值得抄：回调、toast、翻译函数都放进 ref，effect 只依赖 id；否则父组件每次渲染传入新函数，就会重复请求同一个会话。另一个是 `cancelled` 守卫，组件卸载后不再写状态。

复用这套逻辑，等于白拿「会话被删也能给出一句人话」的兜底。自己写跳转的话，这两点大约会被重新踩一遍。

## 按钮不能顺手写在表单里

卡片本身就是一个表单：输入框加提交按钮。片段列表渲染在表单内部，于是列表里任何一个按钮默认都是 `type="submit"`。

```tsx
<button
  type="button"
  onClick={() => router.push(`/chat?conversation=${encodeURIComponent(snippet.conversationId)}`)}
>
  {t('self.operatorSearch.open')}
</button>
```

漏掉 `type="button"` 的后果不是样式问题：点击跳转的同时又提交了一次检索，用户还没到聊天页，面板已经多发了一个请求。这类问题在手动测试里也难发现，因为页面已经被带走了。

## 只在有片段时渲染

空态、检索中、失败三种状态都不渲染动作按钮。理由不止「没数据没得跳」，还有可访问性：一个点了没反应的按钮，比没有按钮更糟。

## 组件测试怎么造数据

用例被两个约束同时夹住：

1. 组件调用 `useRouter`，没有 Next.js 的 App Router 上下文会直接抛错；
2. 测试门禁禁止新增 fetch stub——网络层 mock 已统一到 MSW handler，存量文件登记在基线里，只允许减少。

所以用例做了两件事。第一，为路由上下文打桩：

```ts
const { push, mutate, snippetsRef } = vi.hoisted(() => ({
  push: vi.fn(), mutate: vi.fn(), snippetsRef: { current: [] },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
```

`vi.hoisted` 不能省：mock 工厂会被提升到文件顶部，普通 `const` 在那个时刻还没初始化，直接引用会抛「cannot access before initialization」。

第二，直接 mock 数据 hook，而不是拦网络：

```ts
vi.mock('../use-self', () => ({
  useSelfOperatorSearch: () => ({
    mutate, isPending: false, isError: false, isSuccess: true,
    data: { snippets: snippetsRef.current },
  }),
}));
```

这比造 fetch stub 稳：不用匹配 URL、不用构造响应体、不受 200 与错误码路径影响；`snippetsRef` 让每个用例改写数据源，不用重新注册 handler。门禁自然也过了。

一个连带影响值得记下：面板里新增了一个使用 `useRouter` 的卡片，渲染整块面板的三个既有用例也跟着补了 `next/navigation` 的 mock。新入口的依赖会顺着组件树传导到别人的测试里。

## 断言什么

- 提交关键词后拿到片段，页面出现摘录文本；
- 点击动作按钮，`push` 收到 `/chat?conversation=conv-1`（这一版是会话级，参数后来才变长）；
- 空结果时按钮不存在，空态文案存在。

URL 用完整字符串断言，而不是解析成对象再比字段。它是页面对外的契约：参数名一改，聊天页就收不到，字符串断言会立刻红。

## 一条经验

「最后一公里」类的功能，价值几乎全在复用的那一侧。新增一条路由看起来很干净，但它会悄悄分叉出第二份错误提示、第二份助手切换、第二份埋点。能在既有入口上多拼一个参数，就别新开一扇门。
