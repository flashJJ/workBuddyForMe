# AppContainer 落地的五个细节：管道、环境块与被拒绝的 realpath

上一篇讲了为什么把沙箱从「常驻宿主」改成「任务执行器」。这篇记录真正让边界站住的几个细节，都是真机上踩出来的。

## 一、管道：子端可继承，父端必须关掉继承

`CreateProcess` 之前先建管道，然后把子端句柄塞进 `STARTUPINFO`：

```text
CreatePipe(&read, &write, ...)
SetHandleInformation(parentEnd, HANDLE_FLAG_INHERIT, 0)
```

不设这一步，子进程会连父端句柄一起继承。表现是任务结束了、进程也没了，但读取端永远等不到 EOF——因为管道里始终有一个写端没关。

同样的错误会在每一层重复出现：宿主、子进程、孙进程。所以我们在创建管道时就把「谁能继承」写死。

## 二、环境块：错误 203 与排序

用 `CreateProcessW` 传自定义环境块时，第一次直接返回错误 203（`ERROR_ENVVAR_NOT_FOUND`）。原因是环境块必须是：

- 双 NUL 结尾；
- 按 key 排序；
- 带上系统必需项。

只带业务变量不够，`SystemRoot`、`USERPROFILE`、`LOCALAPPDATA`、`APPDATA`、`PATH` 缺一个，很多程序就起不来。最终实现固定注入这几项，再合并任务自己的变量，最后整体按 key 排序并补双 NUL。

```ts
const entries = Object.keys(env).sort().map((key) => `${key}=${env[key]}`);
const block = Buffer.from(`${entries.join('\0')}\0\0`, 'utf16le');
```

## 三、realpath：`EPERM lstat 'E:\'`

宿主脚本一开始放在仓库目录，AppContainer 启动 Node 时报：

```text
EPERM: operation not permitted, lstat 'E:\'
```

不是文件读不到，而是 Node 启动时会 `realpath` 主脚本，逐级向上解析。AppContainer 没有盘根的列目录权限，第一步就失败。

两个动作解决：

1. 把宿主脚本复制到**已授权的工作目录**再执行；
2. 加 `--preserve-symlinks-main`，避免启动阶段再做一次真实路径解析。

这条经验可以推广：受限令牌下，任何「向上找根」的隐式解析都可能失败，尽量让工作目录与资源目录重合。

## 四、ACL：授权根变了就同步

AppContainer 不是「启动时给一次权限就完事」。用户随时可能增删授权根，所以每次任务前同步一次：

- 新根：`icacls` 授予 profile SID 修改权限；
- 移除的根：撤销对应 ACE；
- 命令本身：授予只读执行，避免把整个目录放开。

同步失败不吞掉，写进状态里的 `lastError`，健康面板能直接看到。

## 五、看不见的进程名：一个必须说清的限制

窗口枚举在 AppContainer 里能用，UIA 也能用，但拿不到其他进程的名字——`window_list.processName` 恒为空。这是 AppContainer 的隔离结果，不是 bug。

我们没有绕过它（绕过就意味着放弃隔离），而是在运行详情里注明：沙箱模式下进程名不可用。**安全边界带来的功能退化，要写在明面上让用户知道，而不是悄悄降级。**

## 六、收口

- 越界写：真机上授权根内可写、外部 `writeFileSync` 抛错，测试用例 `[沙箱越界拒绝]` 已进 `pnpm selftest`；
- 降级：未确认时直接拒绝并写 `sandbox_denied`，确认后应用层执行并写 `sandbox_degraded`；
- 崩溃：宿主异常退出时任务失败、重启计数 +1，窗口内超限标记不可用。

这三点合起来才是「隔离」，只做其中一条，边界都是纸糊的。
