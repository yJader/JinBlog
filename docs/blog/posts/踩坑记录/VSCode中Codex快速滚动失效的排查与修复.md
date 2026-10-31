---
date:
  created: 2026-10-31T06:27:35.263Z
  updated: 2026-10-31T06:27:35.263Z
title: VS Code 中 Codex 快速滚动失效的排查与修复
createTime: 2026/10/31 14:27:35
permalink: /blog/vscode-codex-wheel-fix/
categories:
  - 踩坑记录
comments: true
---

在 VS Code 集成终端里使用 Codex 时，无极滚轮快速滚动的效果一直不太对：慢慢滚能正常翻阅，快速拨动滚轮，界面却没有明显加速。想翻一段较长的对话，只能继续一圈圈滚。

排查后发现，快速滚动时浏览器收到的单次滚轮幅度已经明显增大，但在终端启用鼠标事件的处理路径中，这个幅度没有转换成相应数量的终端滚轮报告。临时拆分大幅度事件后，快速滚动恢复了。

随后使用 Custom CSS and JS Loader 持久加载补丁，并通过 chezmoi 分发脚本。这里记录采样、修复与部署过程。

<!-- more -->

## 1. 排查: 快速滚动失效的原因

最初需要区分两个方向：VS Code 的输入处理是否损失了滚动幅度，还是 Codex 收到事件后限制了滚动速度。直接提高应用的滚动倍率，会让慢速滚动一起变快，无法区分这两种情况。

因此先在 VS Code 的开发人员工具中采样浏览器收到的 `wheel` 事件。

### 1.1 从整个文档监听事件

打开「帮助 → 切换开发人员工具」，在 Console 中执行：

```js
window.__wheel = [];
window.__wheelHandler = e => window.__wheel.push({
  t: performance.now(),
  dy: e.deltaY,
  mode: e.deltaMode,
  target: e.target?.className
});
document.addEventListener('wheel', window.__wheelHandler, true);
```

最开始通过 `document.querySelector('.xterm-screen')` 找一个终端节点，采样结果一直是零。改成在 `document` 的捕获阶段监听后，成功取得了滚轮事件。采样时将鼠标放在目标终端内，每组滚动前清空数组：

```js
window.__wheel = [];
```

滚动后统计：

```js
({
  events: window.__wheel.length,
  totalDelta: window.__wheel.reduce((n, e) => n + Math.abs(e.dy), 0),
  maxDelta: Math.max(0, ...window.__wheel.map(e => Math.abs(e.dy))),
  targets: [...new Set(window.__wheel.map(e => String(e.target)))]
})
```

采样结束后移除监听器：

```js
document.removeEventListener('wheel', window.__wheelHandler, true);
```

> 采样代码在包含终端的 DevTools 执行上下文中运行。重新安装监听器前，先移除旧监听器。

### 1.2 事件数接近，单次幅度明显增大

两组实测数据如下，事件目标都是 `xterm-link-layer`：

| 指标 | 快速滚动 | 慢速滚动 |
| --- | ---: | ---: |
| 事件数量 | 327 | 359 |
| `deltaY` 绝对值之和 | 152574 | 9241 |
| 平均单次绝对幅度 | 466.6 | 25.7 |
| 最大单次绝对幅度 | 1176 | 85 |

这两组采样的事件数量接近，总幅度相差约 16.5 倍，平均单次幅度相差约 18.1 倍。快速滚动带来的变化，明显体现在每个事件携带的幅度上。

`deltaY` 还需要结合 `deltaMode` 理解：模式 `0` 表示像素，`1` 表示行，`2` 表示页。后面的补丁只处理像素模式。

### 1.3 滚动幅度在哪一步丢失？

VS Code 的集成终端使用 xterm.js。终端应用启用鼠标跟踪后，滚轮输入会转换成发往终端程序的鼠标报告，由应用决定如何滚动。

浏览器的 `WheelEvent` 可以携带较大的 `deltaY`；传统终端滚轮报告主要表达向上、向下等按钮动作，没有与浏览器像素幅度一一对应的字段。因此，转换端需要决定一次大幅度输入应该生成多少次报告。

xterm.js 的鼠标跟踪实现中，内部会先根据输入计算滚动行数，但生成鼠标报告的分支只用这个结果判断是否为零。结果非零时，根据 `deltaY` 的正负确定方向，并发送一次报告，没有按计算出的行数重复发送。[^1][^2]

于是，大幅度事件到达 xterm 后，只转换成一次终端滚轮报告。对按报告次数滚动的应用来说，快速拨动滚轮带来的额外幅度就丢失了。

这也解释了为什么仅调整应用内的滚动倍率不够：它可以放大每次收到报告后的滚动距离，却无法恢复上游没有传下来的幅度信息。

## 2. 修复: 用 `Custom CSS and JS Loader` 为 xterm 添加补丁

### 2.1 临时补丁：只拆分大幅度事件

补丁在事件进入 xterm 之前，把大幅度事件拆成多个小事件，并保留总 `deltaY`。

本次慢速采样的最大幅度为 `85`，因此选择 `120` 作为拆分阈值。小幅度事件继续走原来的路径，大幅度事件才增加报告次数。

```js
(() => {
    window.__stopWheelFix?.();
    const threshold = 120;
    const handler = e => {
        if (!e.isTrusted || e.deltaMode !== 0 || e.deltaX !== 0 ||
            e.ctrlKey || e.altKey || e.shiftKey ||
            Math.abs(e.deltaY) <= threshold ||
            !e.target.closest?.('.xterm.enable-mouse-events')) return;
        const count = Math.ceil(Math.abs(e.deltaY) / threshold);
        e.preventDefault();
        e.stopImmediatePropagation();
        for (let i = 0; i < count; i++) {
            e.target.dispatchEvent(new WheelEvent('wheel', {
                bubbles: true, cancelable: true, composed: true,
                clientX: e.clientX, clientY: e.clientY,
                screenX: e.screenX, screenY: e.screenY,
                deltaY: e.deltaY / count, deltaMode: 0
            }));
        }
    };
    document.addEventListener('wheel', handler, { capture: true, passive: false });
    window.__stopWheelFix = () => document.removeEventListener('wheel', handler, true);
    console.log('Wheel workaround enabled; undo: window.__stopWheelFix()');
})();
```

这段代码可以直接在 DevTools Console 中执行，也可以保存成后文使用的 `codex-wheel-fast-only.js`。

#### 2.1.1 为什么这样拆？

拆分数量为：

```js
Math.ceil(Math.abs(e.deltaY) / 120)
```

例如：

| 原始 `deltaY` | 补丁的处理 |
| ---: | --- |
| `85` | 原样通过 |
| `120` | 原样通过 |
| `121` | 拆成 2 个 `60.5` 的事件 |
| `1176` | 拆成 10 个 `117.6` 的事件 |
| `-1176` | 拆成 10 个 `-117.6` 的事件 |

补丁通过 `preventDefault()` 和 `stopImmediatePropagation()` 阻止原事件继续处理，然后在原目标上派发合成事件。合成事件的 `isTrusted` 为 `false`，会被补丁开头的条件跳过，避免反复拆分。

代码还限制了作用范围：

- 只处理启用鼠标事件的 `.xterm.enable-mouse-events` 终端。
- 只处理 `deltaMode === 0` 的纯垂直滚动。
- 按住 Ctrl、Alt 或 Shift 时保持原来的处理。
- 幅度绝对值不超过 `120` 时保持原样。

脚本开头先调用旧的清理函数，重复执行时会替换原有监听器；需要临时撤销时执行：

```js
window.__stopWheelFix();
```

应用补丁后，快速滚动恢复正常。

> `120` 是根据这次输入数据选取的经验阈值，可以根据鼠标的实际输入调整。补丁也会作用于其他启用鼠标跟踪的终端应用。

### 2.2 持久加载与多机部署

直接粘贴到 Console 的代码会在重载窗口后消失。使用 Custom CSS and JS Loader 可以持久加载本地脚本。本次使用的扩展版本是 `be5invis.vscode-custom-css@7.5.1`。

#### 2.2.1 在本机加载补丁

终端界面的滚轮事件在本机处理，因此脚本和加载插件都需要安装在运行 VS Code GUI 的电脑上。

先安装加载插件：

```sh
code --install-extension be5invis.vscode-custom-css
```

将前面的补丁保存到：

```text
~/.config/vscode/codex-wheel-fast-only.js
```

在本机用户 `settings.json` 中添加配置

```json
{
  "vscode_custom_css.imports": [
    "file://${userHome}/.config/vscode/codex-wheel-fast-only.js"
  ]
}
```

这里需要的是文件 URL。`${userHome}` 由加载插件展开，可以避免在配置里写死某台机器的用户名。[^3]

打开命令面板，首次执行 `Enable Custom CSS and JS`，再按提示重载窗口(`Developer: Reload Window`)。之后更新脚本或导入配置时，也要执行 `Reload Custom CSS and JS`，再重载窗口。

加载插件会读取脚本并把内容嵌入 VS Code 的 `workbench.html`。因此，仅修改磁盘上的 `.js` 文件不会立即更新已经嵌入的内容。[^3]

#### 2.2.2 同步扩展、配置与脚本

扩展和导入设置通过 VS Code Settings Sync 同步，脚本文件通过 chezmoi 分发。Settings Sync 不会同步导入路径指向的本地文件，因此每台机器上还需要部署脚本。[^4]

在 chezmoi 源目录中保存同一份脚本：

```text
~/.local/share/chezmoi/dot_config/vscode/codex-wheel-fast-only.js
```

提交并推送到 chezmoi 仓库后，其他机器更新源目录，再部署到本机目标位置：

```sh
chezmoi apply --parent-dirs ~/.config/vscode/codex-wheel-fast-only.js
```

各部分的同步方式如下：

| 内容 | 分发或同步方式 | 新机器上的处理 |
| --- | --- | --- |
| 加载插件 | VS Code Settings Sync 的扩展同步 | 安装到运行 VS Code 界面的本机 |
| `vscode_custom_css.imports` | Settings Sync 的设置同步 | 使用适合本机的路径，且未被排除同步 |
| `codex-wheel-fast-only.js` | chezmoi 仓库 | 更新源目录后应用到本机 |
| 对 `workbench.html` 的修改 | 每台机器本地执行插件命令 | 首次启用；VS Code 升级后重新注入 |

### 2.3 “Code 安装似乎损坏”是怎么回事？

启用插件后，VS Code 提示：

> Code 安装似乎损坏。请重新安装。

这次提示来自安装文件的完整性检查。Custom CSS and JS Loader 修改了 `workbench.html`，文件内容不再符合 VS Code 发布时记录的校验值；插件上游 README 也说明了这一现象。[^3]

### 2.4 升级后的补丁维护

加载插件修改的是 VS Code 安装文件。升级会替换这些文件，脚本的注入内容随之丢失，所以升级后要重新执行加载命令(`Reload Custom CSS and JS`, 然后 `Developer: Reload Window`)。[^3]

::: note 注: 只重载窗口，不会重新写入升级后丢失的补丁

*感觉是插件的缺陷, 后续使用可以考虑 fork 一份自己改改*
:::

## 参考

[^1]: [xterm.js：CoreBrowserTerminal 的鼠标事件绑定](https://github.com/xtermjs/xterm.js/blob/08829c7eb6279dda2a9e86df901353a1a89858ca/src/browser/CoreBrowserTerminal.ts)
[^2]: [xterm.js：MouseService 的滚轮处理与鼠标报告](https://github.com/xtermjs/xterm.js/blob/08829c7eb6279dda2a9e86df901353a1a89858ca/src/browser/services/MouseService.ts)
[^3]: [Custom CSS and JS Loader：使用说明](https://github.com/be5invis/vscode-custom-css)、[注入实现](https://github.com/be5invis/vscode-custom-css/blob/master/src/extension.js)
[^4]: [VS Code：Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync)
