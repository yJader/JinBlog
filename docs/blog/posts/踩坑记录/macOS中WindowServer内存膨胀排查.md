---
date:
  created: 2026-12-05T10:10:00.000Z
  updated: 2026-12-05T10:10:00.000Z
title: macOS WindowServer 内存膨胀排查：定位到 QQ 截图
createTime: 2026/12/05 18:10:00
permalink: /blog/mac-qq-screenshot-windowserver/
categories:
  - 踩坑记录
comments: true
---

## TL;DR

- **现象**：macOS 上 `WindowServer` 的 `top MEM` 涨到 96 GiB（`CMPRS` 约 90 GiB），系统 swap 用到约 37 GiB。
- **原因**：使用 QQ（QQNT 7.0.2）截图后，三块屏幕对应的整屏 `IOSurface` 缓冲区未随截图界面关闭释放，每组约 85 MiB，且记在 `WindowServer` 的 footprint 名下（退出前日常使用已累积 40 组共 3.32 GiB）。
- **定位方法**：执行 `sudo footprint --unmapped --swapped --wired -p <WindowServer PID>` 查看 `Shared with ...` 段，可直接找到共享缓冲区的归属进程。
- **缓解方式**：退出并重开 QQ 即可立即释放已累积的内存；日常截图暂用系统自带或其他截图工具。

<!-- more -->

## 1. 现象与环境：WindowServer 涨到 96 GiB

2026 年 11 月 29 日 22:22（UTC+8）准备重启前，先采集了一轮现场数据。当时的软硬件环境如下：

::: note 机器与显示配置

| 项目 | 规格 |
| --- | --- |
| 硬件 | Apple M5（10 核 GPU），24 GiB 物理内存 |
| 系统 | macOS 27.0.1（26A434），已连续运行约 12 天 |
| 显示器 | 三屏：内置 Liquid Retina 主屏（2560 × 1664 Retina），另有两台 4K 75 Hz 外接屏（一横一竖，竖屏旋转 90°） |

:::

异常发生时的关键读数：

- `WindowServer`（PID 177）在两次 `top` 中均显示 `MEM 96G`、`CMPRS 90G`，而 `ps` 测得的 `RSS` 只有约 182–209 MiB。
- 系统物理内存已用约 23 GiB，内存压缩器约 9.3 GiB，swap 已用 36.7–37.3 GiB（总计 38 GiB）。

> `top` 的 `MEM`（进程 footprint）、`CMPRS`、`ps` 的 `RSS` 以及系统 swap 属于不同统计口径。XNU 会把进程已压缩匿名页的原始大小（`internal_compressed`）计入 footprint，这些压缩页既可能留在内存压缩器中，也可能被换出到 swap，因此各指标不能直接相加。[^1]

翻看 `/Library/Logs/DiagnosticReports/` 里的 macOS Jetsam 报告（按 16 KiB 页换算），能把最大的一段增长缩小到 11 月 24 日至 25 日之间：

| Jetsam 采样时间（UTC+8） | WindowServer footprint | 已压缩匿名页的原始大小 |
| --- | ---: | ---: |
| 11 月 23 日 17:08 | 4.08 GiB | 0.85 GiB |
| 11 月 24 日 17:23 | 13.89 GiB | 9.96 GiB |
| 11 月 25 日 19:13 | 94.94 GiB | 89.98 GiB |
| 11 月 29 日 17:26 | 95.79 GiB | 90.01 GiB |
| 11 月 30 日 17:46（重启后） | 2.03 GiB | 0.59 GiB |
| 12 月 1 日 18:46 | 2.63 GiB | 0.68 GiB |

11 月 24 日至 25 日之间，WindowServer footprint 暴涨了约 81 GiB，其中约 80 GiB 来自压缩前的匿名页量。11 月 29 日 22:25 重启后，WindowServer 回落到 1.3–1.4 GiB 左右，随后开始定时采样观察它如何重新涨起来。

## 2. 弯路：先怀疑显示休眠与光标报错

最开始把矛头指向了显示休眠、亮屏和外接屏重配置，原因主要有三条：

- 11 月 24 日 17:23 至 25 日 19:13 这段暴涨区间内，系统电源日志有 68 条 Sleep、72 条 Wake 和 64 条 DarkWake，且包含显示器熄屏与亮屏事件。
- 此前在 macOS 26.5.1 上也遇到过 WindowServer 涨到 8.6 GiB 的情况，当时日志里反复出现显示休眠通知和 `Cursor disabled: failed set_cursor_surface`。
- 本次重启前后，同一条光标错误依旧密集出现（重启前 12 分钟出现 101 条，重启后刚启动到 22:32 又出现 45 条），且当时并未运行早先怀疑过的 Thaw。

但随后几天的连续采样把这条假设推翻了。将每分钟的内存读数与 `pmset -g log` 的熄屏、亮屏事件逐一对照后，看到的是相反的规律：

1. **亮屏瞬间多为短时波动**。例如 12 月 1 日 19:22 亮屏时，WindowServer 从 2666 MiB 升至 3107 MiB，但很快回落到 2717 MiB；其余七次亮屏前后，最近读数变化只在 −107 至 +163 MiB 之间。
2. **持续亮屏、无电源事件时反而稳定上涨**。在完全没有熄屏或亮屏记录的连续使用时段里，WindowServer 中位数一路抬升：
   - 12 月 3 日 21:44 至次日 01:47：3331 MiB → 3935 MiB
   - 12 月 4 日 14:59 至 20:34：3821 MiB → 4261 MiB
   - 12 月 4 日 21:10 至次日 00:49：4326 MiB → 5424 MiB
3. **长时间熄屏期间纹丝不动**。12 月 5 日 00:53 熄屏后，01:00 至 14:20 的 46 个读数全部停在 5080–5081 MiB，全机 GPU 在用量中位数约 180 MiB。

另外，持续亮屏上涨期间，全机 GPU 在用量中位数并未跟着升高（甚至从 2003 MiB 降到了 1697 MiB）。普通用户权限下能用 Core Graphics 枚举出 741 个窗口，但 `kCGWindowMemoryUsage` 合计只报告约 1 MiB，完全解释不了几 GiB 的占用；而 `vmmap`、`footprint`、`sample` 在普通用户下都无权读取 WindowServer 的内存明细。

到这里方向已经清楚：增长发生在日常亮屏使用过程中，不是熄屏或唤醒事件本身触发的。要找出真正分配内存的客户端，必须用管理员权限看 WindowServer 的 `footprint` 归属。

## 3. 定位归属：3.32 GiB 的 QQ 共享 IOSurface

12 月 5 日下午，在管理员权限下对同一 WindowServer 进程（PID 177）采集带共享归属的 `footprint` 快照：

```sh
sudo /usr/bin/footprint --unmapped --swapped --wired -f bytes -p "$(pgrep -x WindowServer | head -1)"
```

结果非常直接：WindowServer 总 footprint 约 5.31 GiB，底部的进程共享段里，`Shared with QQ [637]` 单独占了 **120 个 IOSurface，合计 3,565,158,400 字节（3.32 GiB）**，全部位于 `Swapped` 列：

```text
Shared with QQ [637]:
      Dirty     (Swapped)         Clean   Reclaimable       (Wired)    Regions    Category
        ---           ---           ---           ---           ---        ---    ---
3565158400 B  3565158400 B           0 B           0 B           0 B        120    IOSurface
        ---           ---           ---           ---           ---        ---    ---
3565158400 B  3565158400 B           0 B           0 B           0 B        120    TOTAL
```

同期其他共享进程占用很小：AltTab 共享 23 个 IOSurface（约 23 MiB），SkyComputerUseService 约 0.39 MiB。

这里也能看出为什么之前一直没怀疑到 QQ：QQ 自身的 footprint 只有约 746 MiB，但 `vmmap -summary` 显示 QQ 进程映射了约 3.3 GiB 的 IOSurface 虚拟地址空间。这批共享缓冲区记在了 WindowServer 的 footprint 名下，所以在活动监视器或 `top` 里看到的是 WindowServer 不断膨胀，QQ 本身看起来很正常。

随后正常退出 QQ 再重新打开，在同一个 WindowServer 进程上做三点对照：

| 时间（UTC+8） | QQ 状态 | WindowServer footprint | QQ 共享项 |
| --- | --- | ---: | --- |
| 15:50:29 | 退出前（PID 637） | 5.46 GiB | 120 个 IOSurface，3.32 GiB |
| 15:50:59 | 已退出 | 1.91 GiB | 无 |
| 15:51:28 | 重开后（PID 9816） | 2.09 GiB | 8 个 CoreAnimation / CG Image 区域，约 4.8 MiB |

退出 QQ 后，WindowServer 立刻释放了 3.55 GiB，确认了这批累积内存的主要归属和释放条件。

## 4. 复现触发路径：QQ 截图关闭后未释放整屏缓冲区

接着看这 120 个 IOSurface 是怎么来的。统计退出前 QQ 进程的 IOSurface 区域大小，发现全部集中在三种页数，且各自恰好出现 40 次：1375 页、2025 页、2040 页。

把当前三块显示器的渲染像素尺寸代入计算（每像素 4 字节、行宽向上对齐到 256 字节、分配大小向上对齐到 16 KiB 页），结果与这三种页数完全吻合：

| 显示器 | 渲染像素尺寸 | 对齐后页数（16 KiB/页） | 单块大小（约） |
| --- | --- | ---: | ---: |
| 内置 Liquid Retina | 2940 × 1912 | 1375 | 21.5 MiB |
| 外接 4K 横屏 | 3840 × 2160 | 2025 | 31.6 MiB |
| 外接 4K 竖屏（旋转 90°） | 2160 × 3840 | 2040 | 31.9 MiB |

三块屏幕各一块整屏缓冲，组成一组共 5440 页（约 85 MiB）；40 组正好是 3,565,158,400 字节（3.32 GiB）。

当时运行的 QQ 应用包外壳标记为 6.9.56（build 36301），实际加载了更新目录中的 QQNT 7.0.2（build 53644），进程内包含 `ScreenCaptureAgent`、`LongCaptureFramework` 和 `JTRecordSDK` 等模块。由于每次分配都是三块屏幕的整屏图像，直接从日常的 QQ 截图入口做复现：

1. 16:09:45 截图前，重开后的 QQ（PID 9816）里上述三种尺寸的 IOSurface 计数均为 `0`。
2. 16:09:48 调出 QQ 截图并取消选区后，三种尺寸计数各变为 `1`。
3. 继续操作几次截图并取消：16:10:09 快照中出现 2 组（170 MiB）；16:10:36 三种尺寸各增至 4 个，16:11:02 快照确认 4 组共 340 MiB。
4. 切回 VS Code、截图界面关闭后，这 12 个缓冲区依然留在 QQ 与 WindowServer 的共享项里，没有随界面关闭释放。

由此可以确认：QQ 截图在界面关闭后仍会持有整屏 IOSurface 缓冲区（即便只是调出截图后直接取消，同样会残留）。接了多块高分屏时，每组约 85 MiB，长期不退出 QQ 反复截图，共享缓冲区就会在 WindowServer 名下越积越多，压缩后撑爆 footprint 和系统 swap。

> 本次受控复现只测了调出截图并取消的路径，不过退出前日常使用累积的 40 组缓冲区具有完全一致的尺寸与构成；完成或取消截图是否每次都固定残留一组，以及 QQ 内部具体哪段代码没有释放引用，目前尚未进一步验证。

## 5. 外部同类案例与修复状态

查了一下公开讨论，类似现象并不是孤例：

- 2026 年 9 月有文章转述用户在使用 QQ 截图后，WindowServer 内存从约 300 MB 涨至超过 2 GB；不过原文没有附版本和缓冲区明细，无法确认是否完全同一路径。[^2]
- 更早的 2017 年，V2EX 上也有旧版 `QQ jietu plugin` 占用 3.45 GB 的反馈。[^3]
- 开源截图工具 Capso 曾复现过几乎一致的问题：每次截图会为每块显示器留下一块整屏 IOSurface，无论按 Esc 取消还是完成截图都会累积，退出应用后才释放。维护者最终确认是截图图像被多保留了一次引用，修复后连续操作的内存占用恢复稳定。[^4][^5]

截至 2026 年 12 月 5 日，QQ 官网和 Mac App Store 的公开更新日志都没有提及这个问题（12 月 2 日发布的 7.0.5 仅写了「修复了一些已知问题」）。[^6][^7]

## 6. 临时缓解与排查小结

在 QQ 修复之前，处理起来比较简单：

- 需要释放已经累积的内存时，直接完全退出再重开 QQ，WindowServer 名下的共享 IOSurface 会随之释放。
- 日常截图暂时改用 macOS 自带截图或其他不会残留缓冲区的工具。

回头看这次排查，有两个经验值得记下来：

- 在 macOS 上遇到 WindowServer 内存异常上涨，与其先对着系统日志里的光标报错和休眠记录猜原因，不如尽早用 `sudo footprint --unmapped --swapped --wired -p <WindowServer PID>` 看一眼 `Shared with ...`，能直接定位到真正的客户端进程。
- 共享图形缓冲区记在 WindowServer 名下，客户端自己的 footprint 看起来可能很小；多屏高分辨率环境下，按显示器渲染像素反算 IOSurface 页数，能很快把缓冲区和具体图形功能对应起来。

[^1]: [XNU 内存记账定义（osfmk/kern/task.c）](https://github.com/apple-oss-distributions/xnu/blob/main/osfmk/kern/task.c)
[^2]: [公开文章：QQ 截图与 WindowServer 内存上涨](https://aishare.jizhiku.net/archives/58051)
[^3]: [V2EX：旧版 QQ 截图插件占用过高](https://www.v2ex.com/t/398065)
[^4]: [Capso Issue #350：截图后 IOSurface 缓冲区累积](https://github.com/lzhgus/Capso/issues/350)
[^5]: [Capso PR #352：修复截图图像多保留一次引用](https://github.com/lzhgus/Capso/pull/352)
[^6]: [QQ macOS 官网更新日志](https://im.qq.com/index/#/log?platform=macos)
[^7]: [QQ - Mac App Store](https://apps.apple.com/cn/app/qq/id451108668)
