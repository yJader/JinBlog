---
date:
  created: 2026-12-21T06:25:00.000Z
  updated: 2026-12-21T06:25:00.000Z
title: mini-trellis 实测：给 Coding Agent 加上跨会话检索，到底省不省 Token？
createTime: 2026/12/21 14:25:00
permalink: /blog/mini-trellis-evaluation/
categories:
  - Agent
comments: true
---

## TL;DR

- **结论**：值得按需轻量接入 `mini-trellis` CLI（尤其是跨会话历史检索），但不必急于做完整的 `init` 和 Hook 托管。
- **实测表现**（`mini-trellis@0.4.7`，3 类真实检索任务 × 2 个模型 × 开关对照，共 24 次独立运行）：
  - **DSH（`deepseek-v4.1-flash-1017`）**：平均总 token 下降 **59.9%**（未缓存输入＋输出下降 **31.5%**），平均耗时下降 **26.5%**。
  - **Sol（`gpt-6.2-sol`）**：平均总 token 下降 **22.2%**（未缓存输入＋输出下降 **14.2%**），平均耗时增加 **7.3%**。
- **收益高度依赖任务类型**：查服务文档、找历史结案结论时收益明显；但需要回查原始工具输出的复杂追溯题，开启后反而可能因为“先召回再翻原始 JSONL”多出往返，导致 token 和耗时双双上涨。
- **两个必须提前处理的接入坑**：`0.4.7` 默认只扫描固定入口加一层相对链接，多层目录仓库会静默漏掉一半以上文档；Codex 适配器只读 `.jsonl`，会跳过已压缩的 `.jsonl.zst` 历史归档。

<!-- more -->

> 本文由 Gemini Neon 与 Gemini Helium 协作整理（前期调研与对照实验基于 Codex / `gpt-6.2-sol` 完成）。

## 1. 为什么要测 mini-trellis：跨会话检索的真实痛点

长期用 Codex、Antigravity（AGY）这类 Coding Agent 维护同一个仓库后，会反复遇到一类尴尬的问题：文档里只记了现状，没记当时的排查过程和决策背景；真想找回“上次为什么这么改”，聊天记录早就沉在几十个会话文件里了。

翻了一下自己近期的真实会话，这类需求其实出现得很频繁：

- **避免重复翻旧账**：12 月排查 201server 内存占用时，新会话从旧 `dmesg` 里翻出了 144 次 OOM 记录重查了一遍，其实那是 10 月初 [GDM 共享内存异常](/blog/shmem-diag/) 早已解决并写过博客的旧账；另外在跨天排查 [macOS WindowServer 内存膨胀](/blog/mac-qq-screenshot-windowserver/) 时，也遇到过需要回找先前排查脉络的情况。
- **追溯跨工具的设计讨论**：在 `vllm-omni` 开发中，需要找回之前在 AGY 里讨论 Dense/Paged KV 接口差异、决定拆出独立 RFC 的原始原因。当时试过用 `mini-trellis` 查历史会话，直接翻出了那几轮用户原话，省了不少手工翻记录的功夫。
- **升级前核对本地补丁**：Paseo 弹出更新提示时，需要确认升级会影响 App 还是本地 daemon，以及之前打过的本地补丁会不会被覆盖。

`Tiger-zzZ/mini-trellis` 正是瞄准这类场景的工具[^1]。它基于 `mindfold-ai/Trellis` fork 而来，采用 `AGPL-3.0-only` 许可，定位是面向 Coding Agent 的本地知识与历史会话检索 CLI。项目文档和本机对话都在本地读取，通过 `mem recall`、`mem search`、`mem context`、`mem extract` 几个子命令提供检索、展开上下文和导出能力[^2][^3]。

> 本文所有源码核对与基准测试均基于 2026 年 12 月 18 日的 npm 稳定版 `0.4.7`（当时 RC 分支 `0.5.0-rc.3` 正在试验 Plan/Task 跨会话接续，不在本次测评范围内）[^4]。

## 2. 对比 Agent 自己检索：增量到底在哪

看到这类工具，第一个疑问通常是：Agent 自己本来就会用 `rg`、文件读取和 Python，再套一层检索 CLI 到底值不值？

实际把两种方式放在一起对比，差别主要不在普通文档，而在历史会话处理上：

| 场景 | Agent 自己检索 | mini-trellis 的增量 |
| --- | --- | --- |
| 查服务位置、端口、部署说明 | 现有 README、索引页配合 `rg` 已经很顺手 | 较小 |
| 找“当时为什么这样决定” | 要自己定位会话文件、解析 JSONL、过滤系统提示和消息角色 | 统一搜索、原话定位与相邻上下文展开 |
| 同时查 Codex、AGY、Claude 等历史 | 需要针对不同工具的存储格式各写一套解析逻辑 | 复用内置多平台适配器[^5] |
| 控制读取体积 | Agent 自己处理截断和输出长度 | 内置摘录预算、来源引用与历史缺口告警[^2] |

在调研前期让 Codex 自己翻本地历史时，这个差距非常直观：原始 rollout JSONL 单文件动辄几 MB，里面混着大段系统指令、工具回执和压缩节点，直接 grep 很容易被噪音淹没或触发输出截断，最后还是得写临时 Python 脚本按 `cwd` 和角色过滤。`mini-trellis` 做的其实就是把这层重复的“管道活”封装成标准命令。

不过它的能力边界也很明确：

- **底层是词项匹配与打分，不是语义检索**[^6]。查询时仍然依赖原文措辞、标识符或路径；广义关键词容易命中大量旧记录，结论有没有被后续对话推翻，还是需要 Agent 展开上下文判断。
- **上游宣传的约 40% token 节省不能直接套用**。上游 README 里的基准对比对象是原版 Trellis，而不是“裸 Agent 直接用 `rg`/Python 检索”。想知道装了到底省不省 token，还是得自己做开关对照。

## 3. 接入前踩到的两个大坑

正式跑基准前，先在临时目录拉取 `mini-trellis-core@0.4.7` 对自己的运维文档库和本机 Codex 会话做了一次只读验证[^7]，结果立刻撞上两个直接影响可用性的问题。

### 3.1 默认文档发现遗漏过半，且没有任何告警

`0.4.7` 的文档发现逻辑把扫描入口写死在了源码里：根目录的 `README*` / `AGENTS.md` / `CLAUDE.md`、`docs/`、`doc/`、`.trellis/` 下的 `spec/` / `research/` / `workspace/`，再从这些入口文件向外展开**一层**相对 Markdown 链接[^8]。`.trellis/config.yaml` 中并没有自定义检索目录或 `include/glob` 配置项（`packages` 仅用于启动时筛选 spec 索引）[^9]。

对于带多层目录和二级索引的仓库，这个默认策略会悄无声息地漏掉大量文件。在我的文档仓库中，61 份已跟踪 Markdown 文件默认只发现了 **26 份**，而且返回的扫描告警为空——像 `services/texglot.md`、`services/hermes.md` 以及深层子目录里的每日工作记录全被跳过，因为它们都需要先经过一层索引页才能跳到正文。

解决思路是利用它已支持的“入口文件展开一层相对链接”机制，在 `.trellis/spec/project-documents.md` 中直接平铺链接到各正文文件：

```markdown
# 项目文档索引

- [Hermes](../../services/hermes.md)
- [TeXGlot](../../services/texglot.md)
- [每日工作记录](../../hosts/201server/notes/hermes-daily-worklog.md)
```

在临时副本中补上这份扁平索引后，文档发现率从 `26/61` 提升到了全覆盖（计入新增评估文档后为 `62/62`），之前漏掉的 TeXGlot 正文也能被 `recallMem` 正常命中。

> 这种做法有两个维护前提：一是链接扩展只走一层，新增正文时必须同步更新索引；二是源码里设有资源上限（200 次链接扩展、1000 文件、深度 8、5 秒扫描预算）[^8]，文档规模继续增长时需要重新核对覆盖率。

### 3.2 Codex 历史归档 `.jsonl.zst` 无法读取

第二个坑更隐蔽。筛选出属于当前工作区的 28 份真实 Codex 会话后发现，原始位置里只有 **3 份**是未压缩的 `.jsonl`，其余 **25 份**都已经被压缩归档成了 `.jsonl.zst`。

核对 `0.4.7` 的 Codex 适配器源码后确认，它只遍历 `.jsonl` 文件[^10]。在真实目录上直接跑枚举时，这 25 份归档记录完全不可见。如果不先等上游补齐压缩归档支持，或者自己维护一份受控的私有解压副本，历史检索就会漏掉绝大多数旧会话。

### 3.3 轻量 CLI 与完整初始化的边界

除了上述两个兼容问题，接入方式本身也有轻重之分：

- **普通 `mem` 检索不依赖项目初始化**：在未执行 `mini-trellis init` 的仓库里可以直接运行 `mem search / context / recall`。
- **完整初始化侵入性较强**：`mini-trellis init --codex` 会生成 `.trellis/`、`.agents/skills/`、Codex 集成配置与项目级 SessionStart Hook，并在 `AGENTS.md` 中写入托管区块[^11][^12]。如果仓库本身有严格的 `.gitignore` 白名单或目录检查，就需要单独适配。
- **卸载与隐私注意点**：卸载命令会删除整个 `.trellis/`（包括手写的规范与调研文档），升级或迁移前需要先备份[^13]；原始对话天然留在各自产生记录的机器本地，跨机器共享仍依赖提交进 Git 的 Markdown，而 `mem` 召回出的文本会随 Agent 上下文发往所配置的模型服务，运维仓库仍需注意凭据脱敏[^1][^3]。

## 4. 开关对照实测：不同模型上的 Token 与耗时表现

只读验证确认了机制与前置坑点后，我在 201server 上搭了一组控制变量实验，直接对比“关闭 mini-trellis（Agent 自行检索）”与“开启 mini-trellis（CLI 辅助检索）”在真实任务上的 token 消耗与端到端耗时。

### 4.1 实验设计与统计口径

测试矩阵为 **3 道题 × 2 个模型 × 开关两组 × 2 次重复 = 24 次独立运行**，核心设置如下：

| 项目 | 设置 |
| --- | --- |
| 固定资料快照 | 61 份仓库 Markdown + 28 份属于该项目的真实 Codex 会话（2026-11-25 至 2026-12-17，解压后约 60.7 MB）；排除实验当天会话避免答案回流 |
| 预处理前提 | 临时快照补全扁平 Markdown 链接索引（61 份正文全部可发现），并将 25 份 `.jsonl.zst` 解压到独立目录，确保开关两组面对完全一致的资料 |
| 关闭组（Off） | 允许 Agent 自由使用文件读取、`rg`、Python 自行定位证据 |
| 开启组（On） | 提供 `mini-trellis@0.4.7` 简短命令说明（附加说明本身计入 token），要求先调用检索，再按需回读原文件 |
| 模型与入口 | **DSH**：DSH headless（`deepseek-v4.1-flash-1017`）；**Sol**：Codex exec（`gpt-6.2-sol`）；思考档位均设为 `high` |
| 运行隔离 | 每次运行均为全新会话；同一模型内串行，按题目与轮次交替开关顺序；环境为 x86_64、Node 24.20.0、Python 3.12.3、Codex CLI 0.178.0、DSH 0.2.2-rc.5 |

三道题全部取自真实历史需求，且明确规定必须命中的核心事实与原始依据，防止出现“答漏了所以省 token”的假收益：

| 题目 | 任务类型 | 要求定位的核心事实 |
| --- | --- | --- |
| TeXGlot 维护入口 | 项目文档查找 | 运行主机、详细手册位置、新版查询完整命令、论文标题补丁及保留原因 |
| OOM 历史结案 | 历史结论召回 | 12 月 6 日原会话及 ID、用户要求删除结案日志以避免重复排查、已有博客地址及两条用户原话 |
| Paseo 升级与补丁追溯 | 复杂历史与工具输出追溯 | 12 月 15 日原会话及 ID、App 连带更新本地 daemon、两机横线补丁、当时保留补丁的源码与 PR 状态依据 |

> **Token 与耗时口径说明**：
> - **总 token** 为单次任务内所有模型请求的输入与输出累计值（包含缓存命中输入）。Codex 的 `turn.completed.usage` 中 `input_tokens` 已包含缓存输入、`reasoning_output_tokens` 属于输出细分；DSH 累加每轮 `step_end.usage`，因适配器将缓存输入另列，按 `inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens` 还原总量（全部运行还原值与 `totalTokens` 一致）。
> - **未缓存输入＋输出** 反映缓存命中之外的计数量；实际账单成本还取决于各模型的缓存与普通输入输出单价。
> - **耗时** 从 CLI 进程启动计至退出，包含推理、工具执行与网络等待。准备快照、解压归档与建索引属于一次性前置准备，不计入单次耗时。
> - 两个模型各自保留原生 Harness、系统提示与分词器，因此只做**同一模型内部的开关配对比较**，不做跨模型绝对值排名。

### 4.2 总体结果：省 Token，但不一定更快

人工逐项核对全部 24 份回答后，所有运行均准确找到了题目要求的核心事实与来源；开启组 12 次均实际调用了 `mini-trellis`，关闭组 12 次均由 Agent 自行检索。

![总体对照：单次任务平均总 Token 与耗时](./mini-trellis测评.assets/overall-token-time.svg)

![6 次累计 Token 构成：未缓存输入＋输出 vs 缓存命中输入](./mini-trellis测评.assets/overall-cache-breakdown.svg)

从总体看，两个模型开启 `mini-trellis` 后都省了 token，扣除缓存命中后的“未缓存输入＋输出”也分别下降了 **31.5%** 和 **14.2%**。但耗时表现出现分化：DSH 缩短了 **26.5%**，Sol 反而慢了 **7.3%**。原因在于 token 主要取决于每轮读入上下文的字符量，而端到端耗时还强依赖推理与工具调用的往返轮次——如果读入体积压下来了但交互轮次没少，或者简单题多出一步“先检索再复核”，速度就会持平甚至变慢，具体看下一节的逐题拆解。

### 4.3 逐题拆解：为什么有的题大赚，有的题反亏

![逐题对照：两次平均总 Token](./mini-trellis测评.assets/per-task-tokens.svg)

![逐题对照：两次平均端到端耗时](./mini-trellis测评.assets/per-task-time.svg)

<details>
<summary>展开查看全部 24 次正式运行明细</summary>

| 模型 | 题目 | 轮次 | 组别 | 总 token | 缓存命中输入 | 输出 token | 耗时（秒） |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| DSH | TeXGlot 维护入口 | 1 | 关 | 303,083 | 251,136 | 5,915 | 116.3 |
| DSH | TeXGlot 维护入口 | 1 | 开 | 188,468 | 121,088 | 7,505 | 120.0 |
| DSH | TeXGlot 维护入口 | 2 | 关 | 1,134,963 | 1,032,064 | 16,784 | 289.3 |
| DSH | TeXGlot 维护入口 | 2 | 开 | 104,232 | 86,272 | 3,127 | 59.9 |
| DSH | OOM 历史结案 | 1 | 关 | 325,260 | 226,304 | 6,366 | 106.1 |
| DSH | OOM 历史结案 | 1 | 开 | 79,214 | 14,976 | 1,762 | 25.0 |
| DSH | OOM 历史结案 | 2 | 关 | 564,827 | 466,560 | 14,076 | 162.8 |
| DSH | OOM 历史结案 | 2 | 开 | 78,861 | 54,528 | 1,492 | 26.8 |
| DSH | Paseo 升级与补丁追溯 | 1 | 关 | 272,707 | 212,224 | 4,421 | 53.6 |
| DSH | Paseo 升级与补丁追溯 | 1 | 开 | 282,984 | 188,480 | 6,679 | 128.8 |
| DSH | Paseo 升级与补丁追溯 | 2 | 关 | 290,533 | 240,000 | 4,687 | 55.4 |
| DSH | Paseo 升级与补丁追溯 | 2 | 开 | 425,329 | 376,320 | 11,044 | 215.5 |
| Sol | TeXGlot 维护入口 | 1 | 关 | 218,452 | 150,016 | 1,262 | 172.2 |
| Sol | TeXGlot 维护入口 | 1 | 开 | 102,380 | 67,840 | 483 | 60.0 |
| Sol | TeXGlot 维护入口 | 2 | 关 | 200,847 | 130,723 | 1,240 | 140.1 |
| Sol | TeXGlot 维护入口 | 2 | 开 | 167,082 | 100,864 | 1,091 | 140.1 |
| Sol | OOM 历史结案 | 1 | 关 | 129,724 | 87,168 | 968 | 42.0 |
| Sol | OOM 历史结案 | 1 | 开 | 189,430 | 120,960 | 979 | 97.7 |
| Sol | OOM 历史结案 | 2 | 关 | 166,656 | 42,278 | 1,134 | 61.0 |
| Sol | OOM 历史结案 | 2 | 开 | 195,148 | 93,056 | 2,158 | 128.4 |
| Sol | Paseo 升级与补丁追溯 | 1 | 关 | 835,295 | 662,272 | 3,043 | 149.4 |
| Sol | Paseo 升级与补丁追溯 | 1 | 开 | 545,124 | 360,832 | 2,746 | 200.8 |
| Sol | Paseo 升级与补丁追溯 | 2 | 关 | 531,213 | 417,507 | 3,819 | 150.0 |
| Sol | Paseo 升级与补丁追溯 | 2 | 开 | 420,197 | 367,483 | 3,458 | 140.1 |

</details>

逐题数据把“什么时候该用、什么时候反而添乱”暴露得很清楚：

- **定位明确、以人话和文档为主的题，收益最大**：DSH 在“OOM 历史结案”上直接靠 `mini-trellis` 命中用户纠正和博客入口，两次分别只花了 25.0 秒和 26.8 秒，总 token 砍掉 **82.2%**。在“TeXGlot 维护入口”题上，两个模型也同时拿到了 token 和耗时双降；尤其是 DSH 关闭组第 2 轮自己绕远路烧了 113 万 token、289 秒，开启后收敛到了 10 万 token、60 秒，说明给容易走弯路的模型一个直接的检索入口，能明显压低长尾失控风险。
- **耗时增加不是因为结果更全，而是回退原文件带来的额外往返与思考开销**：人工核对里这 3 组耗时变长的开关对比全部通过 5/5 核心事实检查，最终答复也并未系统性变长。真正拖慢速度的是“先调 `mini-trellis`，没拿到足够细的证据或行号，又回退到 `rg`/Python 翻原始 JSONL”：
  - **DSH · Paseo 升级与补丁追溯（`54.5s → 172.2s`，+216.0%）**：题目需要核对当时查过的源码与 PR 状态（落在历史工具输出里）。开启组先跑了 4～5 次 `mini-trellis mem`，又补了 6 次（r0）/ 5 次（r1）Python 解析原始 JSONL；r0 思考字符数从关闭组的 `5,712 / 4,462` 涨到 `10,808`（`53.6s → 128.8s`），r1 工具调用从 12 次涨到 21 次、思考字符数飙到 `23,202`（`55.4s → 215.5s`）。
  - **Sol · Paseo 升级与补丁追溯（`149.7s → 170.4s`，+13.8%，总 token −29.4%）**：两组用 Python 解析原始 JSONL 的次数完全一致（都是 4 次）。开启组先靠 `mini-trellis` 精准锁定会话 `01a2784e`，把工具输出总字符从 `459k～1,011k` 压到 `210k～253k` 从而省下 token，但额外多跑了 3 次 `mini-trellis mem` 调用，使 r0 耗时拉长到 `200.8s`（r1 为 `140.1s`）。
  - **Sol · OOM 历史结案（`51.5s → 113.0s`，+119.4%）**：题目本身已给出明确原话关键词，关闭组直接 `rg` 用 3 条命令（2 轮工具调用）就能收工。开启组 r0 其实已从 `mem context` 拿到两条完整用户原话与博客地址，但为核对原始 JSONL 行号又翻了一遍原文件（共 5 条命令）；r1 的 `--around 2` 窗口停在 turn 11，随后多试了两次受多词 AND 限制的 `mem search` 和一次 `mem extract`，最后仍回退 `rg` 查原文件（共 7 条命令，推理 token 从 `182 / 617` 涨到 `1,331`）。

> **为什么会回退到原始 JSONL？这是有意的设计取舍，而非偶然 bug。** 核对 `v0.4.7` 源码可以看到两处明确边界：`codex.ts` 只把 `message`（`user` / `assistant`）和 `agent_message` 信封收进对话轮次，`function_call` 仅用于提取 `task.py` 阶段标记，工具输出会被直接跳过，以防动辄数十万字符的命令输出撑爆上下文预算[^10]；`mem.ts` 的 `context`（含 `--json`）也只输出逻辑轮次号 `turn N`，不附带原始 JSONL 行号[^14]。此外，`mem context` / `mem extract` 均未提供包含工具输出的参数，因此一旦任务要求核对历史工具输出或追溯精确行号，回退原文件就是必然路径。

另需说明，原始运行日志未记录每步的毫秒级时间戳，因此无法精确拆分上游响应等待与 `mini-trellis` CLI 执行时间；但回退原文件、命令数增加和思考/输出字符上涨均在日志中直接可见。

### 4.4 实验边界

解读这组数据时，有三个前提需要放在一起看：

- **仅测了按需调用 CLI，未测完整 Hook 工作流**：没有引入 SessionStart Hook 的启动注入成本，也没有测试长期持续整理文档后的复利效应。
- **结果建立在补齐索引和解压归档之上**：如果没有提前加上 `.trellis/spec/project-documents.md` 并解压 `.jsonl.zst`，开箱即用的召回覆盖率会明显低于本次测试。
- **每题每组只有 2 次样本**：像 DSH 文档题关闭组两次耗时分别为 116.3 秒和 289.3 秒，模型路径与上游响应波动较大，更适合作为趋势判断和典型路径分析，而不是精确的性能基准。

## 5. 使用建议：什么场景值得装，怎么装更划算

把机制、踩坑和对照数据合起来看，我的选择很明确：**按需轻量用 CLI，不急着全量接入工作流**。

- **适合接入的情况**：
  - 长期用多个会话维护同一个项目，经常要回溯“上次怎么结案的”“当时为什么这么设计”；
  - 同时使用多种 Agent（比如 Codex + AGY），不想反复写一次性脚本去解析各自的会话存储格式；
  - 经常使用 DeepSeek Flash 这类在裸搜阶段容易多轮试探、上下文快速膨胀的模型，给它一个预算化的检索出口收益最直观。
- **不必强上的情况**：
  - 一次性短期仓库，或者目录扁平、靠 `rg` 两秒就能直达的小项目；
  - 本身就需要深度翻查历史工具完整输出的任务，直接解析原始会话往往更省往返。

如果决定先轻量试用，推荐的路径是全局安装稳定版 CLI，不执行 `init`，只在确实需要跨会话查历史时按需调用：

```bash
# 按关键词在当前项目的 Codex 历史中定位会话
mini-trellis mem search "diy 修复 paseo" --platform codex
mini-trellis mem search "防止以后重复排查" --platform codex

# 同时检索项目文档与本机历史（需先补齐文档索引并确保历史未仅存为 .jsonl.zst）
mini-trellis mem recall "Paseo 本地补丁" --source all --platform codex

# 拿到目标会话 ID 后，按需展开相邻上下文核对是否被后续推翻
mini-trellis mem context <session-id>
```

等高频查历史跑顺、确认 `.jsonl.zst` 读取和文档链接索引的维护成本可以接受后，再考虑是否需要把完整的 `.trellis/` 目录和 SessionStart Hook 接进项目，会稳妥得多。

[^1]: [Tiger-zzZ/mini-trellis README_CN](https://github.com/Tiger-zzZ/mini-trellis/blob/main/README_CN.md)
[^2]: [mini-trellis 检索与召回文档（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/docs/recall_CN.md)
[^3]: [mini-trellis 历史整理指南](https://github.com/Tiger-zzZ/mini-trellis/blob/main/docs/history_CN.md)
[^4]: [mini-trellis GitHub Releases](https://github.com/Tiger-zzZ/mini-trellis/releases)
[^5]: [mini-trellis 平台支持说明](https://github.com/Tiger-zzZ/mini-trellis/blob/main/docs/agents_CN.md)
[^6]: [mini-trellis 词项匹配与召回实现（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/core/src/mem/recall.ts)
[^7]: [mini-trellis 检索核心公开接口（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/core/src/mem/index.ts)
[^8]: [mini-trellis 文档发现与链接扩展实现（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/core/src/mem/docs.ts)
[^9]: [mini-trellis 配置说明（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/docs/configuration_CN.md)
[^10]: [mini-trellis Codex 适配器源码（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/core/src/mem/adapters/codex.ts)
[^11]: [mini-trellis 安装指南（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/docs/install_CN.md)
[^12]: [mini-trellis 初始化命令源码（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/cli/src/commands/init.ts)
[^13]: [mini-trellis 升级与卸载维护指南](https://github.com/Tiger-zzZ/mini-trellis/blob/main/docs/upgrade_CN.md)
[^14]: [mini-trellis CLI mem 命令实现（v0.4.7）](https://github.com/Tiger-zzZ/mini-trellis/blob/v0.4.7/packages/cli/src/commands/mem.ts)
