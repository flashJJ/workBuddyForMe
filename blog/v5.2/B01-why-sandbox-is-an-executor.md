# 把本地 Agent 关进 AppContainer：为什么最后没做成「常驻宿主」

上一版我们把内置文件工具关进了授权根。但真正危险的其实不是工具，而是工具之外的进程：本地 CLI 子代理和 PowerShell 拿到的是当前用户的完整权限。

v5.2 的目标很直接：让这两类进程写不到授权根之外。方案图上写的是「常驻工具宿主 + 主进程经 IPC 下发任务」，真机上跑起来，第一版就撞墙了。

## 一、原方案：常驻宿主

计划中的结构是这样：

```text
桌面/服务进程 ──NDJSON IPC──> 沙箱宿主进程 ──spawn──> CLI / PowerShell
```

好处很明显：宿主常驻复用、启动一次多次执行、权限模型集中。于是我们先按这个结构写完了协议、任务注册表、超时取消和空闲回收，并在普通 spawn 下全部跑通。

然后把它放进 AppContainer。

## 二、撞墙：宿主内的 spawn 卡死

宿主进程本身在 AppContainer 里能正常启动，也能读到 stdin、写出 stdout。但一旦它 `spawn` 一个带管道的子进程，两个进程就一起停住，`await` 永不返回。

原因不在我们的代码，而在 AppContainer 的隔离语义：它按命名管道做隔离，父子进程之间的管道创建会被同步阻塞。`child_process` 的实现恰好依赖这套机制。

可以绕，但每绕一层都更脆：先试了用 Node fd 包装匿名管道，`_open_osfhandle` 直接 `EBADF`；再试 koffi 异步 `ReadFile/WriteFile`，能读写，但子进程继承父端句柄导致 EOF 永远不出现。

结论是：不要把「创建子进程」这件事放进 AppContainer 里做。

## 三、改方案：宿主退化成执行器

最终落地的结构：

```text
托管服务进程 / 桌面主进程
  ├─ 探测模式（AppContainer → 低完整性 → 应用层）
  ├─ 准备 profile 与 ACL
  └─ CreateProcess（受限令牌）──匿名管道──> CLI / PowerShell
```

关键点：

- 启动进程的代码留在**沙箱外**的进程里，它只是给子进程换一个受限令牌；
- 管道用 `CreatePipe` 自建，父端 `SetHandleInformation(HANDLE_FLAG_INHERIT, 0)`，只让子端可继承；
- stdio 用 koffi 异步 `ReadFile/WriteFile` 读写，超时用 `WaitForSingleObject`；
- 沙箱模式下不再需要常驻宿主；`app_layer` 路径仍保留宿主进程，用于不支持的平台。

代价是「复用」变弱了：每次任务都要建一次进程。但对本地工具调用来说，进程启动开销远小于一次模型往返，换来的是确定的边界，值得。

## 四、协议并没有浪费

宿主协议（NDJSON、任务 id、stdout/stderr 分帧、permission 帧旁路、超时取消）在 `app_layer` 路径继续使用，同时也是 CLI 侧 `SandboxTaskRunner` 的契约：

```ts
interface SandboxTaskRunner {
  available(): boolean;
  run(request: SandboxRunRequest): Promise<SandboxRunOutcome>;
  status?(): SandboxStatus;
  shutdown(): Promise<void>;
}
```

core 只认这个接口，不知道底层是 AppContainer、低完整性还是普通 spawn；`@wbfm/sandbox` 才是实现。这样 core 不用反向依赖原生包，测试也能塞桩。

## 五、写下来的教训

1. **先做真机 PoC，再写架构图**。我们在协议和管理器上花的功夫没有浪费，但「常驻宿主」这个前提是错的，越早证伪越好；
2. **隔离边界在哪一层，决定了代码放在哪一层**。AppContainer 隔离的是进程创建，就必须把进程创建放在外面；
3. **降级要显式**。探测失败不是「自动退回普通执行」，而是状态里标出原因，交给策略决定拒绝还是让用户确认。

下一篇写具体的坑：环境块、句柄继承、祖先目录 `realpath`，以及为什么 AppContainer 里查不到别的进程名。
