# 提示词 3 / 3：搜索页面

在提示词 1 和 2 做完的同一个文件夹里，把下面的内容交给 Claude Code。

---

这个文件夹里已经有两样东西：

- **后端**：`server.mjs`、`hunt.mjs`、`install.mjs`。它去 GitHub 上找星数高的开源 agent skill，并能把一个 skill 安装到 `~/.claude/skills`。接口说明在 `API.md`。
- **毛球**：`loom.js`，一只会伸触手的粉色毛球，演示页是 `loom-demo.html`，设计 token 在 `tokens.css`。

动手前先读 `API.md`、`loom.js` 开头的接口部分和 `loom-demo.html`，并把服务跑起来看一眼演示页。

这一步做最后一块：**`hunt.html`，把两者接起来的页面**。我输入想要什么样的 skill，毛球伸触手去找，把结果一张张带回来放进列表，我可以收藏，也可以一键安装。

最重要的一点：**毛球的每个动作都对应一件真实发生的事**。它每伸一次触手是一次真的 GitHub 请求，每带回一张卡片是一个真实存在的 repo。页面上的每个变化都要通过 `loom.reach` 的 `onTouch` 发生，也就是触手碰到的那一刻才变。

约束：

- 单个 `hunt.html`，内联 CSS 和 JS，不用框架和依赖。毛球用 `import { createLoom } from './loom.js'`。
- 不要改 `loom.js` 和后端的行为。发现它们有 bug 可以修，但要告诉我改了什么。如果觉得接口不够用，先停下来问我。
- 颜色、间距、字号全部用 `tokens.css` 里的变量，樱花粉的覆盖值照抄 `loom-demo.html`。浅粉只用于装饰，要读的字和主按钮用 `--accent-700`（浅色）或 `--accent-300/400`（深色）。
- 这是一个高密度的工具界面：正文 14px 左右，面板之间 12px 间隙，页面底色 `--surface-sunken`，面板是白色圆角卡片加很轻的阴影。不要渐变背景，不要毛玻璃，不要 emoji 图标。面板小标题用等宽字体、大写、字距 0.12em、灰色。

界面上的文字和代码注释全部用英文。先读完整份说明再动手，做完后按最后的清单自己逐条验证。

## 一、页面布局

桌面端（宽度 ≥ 960px）整页正好一屏高（`100vh`，最小 640px），不出现页面级滚动条，占满整个屏幕宽度。CSS grid 三行三列：

```
"head head head"
"ask  ask  ask"
"src  den  res"
列宽：minmax(0,.8fr)  minmax(0,1fr)  minmax(0,1.5fr)
```

窄屏（< 960px）改成单列，顺序是 head、ask、den、src、res，页面正常滚动。任何宽度下都不能有横向滚动条。

**head（顶栏）**，从左到右：
- 品牌：一个 24px 的粉色圆点，上面用伪元素画两只竖长的深色小眼睛；旁边是标题 `Loom` 和副标题 `Skill hunt · open-source agent skills on GitHub`。
- 状态胶囊（`role="status"`）：浅粉底、深粉字、全圆角，显示当前在做什么。超长截断。
- 弹性空白。
- 右对齐的大数字：`23 skills found`（数字 2xl 粗体，等宽数字），下面一行小字 `117 repos looked at`，用了缓存时后面加 ` · from the last hour`。还没搜过时数字显示 `–`，小字是 `Loom has not looked yet`。
- 按钮组：`Sleep`（按下后变 `Wake`）、`Dark`/`Light` 切换。

**ask（搜索区）**：
- 一个表单：大输入框（placeholder `What kind of skill? Try: video, pdf, pixel art`，`type="search"`，最多 80 字，有一个视觉隐藏的 label）和主按钮 `Hunt`（搜索中显示 `Hunting…`）。
- 下面一排胶囊按钮，前面有小字 `Or pick one`：Most starred（搜空字符串）、Video、PDF、Slides、Design、Pixel art、Browser、Writing、Data（搜 `data analysis`）、Testing、Research。当前选中的那个 `aria-pressed="true"`，浅粉底深粉字。

**src（左列，四个等高的小面板）**，每个面板有标题、右上角状态标签、一个大数字、一行说明：
1. `Topics`：`Repos tagged claude-skills, agent-skills or claude-code-skills.`
2. `Keywords`：`Repo names, descriptions and READMEs that mention your words.`
3. `SKILL.md files`：`Skill files that mention your words, wherever they live.`
4. `Set aside`：被筛掉的 repo 总数，下面用等宽小字列出每种原因和数量，比如 `93 below the top 24  1 no SKILL.md`。

状态标签的取值：`waiting`（灰）、`searching`（浅粉）、`done`（绿）、`failed`（红）、`skipped`（灰）。大数字的格式是 `75 new repos`，没有结果前显示 `–`。

**den（中间，毛球的窝）**：一个面板，作为毛球的 `home`。顶部小标题 `LOOM · 6,000 STRANDS`（数字取 `loom.strands`），右边 `read-only`；底部居中一行小字 `Each reach is a real search. Each card it brings back is a real repo.`。面板中间留空给毛球。

**res（右列，结果）**：一个面板，标题 `SKILLS`，右边三个按钮：`Most stars`、`Newest`（二选一排序）、`Saved 3`（切换到只看收藏）。下面是可以独立滚动的卡片列表。

## 二、行为

毛球的设置：`home` 是 den 面板，`panel` 是 `.panel`，`ignore` 是 `button, a, input, #list, dialog`。`onSay` 收到文字时显示在状态胶囊里，收到 `null` 时恢复成当前应该显示的状态文字（期间状态有更新的话，恢复成最新的）。`Sleep` 按钮调用 `loom.sleep`，切换主题后调用 `loom.refreshColors()`。

**一次搜索的流程**（用 `EventSource` 连 `/api/hunt`）：

1. 清空列表和计数，重置四个来源面板，状态显示 `Searching GitHub for “video”`（空词时是 `Searching GitHub for the most starred skills`）。把搜索词写进地址栏 `?q=`，带着 `?q=` 打开页面时自动开始搜索。
2. 每个 `source start`：用 `loom.reach` 伸向对应的来源面板，标签是这次搜索的名字（比如 `topic:claude-skills`），碰到时面板变成 `searching`。`source done` 到达时更新数字。Topics 的三个请求都结束才算 `done`。
3. `found`：顶栏的 `repos looked at` 加一。`drop`：Set aside 面板对应的原因加一。这两种不伸触手，因为数量太多。
4. `check`：状态胶囊显示 `Reading the files in owner/repo`。
5. 每个 `skill` 是两段动作：先伸一条触手到它来自的那个来源面板（标签是 repo 名），碰到后立刻排第二条（`front: true`）伸向结果面板（标签 `★ 15.5k name`），第二条碰到时卡片才出现在列表里。看起来就是"去那边拿，放到这边"。
6. 卡片按当前排序插到正确的位置，带一个 400ms 的下落淡入动画。
7. 服务器的 `done` 到了，并且所有欠着的卡片都已经落下，才算真正结束：状态显示 `Found 23 skills for “video”`，按钮从 `Hunting…` 变回 `Hunt`。
8. 搜索进行中再发起新的搜索：关掉旧连接，调用 `loom.clear()`，旧搜索已经在路上的触手的回调也要作废（用一个递增的 run 编号判断）。

**卡片**上的内容：

- 标题：skill 的名字（front matter 的 name，没有就用文件夹名），单行截断。右边是 `★ 150k`，深粉色粗体。星数格式：一千以下原样，一千到一万 `1.5k`，一万以上 `28k`，百万以上 `1.2M`。
- 等宽小字：`owner/repo · updated 3 days ago`。
- 说明：skill 自己的 description，没有就用 repo 的简介，最多三行。
- 底部标签：许可证（没有就显示黄色的 `no licence`）；有脚本时显示黄色的 `6 scripts`，悬停提示 `This skill ships files that can run on your machine`；repo 里不止一个 skill 时显示 `1 of 562 skills`（文件树被截断时写 `562+`）。
- 右下角三个按钮：`View on GitHub`（新标签打开这个 skill 的文件夹）、`Save`/`Saved`、`Install`（主按钮样式）。
- Install 按钮的三种状态：能装时是 `Install`；已经被 Loom 从同一个地方装过是灰色的 `Installed`；同名文件夹存在但不是这个来源是灰色的 `Name taken`。

**收藏**：存在 `localStorage` 里（整张卡片的数据）。点 `Saved N` 切换到只看收藏，在这个视图里取消收藏会立刻从列表消失。开始新的搜索会自动切回搜索结果。

**安装确认弹窗**（用原生 `<dialog>` 的 `showModal()`，Esc 能关）：

1. 点 Install 立刻打开弹窗，标题 `Install <id>?`，正文先显示 `Checking what is in this skill…`，Install 按钮禁用，同时请求 `/api/plan`。
2. 拿到结果后正文变成 `Loom copies this one skill folder to your Mac. New Claude Code sessions can use it.`，下面一个两列的清单：From、To、Size（`15 files · 95 KB`）、Licence、Version（commit 的前 10 位）。
3. 一个黄色提示框。有脚本时：`N files in it can run code on your Mac when the skill is used. Install it only if you trust <owner>, or read the files on GitHub first.`；没有脚本时：`A skill is instructions that Claude follows. Install it only if you trust <owner>.`
4. 名字已被占用时显示红色提示框，Install 保持禁用。
5. 点 Install：按钮变成 `Installing…`，两个按钮都禁用。成功后关闭弹窗，状态胶囊显示 `Installed <id> · 15 files in ~/.claude/skills/<id>`，毛球伸一条触手去碰那张卡片（标签 `installed <id>`），碰到时卡片上的按钮变成 `Installed`。失败则在弹窗里用红色提示框显示原因，按钮恢复。

**列表区的五种状态**都要做：

| 状态 | 显示 |
|---|---|
| 还没搜过 | `Tell Loom what you need` + 一句说明 |
| 搜索中、还没有卡片 | 三张骨架卡片 |
| 搜完但没有结果 | `Nothing fit “xxx”` + `Try one plain English word, or a broader one.` |
| GitHub 失败 | `GitHub did not answer` + 原因 + `Try again` 按钮 |
| 连不上本地服务 | `The helper is not running` + 启动命令 + `Try again` 按钮 |

收藏视图为空时显示 `Nothing saved yet`。

**控件状态**：所有按钮、输入框、胶囊都要有 rest、hover、active（按下缩到 0.97）、focus-visible、disabled 五种状态。键盘能完成全部操作。

## 三、做完后自己验证

用 Playwright 驱动真实浏览器（Chromium 加 `--use-angle=metal`）。安装相关的测试必须把 `LOOM_SKILLS` 指到临时文件夹，在另一个端口起服务。**测试时绝不能往真实的 `~/.claude/skills` 里写。**

- [ ] 搜 `video` 能完整跑完，卡片数量和状态文字一致，列表顺序和星数一致，浏览器控制台没有任何报错。
- [ ] 搜索过程中截两张图自己看：触手确实伸到了来源面板和结果面板，卡片是在触手碰到之后才出现的。
- [ ] `Newest` 排序正确；同一个词再搜一次会显示 `from the last hour`。
- [ ] 搜索进行到一半时换一个词：旧结果不会混进新列表。
- [ ] 睡着时搜索：没有触手，但卡片照常出现，最后状态正确。
- [ ] 浅色、深色、390px 宽三种情况都截图看过，没有横向溢出。
- [ ] 两种主题下，正文、标签、主按钮、星数、弹窗里的提示框，文字对比度都 ≥ 4.5:1。用脚本从计算样式里算，不要目测；刚切换状态的按钮要等过渡动画结束再量。
- [ ] 收藏、取消收藏、只看收藏、刷新后保留。
- [ ] 安装到临时文件夹成功，弹窗里的信息和磁盘上的一致，按钮变成 `Installed`；事先在临时文件夹里放一个同名的空文件夹，对应卡片显示 `Name taken`。
- [ ] 打开弹窗后按 Esc，磁盘上没有任何写入。
- [ ] 把服务停掉再搜，出现 `The helper is not running` 的提示。
- [ ] 只用键盘能完成一次搜索、收藏和安装，焦点框始终看得见。
- [ ] 确认真实的 `~/.claude/skills` 在整个测试过程中没有任何变化。

最后告诉我：哪些验证过了，哪些没验证，有哪些已知的小问题。不要把没测过的说成没问题。

---
