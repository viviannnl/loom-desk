# 提示词 2 / 3：搜索和安装的后端

在提示词 1 做完的同一个文件夹里，把下面的内容交给 Claude Code。

---

我在做一个本地运行的小工具，叫 **Loom · Skill Hunt**：输入想要什么样的 skill，它去 GitHub 上找星数高的开源 agent skill，可以一键安装到 `~/.claude/skills`。

整个工具分三步做，这是第二步：**只做后端**，不做任何页面。文件夹里已经有第一步做好的毛球（`loom.js`、演示页 `loom-demo.html`、`tokens.css`）和一个只提供这三个文件的最小 `server.mjs`。先读一下 `server.mjs`，在它上面加东西，不要重写，也不要动毛球的文件。下一步会做把毛球和后端接起来的页面，所以这一步的接口要稳定、能单独在命令行里测试。

最重要的原则：所有数据都是真的，来自 GitHub 的实时接口。不要做假数据。

界面上的文字和代码注释全部用英文。先读完整份说明再动手，做完后按最后的清单自己逐条验证。

## 一、技术约束

- 不用任何框架，不用打包工具，不装 npm 依赖。全部用 Node 18+ 自带模块：`server.mjs`、`hunt.mjs`、`install.mjs`。
- 启动方式是 `node server.mjs`，默认端口 8421，可用环境变量 `PORT` 改。
- 服务器只监听 `127.0.0.1`。请求的 Host 头不是 `localhost` 或 `127.0.0.1` 就返回 403，这是为了防止别的网站通过 DNS 重绑定访问它。
- 静态文件仍然只走白名单。在现有的三个之外加上 `/hunt.html`，它下一步才会有，现在请求不到返回 404 即可。其他路径一律 404，不要做通用的静态文件服务。

## 二、搜索（`hunt.mjs`）

导出 `hunt(query, emit)`，一边做一边通过 `emit(type, data)` 报告进度。

**访问 GitHub 的方式**：先看本机有没有装好并登录了 `gh` 命令行（`gh auth status`）。有的话所有请求都走 `gh api <path>`，这样 token 始终留在 gh 里，我们的代码碰不到它。没有的话退回到匿名的 `fetch`。绝对不要读取、打印或传递 token。

**三路搜索，同时发出**：

1. Topics（三个请求）：`search/repositories?q=<词> topic:<T>&sort=stars&per_page=30`，T 分别是 `claude-skills`、`agent-skills`、`claude-code-skills`。
2. Keywords：`search/repositories?q=<词> claude skill in:name,description,readme&sort=stars&per_page=30`。
3. SKILL.md files：`search/code?q=<词> filename:SKILL.md&per_page=50`。代码搜索只返回很简略的 repo 信息，所以要对前 15 个不重复的 repo 再各查一次 `repos/<owner>/<name>`。搜索词为空时跳过这一路。

搜索词按非字母数字的字符拆成单词，全部小写，丢掉单个字符的。

**筛选**，被筛掉的每一个都要 emit 原因：

- `fork`、`archived`。
- `stale`：超过约 18 个月（540 天）没有 push。
- `few stars`：少于 5 星。
- 剩下的排序：名字、简介或 topics 里出现了搜索词的（或者是从 SKILL.md 那一路来的）排前面，其余按星数。只取前 24 个，后面的原因是 `below the top 24`。

**逐个核实这 24 个**（并行）：

- 读整个文件树 `repos/<full>/git/trees/<默认分支>?recursive=1`，找出所有名叫 `SKILL.md` 的文件。一个都没有就筛掉，原因是 `no SKILL.md`。
- 每个 `SKILL.md` 所在的文件夹是一个 skill。记录：路径、id（文件夹名，在仓库根目录就用 repo 名）、文件数、脚本数（扩展名是 py、sh、bash、zsh、js、mjs、cjs、ts、rb、pl、ps1、bat、cmd、exe、command 的文件）。
- 按"id 里包含几个搜索词"排序，最对口的排第一。
- 读前 3 个 skill 的 `SKILL.md`，只解析开头 front matter 里的 `name` 和 `description`（要支持 `>` 和 `|` 的多行写法），description 截到 400 字。
- 相关度检查：repo 的名字、简介、topics，加上这 3 个 skill 的 id 和说明，合起来至少要出现一半的搜索词，否则筛掉，原因是 `off topic`。

**事件**：

| 类型 | 内容 |
|---|---|
| `source` | `{id: 'topic'｜'keyword'｜'file', label, state: 'start'｜'done'｜'error', count, why}` |
| `found` | 每发现一个新的候选 repo |
| `drop` | `{full, why}` |
| `check` | 开始读某个 repo 的文件 |
| `skill` | 通过核实的一张卡片：full、owner、name、url、desc、stars、pushed、licence、topics、branch、via（来自哪一路）、skills（最多 40 个）、count（skill 总数）、partial（文件树被截断） |
| `done` | `{query, kept, looked}` |
| `error` | 全部来源都失败时 |

**缓存**：同一个搜索词（不分大小写）的全部事件在内存里存 1 小时。命中时把存下的事件原样重放一遍，每条加上 `cached: true`。这是因为 GitHub 的代码搜索每分钟只允许 10 次。

`hunt.mjs` 也要能直接在命令行运行：`node hunt.mjs "video"` 打印找到的结果和各种筛掉原因的数量，方便不开页面就检查搜索质量。

## 三、安装（`install.mjs`）

把一个 skill 文件夹从公开 repo 复制到 `~/.claude/skills/<id>`。目标目录可以用环境变量 `LOOM_SKILLS` 改，测试时必须用它指向临时文件夹。

这是整个工具里唯一会写磁盘的地方，装的又是会被 AI 执行的指令，所以规则要严：

- **参数校验**：repo 名必须是 `owner/name` 的格式；id 必须匹配 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`；路径里不能有 `..`、`.`、反斜杠，不能以 `/` 开头。
- **锁定版本**：先取默认分支当前的 commit sha，后面读文件树和下载都针对这个 sha。
- **必须有 SKILL.md**：指定的文件夹里没有就拒绝。
- **文件树被截断就拒绝**，因为没法确认拿到了全部文件。
- **只要普通文件**：符号链接（mode 120000）、子模块、路径里带 `..` 或 `.git` 的，全部跳过并计数。
- **上限**：单个文件 5 MB、总共 20 MB、最多 300 个文件，超过就拒绝并说明原因。
- **绝不覆盖**：目标文件夹已经存在就拒绝，提示 `A skill named X is already installed. Loom does not replace skills.`
- **原子写入**：先下载到 skills 目录下的一个临时文件夹（`.loom-tmp-` 开头），每个文件写之前再确认一次解析后的路径在临时文件夹里面；全部成功后 `rename` 成正式名字。中途出错就删掉临时文件夹。
- 文件内容通过 `repos/<full>/git/blobs/<sha>` 取（base64），6 个并发。原来是可执行的文件保留 755，其余 644。
- **只复制，绝不运行**下载下来的任何东西。
- 装好后在文件夹里写一个 `.loom-source.json`，记录 repo、路径、commit、安装时间。

导出三个函数：
- `plan(req)`：只算不写，返回将要写入的文件数、总大小、脚本数、跳过数、许可证、commit、目标路径（把家目录显示成 `~`）、目标是否已被占用。
- `install(req)`：真正安装。
- `installed()`：列出 skills 目录里现有的文件夹，以及其中哪些是 Loom 装的、来自哪里。

## 四、服务器接口（`server.mjs`）

| 路径 | 说明 |
|---|---|
| `GET /api/hunt?q=` | SSE。每个请求跑一次 `hunt`，事件名就是事件类型，`error` 改名叫 `fail`（避免和 EventSource 自带的 error 混淆）。结束后关闭连接。 |
| `GET /api/installed` | JSON。 |
| `POST /api/plan` | JSON，请求体 `{full, dir, id}`。 |
| `POST /api/install` | 同上。 |

两个 POST 接口必须同时满足三条才处理，否则 403：方法是 POST；`Origin` 头正好是本服务自己的地址（`http://localhost:<端口>` 或 `http://127.0.0.1:<端口>`）；`Content-Type` 是 `application/json`。这样别的网站没法偷偷让浏览器触发安装。请求体超过 4 KB 直接断开。预期内的失败（校验不过、已存在）返回 409 和 `{why}`，GitHub 读不到返回 502。

## 五、做完后自己验证

安装相关的测试必须把 `LOOM_SKILLS` 指到临时文件夹，在另一个端口起服务。**测试时绝不能往真实的 `~/.claude/skills` 里写。**

- [ ] 在命令行分别跑 `node hunt.mjs` 加 `video`、`pdf`、`pixel art game` 和空字符串，把每次留下的结果（星数、repo、最对口的 skill、它的说明）和各种筛掉原因的数量列给我看。结果要确实和搜索词相关。
- [ ] 同一个词第二次搜会命中缓存，事件带 `cached: true`。
- [ ] `curl -N` 连 `/api/hunt?q=video` 能看到事件一条条流出来，最后是 `done`。
- [ ] 安装一个真实的小 skill 到临时文件夹：文件齐全，有 `.loom-source.json`，`/api/installed` 能列出它。
- [ ] 以下请求全部被拒绝：重复安装同一个；没有 Origin 头；Origin 是别的网站；Content-Type 不是 JSON；GET 请求；id 是 `../x`；路径含 `..`；文件夹里没有 SKILL.md。
- [ ] 用别的 Host 头访问返回 403；访问 `/server.mjs` 返回 404；`/loom-demo.html` 还能正常打开。
- [ ] 确认真实的 `~/.claude/skills` 在整个测试过程中没有任何变化。

最后写一份简短的 `API.md`，列出四个接口、全部事件类型和字段、`plan` 与 `install` 的请求和返回。下一步做页面的人只看这份文档就能接上。

告诉我：哪些验证过了，哪些没验证，有哪些已知的问题。不要把没测过的说成没问题。

---
