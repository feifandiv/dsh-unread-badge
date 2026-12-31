# dsh-unread-badge

[![npm](https://img.shields.io/npm/v/@fanfan4589/dsh-unread-badge)](https://www.npmjs.com/package/@fanfan4589/dsh-unread-badge) [![license](https://img.shields.io/npm/l/@fanfan4589/dsh-unread-badge)](./LICENSE)

[English](./README.md) · 中文


给 DeepSeek Harness 补上「未读」和「任务在哪」这两件事：**Dock 图标上的数字角标** + **侧栏底部的任务总览**（几个在跑、几个卡住、几个完成，点开看明细并直达会话）+ **工作区标题行上的彩色点** + **侧栏收起后的悬浮球**（不用展开侧栏就能点回任务）+ **最近待过的 6 个会话**（历史，点开即移除，也可手动清）。

> 纯渲染层方案：不新增宿主路由或数据库。跨端任务读取宿主的 `sessionStatus` / `sessions.list` / `workspaces.list`，本机历史、补记和偏好存在浏览器本地。

![未读角标与任务总览示意：Dock 数字角标、侧栏底部任务行、工作区彩色点、折叠时的悬浮把手](https://raw.githubusercontent.com/feifandiv/dsh-unread-badge/main/docs/preview.png)

> 图为**示意界面（虚拟数据）**，不含任何真实工作区或会话。


> **定位｜克制的小功能补丁。** 只做这几件事，不改 DSH 主体：只占用官方预留的扩展席位（`sidebar.footer.action`、`settings.general.item`），不替换布局、不改内核行为、不碰其他插件的数据。升级 DSH 一般无需跟着改；关掉或卸载即回到官方状态。

## 它做什么

| 需求 | 实现 |
| --- | --- |
| 图标上的红色数字 = 需要你注意的会话数 | `navigator.setAppBadge(n)`：完成未读、出错或存在任意挂起交互（待回答、待审批、待确认计划等）的会话，每个只计一次；挂起交互持续计数，直到宿主清除 |
| 侧栏底部的任务总览 | `sidebar.footer.action` 席位常驻一行：`2 进行 · 1 卡住 · 3 完成`；点开按「卡住 / 失败 / 进行中 / 完成」分组列出会话，点任一行直达对应会话 |
| 侧栏收起后的悬浮球 | `shell.overlay` 席位上的一个左边缘小把手（只在侧栏收起时出现）：点开就是同一个任务面板，可以上下拖，位置记在本地 |
| 最近待过的 6 个会话 | 自动记下你最近真正打开过的 6 个会话（不管是从侧栏、从历史、还是从别处跳进去的），存在 `localStorage`，刷新不丢；点开一条就跳过去并移除，也能单独移除或一键清空 |
| 折叠工作区上的提醒点 | 每个 `data-row-key="workspace:<id>"` 标题行右侧插一个 7px 圆点，按组内状态取色 |
| 声音提醒 | 不重复造：与 `dsh-notify-me` / `dsh-plugin-notify-sounds` 共存，本插件**不出声**，避免双响 |

颜色优先级（同一行只显示优先级最高的一个点）：

| 颜色 | 含义 |
| --- | --- |
| 🔴 红 | 组内有会话**出错**（`api-session/error`） |
| 🟢 绿 | 组内有**完成之后还没打开过**的回复 |
| 🔵 蓝（呼吸） | 组内有会话**正在运行**（可在设置里关掉） |

未读以宿主 `completionUnread` 为准。插件另记本机收到的失败事件，打开会话或开始新一轮运行时清掉。

**任务面板和提醒分开计算。** 从 0.4.2 起，手机与电脑连接同一台运行中的 DSH 宿主时，打开侧栏底部「任务」或悬浮球即可查看：

- **任务总览**：宿主列表和工作区归属都已确认的会话，按宿主状态进入卡住、失败、进行中或完成。电脑稍后上线也能看到已有的完成未读，不必先在电脑点开。摘要时间、残留错误或单独的运行结束都不当作未读。
- **全部未读**：只列宿主阅读同步就绪后明确标为未读的会话，包括手动标记、未读失败，以及宿主明确为非空的未分组会话。运行中或等待处理本身不算未读。本机「刚跑完」补记不会混入。另一端读掉后，该会话随宿主状态退出此视角。
- **本机历史**：只记录当前浏览器真正打开过的最近六个会话。查看列表不会写入历史，清空历史也不会把会话标为已读。

**Dock 与工作区圆点**仍按本机访问记录和下面的自动完成例外计算；跨端面板新增的行不会自动增加角标或绿点。两边的数量可以不同。

定时任务等自动工作有一条窄例外，因为 DSH 0.3.0-rc.5 没有 scheduler `origin`（`SessionOrigin` 只有 `subagent | side | rewind`）。宿主阅读流 ready 后，未访问会话必须先被观测到 `completionUnread=false`，随后进入「空闲、无 pending、非失败且 `completionUnread=true`」，插件才只把这条新的 Host 完成未读放进「完成」、Dock 和工作区 unread。启动或阅读流重连后的首份快照只建立基线，因此历史未读和 AI Hub 纯状态变化不能制造幻影；`updatedAt` 本身永远不算证据。

自动提醒的证据只存内存。刷新或重连不会把已有未读当成新提醒；任务面板仍可显示宿主确认的未读。宿主重启会清掉 DSH 的内存阅读记录。

宿主会把**正在主视图显示**的那个会话的 `completionUnread` 清掉，所以"你正看着它跑完"的会话会丢掉完成态、直接掉进历史。为此插件自己补一份「刚跑完」，但不再只凭 busy→idle：必须先实际观测 `running`，非查看态由宿主 `completionUnread` 证实；主视图补记则要求本轮运行确实被看过，并具备访问后新 prompt 的时间证据，或「已经在运行、用户才打开」的连续观测。`updatedAt` 在 DSH 0.3.0-rc.5 是毫秒数，取 `max(createdAt, lastPromptAt)`，AI Hub 发 prompt 也会推进，所以它**不是**非查看态的独立完成证据。

补记存在 `localStorage`（0.3.2 起为 `dsh-unread-badge:finished:v2`，超过 7 天启动时丢弃；旧 key 不迁移，避免带上 0.3.1 幻影），**只喂给「完成」组**，本身不会给 Dock 加数字。Dock 另外统计 Host 完成未读、失败和任意 `pendingInteraction != null`，同一会话只计一次。这条补记在下次真正打开/切回它时清（看 `retainedBy.mainView > 0` 的跃迁，所以正看着跑完的会话要等你离开再回来才清），也会在它重新开跑、报错、被删除或归档时清掉。

子代理（subagent）会话默认不计入——它们是主对话那一轮的步骤，不是你要做的事；归档会话同样不计入。

## 侧栏任务总览

侧栏最底部（设置上方）常驻一行，和 DSH 自己的「自动化任务」占同一个席位：

```
● 任务                              2 进行 · 1 卡住 · 3 完成
```

点开后向上弹出一个 320px 的浮层，四组按优先级排列：

```
任务总览                          全部未读 3
  卡住 1
    ◐ 修复登录态过期        等你审批 · dsh-unread-badge   3 分钟
  进行中 2
    ● 重构插件面板           dsh-unread-badge            12 分钟
    ● 校对逐字稿             文案项目                     4 分钟
  完成 3
    ✓ 生成周报               日常                         8 分钟
  本机历史                                     清空
    ○ 看完的周报             日常                         刚刚
```

| 分组 | 判定 | 颜色 |
| --- | --- | --- |
| **卡住** | `pendingInteraction`：审批 / 计划确认 / 提问，全算卡住 | 琥珀 |
| **失败** | 本机失败事件，或宿主确认的未读失败（`completionFailed`） | 红 |
| **进行中** | 正在跑，且没有在等你 | 蓝（呼吸） |
| **完成** | 跑完且**之后还没打开过**（`completionUnread`，或插件自己记的「刚跑完」）；打开后转进历史 | 绿 |
| **本机历史** | 最近真正待过的 6 个会话；只显示当前不在这四组里的，避免重复 | 中性空心圈 |

- 点任一行 → `uiWorkspace.openSession(id)` 进对应会话，浮层自动关闭；点外面或按 `Esc` 也关。
- 每行显示：状态点、会话标题（超长省略）、卡住原因与工作区名、相对时间（跑了/等了多久）。
- 已访问会话的自定义交互沿用原规则；跨端首次显示的未知交互标为「等待处理」。等待本身不增加工作区 `unread`。
- **历史**：点某一行会跳过去，**并把这一条从历史移除**；每行右侧的 `×` 一直可见，点它只移除这一条；分组标题右侧的「清空」一次清掉全部。移除或清空后不会立刻把当前会话又写回来，等你切到别的会话才重新开始记。
- 侧栏收成 56px 图标条时只剩图标和「需要你的条数」（卡住 + 失败 + 完成）。
- 总览每组最多列 30 条；「全部未读」可查看所有符合条件的会话。

## 侧栏收起后：悬浮球

侧栏一收起来，任务行就跟着没了，只能先把侧栏展开才能点任务。悬浮球补的就是这一段：

- 注册在 `shell.overlay`（横跨整个窗口、在每一列之上的那层浮层），所以**不受侧栏宽度和 `overflow` 影响**，侧栏完全藏起来时它还在；
- 只在侧栏收起时出现，侧栏展开后自动让位给底部那行，不会重复；
- 停在窗口左边缘、垂直居中，**可以上下拖**，松手即记住位置（`dsh-unread-badge:float-top`）；
- 按钮上显示「需要你」的条数（卡住 + 失败 + 完成），左侧色条按最高优先级取色；
- 点一下展开的仍是同一个任务面板（含历史），点任一行直达会话；
- 侧栏是 Windows 那种 56px 图标条时，它会自动让开竖条，停在竖条右侧。

## 历史：最近待过的 6 个会话

「点开一个完成的会话 → 看了一眼 → 去忙别的 → 回来忘了刚才在哪」这条路径，用历史兜住：

- 判定不靠「点了哪一行」，而是看宿主的 `retainedBy.mainView > 0`（当前主视图显示的那个会话）。所以在哪进的都算：侧栏点进来的、从历史点回去的、新建的；
- **只留 6 条**，按最近一次待过的时间排序；会话被删掉或归档时，对应历史自动清掉；
- 已经在「卡住 / 失败 / 进行中 / 完成」里出现的会话不会在历史里重复列一遍；
- 存在 `localStorage`（`dsh-unread-badge:history`），刷新、重启都不丢；
- 点开一条 = 跳过去 + 从历史移除；每条也可单独移除（`×` 常驻）或「清空」；设置里还能整组关掉。

## 数据从哪来

```
uiSession.sessionStatus      Map<sessionId, {running, pendingInteraction, completionUnread, completionFailed}>
                             + readingReady（Host 阅读基线是否已到达）
sessions.list                { ids, byId }  → retainedBy.mainView / origin / running / updatedAt（毫秒）
uiWorkspace.workspaces.list  { items: [{ workspaceId, sessionIds }] }  → 会话挂在哪个工作区
remote.$on('api-session/error')  (sessionId, message)                  → 失败
retainedBy.mainView > 0      → 当前主视图显示的那个会话，历史就靠它判定
data-sidebar-scrollport / data-sidebar-toggle  → 侧栏展开还是收起（悬浮球用）
```

读取 `ctx.uiSession.sessionStatus` 需要两层注入：Cordis `inject` 含 `uiSession.sessionStatus`，`package.json` 的 `dsh.client.inject` 含 `@deepseek-ai/dsh-client-ui-session-status`（DSH 0.2.2-rc.2 起）。

侧栏没有「工作区标题行」的插槽（`sidebar.*` 里只有会话行那一组），所以圆点是 **DOM 补丁**：靠 `data-row-key` 和 `row.lastElementChild` 定位，插在 hover 动作按钮之前。DSH 改这两个结构时点会消失，但不会报错、不影响任何原生功能。

## 安装

DSH 桌面版 → 左侧栏 **插件** → 添加插件 → 填本地仓库的绝对路径，或使用 npm 包：

```
@fanfan4589/dsh-unread-badge
```

从 0.4.1 升级到 0.4.2 后刷新窗口（**⌘R**）即可。早于 0.3.2 的版本还需完全退出并重开 DSH 以加载状态服务。

## 设置

**设置 → 通用 → 未读提醒**：

- **侧栏任务总览**：底部那一行的总开关；
- **侧栏收起时的悬浮球**：左边缘悬浮把手的总开关；
- **Dock 数字角标**：总开关；
- **工作区提醒点**：总开关；
- **历史（最近 6 个会话）**：历史分组的开关；关掉后不再记录，已有记录保留；
- **也在运行的会话上显示蓝点**：关掉后只提示未读与出错。

偏好存在 `localStorage` 的 `dsh-unread-badge:prefs`。

## 自检

DevTools（⌘⌥I）控制台：

```js
__dshUnreadBadge.state()
// { badgeCount, badgeSupported, badgeError, statusError, dock, dots, running, panel, float, history, recent, finished, current, errors, workspaces }
__dshUnreadBadge.tasks()     // 面板快照：{ counts, groups, total, allUnread, statusError }
__dshUnreadBadge.refresh()   // 立刻重算一次
__dshUnreadBadge.state().recent   // 历史里的 [{ id, at }]，最前面是最近待过的
__dshUnreadBadge.state().finished // 插件记的「刚跑完」[{ id, at }]
__dshUnreadBadge.openRecent('id') // 点历史行的效果：跳过去 + 移除
__dshUnreadBadge.forget('id')     // 移除一条历史
__dshUnreadBadge.clearHistory()   // 清空历史
```

- `badgeSupported: false` 表示当前渲染层没有 `navigator.setAppBadge`（例如网页版没安装成 PWA）——角标不可用，圆点照常。
- `badgeError` 是最近一次 Dock Promise 写入失败；失败会在下一轮重算重试，成功后清空。
- `statusError` 记录状态服务读取/订阅失败；同一问题也会显示在「设置 → 通用 → 未读提醒」和任务面板顶部。每个失败阶段只 `console.warn` 一次，随后自动重试（包括重新订阅），恢复后提示清除。
- `workspaces` 里能看到每个工作区当前的 `{unread, error, running}` 计数。

## 已知边界

- **Dock 角标只在桌面版可用**：Web 版要走 Chrome 把 DSH 安装成 PWA 才有归属，浏览器标签页不显示。
- **不处理系统通知权限**：角标不走通知通道，不需要授权。
- **圆点是 DOM 补丁**：DSH 大版本改侧栏结构时可能需要跟着改选择器（`data-row-key` 前缀 / 行尾动作按钮）。
- 侧栏收成 56px 图标条时工作区标题行本身不渲染，圆点也自然跟着隐藏。
- **任务浮层是手算锚点**：侧栏会裁 `overflow`，所以浮层用 `position: fixed` 贴着触发行往上弹，窗口缩放/滚动时重新量一次。极窄窗口下会贴边并收窄到 240px。
- **悬浮球靠 DOM 记号判断侧栏形态**：`[data-sidebar-scrollport]`（展开）与 `[data-sidebar-toggle]` 量出的竖条宽度。DSH 改侧栏结构时这里要跟着改选择器；判不出来时会当作展开态，悬浮球不出现，其余功能不受影响。
- **历史是本地记录**：存在 `localStorage`，换浏览器/清缓存会丢；只记会话 id 与「最后待过的时间」，标题永远从宿主实况取。
- **「刚跑完」这条补记也是本地记录**：存在 `localStorage`（`dsh-unread-badge:finished:v2`），超过 7 天启动时丢弃；清缓存只会丢掉这一层额外的完成态，宿主自己的未读信号照常。访问门槛的证据同样只在本机最近历史与本次运行内保存。
- **跨端范围**：面向连接同一宿主的官方 DSH 客户端，依赖宿主返回的会话、工作区与阅读状态。手机端已自动确认已读的结果不会重新变成未读。不同宿主之间不互通，不保证每款第三方手机端都适配。
- **状态传输故障会明确提示**：`statusError` 存在时提醒事实可能不完整，插件不会把读取失败静默当成「没有未读」。恢复会自动进行；如果 DSH 自己的阅读流持续不可用，仍可能需要刷新页面。
- **相对时间每分钟刷新一次**；会话标题取 `title` → `displayTitle` → 目录名 → 会话 id。

## 来源与致谢

本插件是独立实现：`client.js` 里没有从其它插件复制来的代码。设计上参考了生态里两件同方向的作品，都读过它们的源码来确认宿主 API 的用法：

- **dsh-plugin-desktop-notify**（MIT，© chendaleiQ）：Dock 角标走渲染层 `navigator.setAppBadge()` 这条路、以及「未读 = 完成未读 + 失败」的事实模型，是从它这里学到并验证的。
- **dsh-notify-me**（MIT，© chromoany）：如何安全地从 `uiSession.sessionStatus` / `sessions.list` 读宿主状态、`inject` 的写法，参考了它的实现。
- **外部 PR #1**（ryanmovie）：参考了 `warnSessionStatusOnce` 与 pending 计数的思路；当前实现按 0.3.2 的访问门槛重新设计，并补上 `readingReady` 基线、本地化可见健康提示与自动恢复。

上述参考插件都是 MIT，即便有片段级借鉴也允许使用与再分发；这里按开源习惯在致谢里点名。本插件本身以 **MIT** 发布，见 [`LICENSE`](./LICENSE)。

## 开发

```sh
node --check client.js
node --test test/smoke.mjs # 离线冒烟：宿主桩 + Dock/pending 去重 + 自动完成 + 反幻影 + 状态故障恢复
```

`client.js` 是浏览器可直接加载的模块（`window.__ModuleLoader__.load`），改完刷新页面即生效，没有构建步骤。`index.js` 只是让 bundle 行可解析的空 Host 半边。
