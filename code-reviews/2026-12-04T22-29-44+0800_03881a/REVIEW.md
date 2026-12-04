# 代码评审记录（第二轮）

- **被审提交**：`03881abe4cb3a8feaa6c072265f5f0bfe8910c40`（`chore: 发布 2026.11.28-1`）。
- **分支**：`main`。
- **评审时间**：2026-12-04T22:29:44+0800（Asia/Shanghai）开始，2026-12-04T22:53+0800 结束。
- **评审开始时工作区状态**：`git status --porcelain` 为空，`HEAD` 为 `03881ab`。评审期间没有改动任何生产代码或测试代码；`lib/` 被 `npm run build` 重建后与提交内容逐字节一致（`git status` 仍为空），`--minify` 产生的差异已用 `git checkout -- lib` 还原。工作区里新增的只有本目录。
- **评审范围**：
  1. 变更评审（上一轮修复）：`git log -- code-reviews` 只有 `fba5df4`；逐条核对 `4e577c0..fba5df4` 对 `2026-11-21T22-58-05+0800_4e577c` 九条发现与五条待确认项的处理。
  2. 变更评审（本轮）：`fba5df4..03881ab`，即 `d643075`（去掉工作区围栏，安全相关）、`39f5cca`（发布 2026.11.25-1）、`cf71a5e`（默认渲染器回到预览）、`03881ab`（发布 2026.11.28-1）。`39f5cca` 不在任务表里但落在区间内，一并审阅。
  3. 全项目评审：`README.md`（仓库内唯一的行为文档，无 `DESIGN.md`）、`src/`、`scripts/`、`package.json`、`lib/`，按缺陷、实现、资源管理三个方向扫。
- **上游参照**：本机 DSH checkout `S:\local\app\deepseek-harness\content`（`0.2.3-alpha.3`），用于核对认证链路与渲染器排序。

## 一、上一轮修复的核对

`fba5df4` 对九条发现的处理逐条结论如下（`lib/` 已按 `src/` 重建并核对一致）。

| 发现 | 结论 | 依据 |
|---|---|---|
| F1 `npm publish` 拒绝预发布版 | **接受**（文档口径） | README 291–293 写明必须 `npm publish --tag latest` 并解释了 semver 原因；版本形态未改，属约定。真实 registry 仍未验证。 |
| F2 滚动记忆读到保留对话的面板 | **修复成立** | `visibleSession` 只认最外层（[scroll-memory.js:32-39](../../src/client/scroll-memory.js#L32-L39)）。用上游真实的 DOM 形态复跑：活动对话排在文档顺序第二位时仍返回 `session-b`，切换后位置被清空（`scripts/probe-scroll-session.mjs`）。上游 `RightbarRoot.tsx:35` 的 `visible` 对所有视图相同（`activePanelId === null`），`SidebarSessionViews.publish()` 只有一个 `selected`，因此「恰好一个最外层不带 `hidden`」成立。 |
| F3 只含 CR 的文件保存时被改写为 LF | **修复成立，但新增一个打平边界** | 三种分隔符都计数、`CR` 会成为保存分隔符、`otherEnding(CR)` 只导向 LF（[line-endings.js:27-65](../../src/client/line-endings.js#L27-L65)）；DOM 用例重建了 CR 文件并断言写入保留 `\r`。新边界见 **F5**。 |
| F4 写入失败残留临时文件 | **修复成立** | 建临时文件到 rename 整段都在 `try` 内，任何失败先 `rm(temporary,{force:true})` 再抛出（[text-file.js:183-204](../../src/host/text-file.js#L183-L204)）；`verify.mjs` 用注入 `ENOSPC` 的 fs shim 断言目标未动、无残留。 |
| F5 bump 先写 manifest 再读 lock | **部分修复** | 两份文件都先读、解析成功后才写（[bump-version.mjs:63-77](../../scripts/bump-version.mjs#L63-L77)），缺 lock 时 manifest 不变，9 条新检查覆盖。残留的「写」顺序窗口见 **F9**。 |
| F6 README 体积表不同步 | **修复成立** | 实测未压缩 1 583 874 B = 1547 KiB、`--minify` 869 KiB、gzip -9 419 101 B = 409 KiB、tarball 450.2 kB，与 README 259–264 一致。 |
| F7 无人读的 `absolutePath`/失败 `at` | **修复成立** | 状态已删，`SAVE.failed` 不再写 `at`（[use-file-document.js:236-243](../../src/client/use-file-document.js#L236-L243)）。 |
| F8 JSDoc 里的 `stat` 动作 | **修复成立** | [host-route.js:20](../../src/client/host-route.js#L20) 已是 `'read' \| 'write'`。 |
| F9 内联 ref 回调 | **修复成立** | `useCallback` 固定 ref（[EditorBody.js:98-104](../../src/client/EditorBody.js#L98-L104)），依赖只有 `scrollportRef`，而上游 `bindScrollport` 是 `useCallback([])`。 |

五条待确认项：

| 项 | 结论 |
|---|---|
| 1 行号导航与滚动恢复的先后 | 已按评审建议改为显式输入（`lineRef`）：有导航时 `load` 不写记忆位置（[use-file-document.js:169-180](../../src/client/use-file-document.js#L169-L180)），只剩导航一个动作能移动视图。代码成立，真实浏览器里仍未验证。 |
| 2 `document.baseURI` 与子路径部署 | 已改为绝对路由（[host-route.js:16](../../src/client/host-route.js#L16)），与 Host 注册的 `/api/...` 一致。子路径/反代部署无环境，未验证。 |
| 3 保存飞行途中文件被换掉 | 未处理，理由（tab 与 `resourceAddress` 一一对应、路径不可达）成立，保留注释。 |
| 4 `readText` 尺寸只在 stat 时检查 | 已按实际读到的字节数复查（[text-file.js:68-77](../../src/host/text-file.js#L68-L77)）。 |
| 5 `describeStatus` 的兜底 | 保留，属可接受的退化，不是错误状态。 |

结论：上一轮九条发现都有落实，没有发现修复引入的功能回退；唯一与修复相关的新边界是 F3 的修复带出了 F5 那个打平情形。`d643075` 删除了 `workspace-path.js` 的 `contains` 导出，导致上一轮目录里已冻结的 `probe-workspace-root.mjs` 不能再运行（历史记录，不影响生产）。

## 二、变更评审：`d643075` / `cf71a5e` / 两个发布提交

### 2.1 `d643075`：去掉工作区围栏

**认证前提成立，但不是「只读」的扩大。** 这条路由挂在共享 `/api` 通道上：

1. `connection` 以 `kind: 'prefix'`、`auth: 'required'` 注册整个 `/api` 前缀（`S:\local\app\deepseek-harness\content\packages\client\connection\src\index.ts:128`），未认证请求在 webserver 层就是 401；而且在认证之前，`webserver/authorize` 钩子先跑 Host/Origin 的浏览器信任围栏（`...\connection\src\rpc-host.ts:87-95` 调 `api-request-trust.ts` 的 `isTrustedApiRequest`，防 DNS rebinding 与跨站请求），失败直接 403。
2. 共享通道的精确路径路由只交给 owner：`createSharedFetchHandler` 对精确路由先判 `peer.principal.kind !== 'owner'` 就 403（`...connection\src\rpc-host.ts:157`）。
3. 因此插件路由的调用者只能是「已经以 owner 身份登录的那个浏览器会话」，插件自己不再需要、也没有第二重身份校验。**这不是认证绕过。**

**实际影响**：读的能力此前就有——`workspaceFiles` 的读接口明确允许工作区外的绝对路径（`...\packages\api\workspace-files\src\index.ts:7-9、271`），内置预览本来就能只读打开任意文件。这次真正新增的是**写**：任何能发出 owner 请求的客户端（带 cookie 的页面、GUI 内的第三方客户端插件、拿到会话凭据的人）现在可以写宿主任意文件，包括 `%USERPROFILE%\.dsh` 下的凭据与配置、shell 启动脚本、`authorized_keys` 之类。此前的边界是「一个会话工作区」。**边界只剩认证，没有位置限制**，且本机 GUI 监听在 `10.8.0.100:3080` 这类局域网地址上，凭据泄漏的后果不再是「改坏一个项目」。另外这条路由直接用 `node:fs/promises` 读写（[text-file.js:10](../../src/host/text-file.js#L10)），不经过 `ctx.fs`，所以部署若启用了 `fs-sandbox` 一类的文件系统策略，本插件也不受它约束——旧的工作区围栏是当时唯一的等价限制。详见 **F4**。

**路径规范化的行为**（`canonicalTargetOf`，[workspace-path.js:52-72](../../src/host/workspace-path.js#L52-L72)）：

- 已存在的目标走 `realpath`，于是大小写、8.3 短名、符号链接、祖先目录链接都被解析成真实路径；实测把整个路径（含目录）全大写拼写后，仍被正确归一到磁盘上的实际拼写并读到内容（`scripts/probe-host-workspace.mjs` 第 6 组）。
- 不存在的尾部（保存要新建的文件）保留用户拼写，只把最近的已存在祖先 `realpath` 后拼接——跨盘符、`..` 都只是路径算术，围栏没了以后不再产生拒绝，只是落到那个真实位置。
- 工作区根与文件系统根仍被 `canonicalTarget === canonicalRoot || canonicalTarget === parse(canonicalTarget).root` 拒掉（[workspace-path.js:121-126](../../src/host/workspace-path.js#L121-L126)）；其余目录一律落到 `readText` 的 `not-found`。
- UNC 与 8.3 只做了代码推演（`resolve` 对 `\\server\share\...` 保持 UNC、`realpath` 对已存在的共享路径返回规范拼写、`parse(...).root` 对 UNC 的处理），本机没有可用的网络共享，未实测（见「未验证项」）。

**README 表述**：第 19、205、322、326 行已按新行为改写，第 68 行只改了一半，另有四处残留（**F8**）。

### 2.2 `cf71a5e`：默认渲染器

`priority: 'builtin'` 的语义与上游一致：`matchingDocumentPreviews` 先按 band 降序（`extension`=1、`builtin`=0），再按后缀长度降序，最后按注册先后（`...ui-sidebar-documentpreview\src\client\document\registry.ts:41-53`）。`TextPreview.tsx:81-88` 把匹配结果加上纯文本兜底，`selected = 已记住的 rendererId ?? candidates[0]`。

因为本插件总在上游的 text/markdown/html/image/pdf/office/excel/code 之后注册，凡是**上游也声明了同后缀**的文件，默认渲染器确实回到了上游自己的 viewer：实测 `README.md → markdown`、`data.json`/`main.ts`/`app.log → code`、`table.csv → excel`。`registry.ts` 里没有任何渲染器声明 `txt`，而本插件声明了——于是 `.txt` 的候选只有「编辑器 + 纯文本兜底」，编辑器仍是默认。实测 138 个后缀里有 47 个仍然默认打开编辑器（`.txt`、`.text`、`.lock`、`.gitignore`、`.json5`、`foo.dockerfile` 等，见 `scripts/probe-priority-default.mjs`）。这与提交信息「文件按预览的默认方式打开，编辑器改为从渲染器下拉里选」和 README 第 27–28、139 行不符，见 **F2**。

另外，`builtin` 档位也意味着：如果以后有第三方插件以 `extension` 档位声明了同一个后缀，它会排在本编辑器前面（此前本编辑器自己在 `extension` 档，只在注册顺序上落后）。这是这个档位的正常语义，不算缺陷。

`verify.mjs` 只断言了 `definition.priority === 'builtin'`（[verify.mjs:485-488](../../scripts/verify.mjs#L485-L488)），断言的是实现细节而不是「默认渲染器是谁」，所以文档描述为假时测试仍然是绿的。

### 2.3 `39f5cca`、`03881ab`

两个提交只改 `package.json` 与 `package-lock.json` 的三处版本号（`2026.11.25-1`、`2026.11.28-1`），三处一致，无逻辑变更。日期版本号的预发布语义上一轮已记录在 README，仍然成立。

## 三、全项目评审：发现

### [P2][F1] 保存后回报给 owner 的版本与预览观测的版本不是同一套，owner 必定重载渲染器；保存期间继续键入会被推进假冲突

- **位置**：[use-file-document.js:220-226](../../src/client/use-file-document.js#L220-L226)（`contentRef.current?.loaded?.(result.version)` 及其注释）、[use-file-document.js:127-131](../../src/client/use-file-document.js#L127-L131)（有未保存修改时的 reload 分支）、[text-file.js:31-33](../../src/host/text-file.js#L31-L33)（插件的版本格式）。
- **触发条件**：任意一次保存，owner 的 change feed 随后报告该文件的新版本（这正是预览「外部改动不吞编辑」的设计）。
- **实际结果**：插件回报的是 `${round(mtimeMs)}:${size}`，而预览比较的是 `workspaceFiles` 的版本 `${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`（`S:\local\app\deepseek-harness\content\packages\fs\fs-local\src\fsio.ts:76-78`）。两种格式永不相等，`TextPreview.tsx:188-196` 的 `changed` 在元数据一动就是 `true`，于是 `reload()` → `prepareRenderer(..., reload=true)` → `actions.reset()` 抬高 `loadRevision` → 本组件 `content.revision` 变化 → 再 `load()` 一次。实测两种版本不可能相等，`changed` 为 `true`（`scripts/probe-version-format.mjs`）。后果有两层：
  1. 没在保存期间键入时：状态栏的「已保存（时间戳）」被一次「正在读取文件…」冲掉，最终退化为无时间戳的「已保存」（`load` 把 `save` 重置为 `idle`）；正文因 `doc.eq` 保护不会被重设，所以看得见的是状态跳变和一次多余的 Host 读。
  2. 保存响应回来之前又键入了内容时：`dirty` 仍为真，这次 owner 触发的 `load()` 直接落到 `setSave({ state: SAVE.conflict })`，弹出「这个文件在我们读取之后被其他程序修改过。」——磁盘上唯一的写入就是用户自己刚才那次保存。此时点「重新载入」会丢掉保存后敲的那几笔。
  `persist` 里的注释（「Without it the owner still holds the pre-save version… and reloads the preview right after every save」）与事实相反：回报一个异构版本并不能阻止这次重载。
- **修复建议**：不要用一个不同命名空间的版本号去和 owner 对账。两条可行方向：(a) 让 `load` 在 `dirty` 且磁盘内容等于「上次保存的内容/行尾」时把这次重载当成自保存引起的刷新——保持文档与状态，不弹冲突；(b) 在 `persist` 成功后记下「下一次 revision 变化来自我自己的保存」，`load` 对它走 `discardEdits` 式的跳过（仍要重新对齐 `version`/`baseline`）。同时把 `loaded(version)` 的注释改成它实际的作用（清 loading、让 owner 不再连续重载），避免下一个人按注释理解。

### [P2][F2] `priority: 'builtin'` 只对「预览也声明了该后缀」的文件生效：47 个后缀（含 `.txt`）仍默认打开编辑器

- **位置**：[src/client/index.js:72-86](../../src/client/index.js#L72-L86)（`priority: 'builtin'` 与它的注释）、[README.md:27-28](../../README.md#L27-L28) 与 [README.md:139](../../README.md#L139)（文档承诺）、[verify.mjs:485-488](../../scripts/verify.mjs#L485-L488)（测试只断言档位）。
- **触发条件**：打开一个后缀只有本编辑器声明的文本文件——最典型的就是 `.txt`（`CODE_HIGHLIGHT_EXTENSIONS` 里没有 `txt`，也没有别的内置 viewer 声明它）。
- **实际结果**：`matchingDocumentPreviews` 只返回匹配项，纯文本 viewer 的 `extensions` 是空数组、不参与匹配，只在 `TextPreview.tsx:85-86` 作为末位兜底追加；因此 `.txt` 的 `candidates` 是 `[编辑器, 纯文本]`，`selected = candidates[0]` 就是编辑器。`scripts/probe-priority-default.mjs` 用上游编译产物里的 `matchingDocumentPreviews` 跑出：
  ```
  notes.txt    -> dsh-sidebar-editor
  notes.text   -> dsh-sidebar-editor
  .gitignore   -> dsh-sidebar-editor
  README.md    -> …/markdown
  data.json    -> …/code
  table.csv    -> …/excel

  47 of the editor's 138 suffixes still open in the editor by default
  ```
  也就是说 `cf71a5e` 只让「预览本来就会用自己 viewer 打开」的文件回到了预览，对插件独占的后缀（包括这个插件最主要的 `.txt`）默认仍是编辑器，README「它按预览的默认方式打开（纯文本/代码视图）。要编辑，用预览头部的渲染器下拉选『编辑器』」对最常见的情形是假的。渲染器下拉里两项都在，用户仍可切回纯文本，所以没有功能中断，但这是该提交的核心目标。
- **修复建议**：`priority` 只能改变「同后缀竞争」的顺序：纯文本兜底是上游 `TextPreview` 追加在末位的，插件这一侧没有办法让它排到编辑器前面。因此现实的处理是二选一：(a) 把 README 第 27–28、139 行与提交说明改成实际行为（「预览认得的文件按预览默认打开，预览不认得的文本文件仍直接进编辑器」），并把 `verify.mjs` 的断言换成对排序结果的断言（例如 `matchingDocumentPreviews` 对 `notes.txt` 只有编辑器、对 `README.md` 是 markdown 在前），让行为一旦变化测试就红；(b) 若确实要求「任何文件都先开预览」，只能向上游要一个「不参与自动选择、只进菜单」的档位，插件自己做不到。

### [P2][F3] 绝对路径仍以「会话工作区可解析」为前提：工作区目录不存在时连绝对路径都打不开

- **位置**：[workspace-path.js:97-119](../../src/host/workspace-path.js#L97-L119)（先 `workspaceRootOf` + `realpath(root)`，之后才判断 `isAbsolute`）。
- **触发条件**：会话的 `cwd` 在磁盘上已不存在（临时目录项目被删、布局恢复的旧会话、从别的机器恢复的会话），而请求给的是工作区之外的绝对路径。
- **实际结果**：`realpath(root)` 抛 `ENOENT`，直接返回 `404 unknown-session`（消息 `The session workspace is unavailable: ENOENT…`），尽管这个绝对路径既存在、也不需要工作区。复现（`scripts/probe-host-workspace.mjs` 第 3 组）：
  ```
  absolute read -> 404 {"code":"unknown-session","message":"The session workspace is unavailable: ENOENT: …"}
  ```
  内置预览的同一份文件能读：`workspaceFiles` 在绝对路径上不使用 cwd，`fs.resolve` 会向上找最近的已存在祖先（`fs-local/src/fsio.ts:179-228`）。所以这是本插件与上游行为的不一致，也是 README 第 19 行「绝对路径原样接受」的反例。
- **修复建议**：把 `isAbsolute(path)` 提到最前：绝对路径直接 `resolve(path)` → `canonicalTargetOf`，只在相对路径时才解析工作区；那些检查（`sessionId` 必填、`canonicalRoot` 的存在性）留给相对路径。仓库内没有验证这条的用例，顺手给 `verify.mjs` 加一条「工作区已删除、绝对路径仍可读」。

### [P2][F4] 围栏移除后没有替代边界，也没有风险说明或开关；写能力从「一个工作区」扩大到整个用户目录

- **位置**：[workspace-path.js:1-11](../../src/host/workspace-path.js#L1-L11)（新注释把「用户本来就授权了」当作理由）、[README.md:322](../../README.md#L322)（只把这件事写成功能）。
- **触发条件**：任何以 owner 身份发出的 `POST /api/plugins/dsh-sidebar-editor`。认证链路本身是可靠的（见 2.1：`/api` 前缀 `auth: 'required'`、精确路由要求 `principal.kind === 'owner'`），所以触发者就是「能以 owner 身份操作这个实例的代码或人」。
- **实际结果**：这条路由现在是一个对宿主任意路径的**写**接口，唯一的内容限制是 12 MiB UTF-8。读写目标包括 `%USERPROFILE%\.dsh` 的凭据/配置、`~/.ssh/**`、shell 的启动脚本、Windows 的 `Startup` 目录等——这些都不在会话工作区里，改动不会被 `git status` 或项目文件列表看见。URL 是固定的，客户端插件与页面脚本都可以发。此前的设计把这个围栏称为「唯一的安全边界」（旧注释原文），移除后没有等价的补偿措施；而且它用 `node:fs` 绕开 `ctx.fs`，部署层面的 `fs-sandbox` 策略也拦不到它。README 也没有告诉读者「现在一个被攻陷的页面/客户端插件可以改你的 shell 配置」。
- **修复建议**：至少二者取一：(a) 在 README 的「已知边界」里补一条安全说明，明确「能访问这个 GUI 的人等于能读写该用户的文件」，并建议不要把 GUI 暴露到不可信网络；(b) 给出一个显式的可选围栏（例如插件配置 `workspaceOnly: true`，或只允许「本会话曾打开过的路径」的 allowlist），默认仍按现在的行为，但让在意的人在部署时收窄。若两者都不做，这仍然是设计决定，但应记录为决定而不是遗漏。

### [P3][F5] CR 与 CRLF 打平时 `detectLineEnding` 选 CR，混合行尾文件保存时被整体改写成 CR

- **位置**：[line-endings.js:44-49](../../src/client/line-endings.js#L44-L49)。
- **触发条件**：文件里孤立 `\r` 的数量不小于 CRLF 的数量、且多于 LF 的数量（旧 Mac 文本与后来的 CRLF 文本拼接、某些老工具导出）。
- **实际结果**：`if (crlf > lf && crlf > cr)` 只在 CRLF **严格多于** CR 时才选 CRLF；`if (cr > lf) return CR` 只把 CR 与 LF 比较，于是 CRLF=2、CR=2、LF=0 的文件被判为 CR。保存时按 CR 拼接，原本的 2 个 CRLF 被改写成 CR。复现（`scripts/probe-line-ending-tie.mjs`）：
  ```
  CRLF and CR tied (2/2, no LF)  crlf=2 lf=0 cr=2  -> CR
  CRLF 2, CR 2, LF 1             crlf=2 lf=1 cr=2  -> CR
  mixed file          : "a\r\nb\rc\r\nd\r"
  bytes a save writes : "a\rb\rc\rd\r"
  ```
  这与同文件注释「CR has to win outright」和上一轮修复说明「按多数决、平局仍偏向 LF」都不一致。影响面窄（混合行尾本就罕见），但属于静默改写字节。
- **修复建议**：把第二行改成 `if (cr > crlf && cr > lf) return CR`（CR 必须是严格多数），其余保持原样；这样 CR 与 CRLF 打平时落到 LF，与注释「CR has to win outright」一致。补一条 `crlf === cr` 的用例即可锁住。

### [P3][F6] 写目录返回 500 `io-error`，README 的错误码表写 404；同一行还把工作区根同时列为 404 和 400

- **位置**：[text-file.js:149-158](../../src/host/text-file.js#L149-L158)（`statRegular` 对目录返回 `undefined`，于是按「新建文件」处理）、[text-file.js:180-204](../../src/host/text-file.js#L180-L204)（临时文件写到 rename 才失败）、[README.md:68](../../README.md#L68)。
- **触发条件**：对一个已存在的目录发 `write`。
- **实际结果**：`statRegular` 视为不存在 → 在目录旁建 `.dsh-editor-*.tmp` → `rename(temp, dir)` 失败（Windows 上是 `EPERM`/`EACCES`）→ 清理临时文件 → 路由捕获后返回 `500 io-error`，而 README 的错误码表把「目录」列为 `404 not-found`；同一行的「工作区根目录本身」既写在 404 列里、又在结果里写 400。
- **修复建议**：`writeText` 在 `statRegular` 之外再判一次目标是否为目录（`stat` 后 `isDirectory()` → `bad-request` 或 `not-found`，与读保持一致）。README 那一行拆成两行：目录及其余非普通文件 → 404；工作区根与文件系统根 → 400。

### [P3][F7] `sessionPersistence.stat` 抛错时路由整体 reject，webServer 用空 400 兜底，客户端只看到 `HTTP 400`

- **位置**：[route.js:28-30](../../src/host/route.js#L28-L30)（`resolveTarget` 在 `try` 之外）、[workspace-path.js:32-38](../../src/host/workspace-path.js#L32-L38)（`await persistence.stat(sessionId)` 没有保护）。
- **触发条件**：`sessionPersistence.stat` 因 I/O 失败抛错（会话日志目录不可读、磁盘错误），而会话又不在内存里。未知会话返回 `undefined` 是正常路径，不受影响。
- **实际结果**：`resolveTarget` 的 rejection 直接冒泡成路由 promise 的 rejection；webserver 在 `handle()` 外层兜底为 `400` 空响应（`...\packages\host\webserver\src\index.ts:648-663`）。客户端的 `callHost` 解析不到 JSON，只能抛 `HTTP 400`（`host-route.js:34-38`），既不是 `unknown-session` 也不是 `io-error`。复现（`probe-host-workspace.mjs` 第 5 组）：`handle() rejected: EIO: i/o error, stat`。
- **修复建议**：`workspaceRootOf` 里把 `persistence.stat` 的异常折叠成与 `unknown-session`/`io-error` 一致的返回（`{code:'unknown-session', message: describe(error)}` 或让 `route.js` 把 `resolveTarget` 的调用也放进 `try`），保证这条路由只以 JSON 失败体作答。

### [P3][F8] README 与源码注释里仍有「点开即编辑器」「路径穿越/符号链接被拒」的残留

- **位置**：[README.md:12](../../README.md#L12)、[README.md:142](../../README.md#L142)、[README.md:188](../../README.md#L188)、[README.md:68](../../README.md#L68)、[src/index.js:7-14](../../src/index.js#L7-L14)（`lib/index.js:8,13` 是它的构建产物）、[README.md:9](../../README.md#L9)。
- **实际结果**：
  - 第 12 行的流程图仍是「点开文件 → 直接就是编辑器」，与本轮行为（先预览、从下拉选编辑器）和同一份 README 第 139 行矛盾；
  - 第 142 行「只读预览一个都没动，只是排在后面」暗示编辑器在前，实际对同后缀是编辑器在后、对独占后缀是编辑器在前；
  - 第 188 行「路径穿越、符号链接（含祖先目录与尚不存在的目标）……这些拒绝路径」——现在穿越与链接都被跟随而不是拒绝（`verify.mjs` 自己也在断言「照常读到」「被跟随到目标」）；
  - 第 68 行「符号链接末端」列在 404 里，实际上指向普通文件的链接会被 `realpath` 跟随并正常读取；
  - 第 9 行「一条受限的写入通道」在围栏移除后已没有除了 12 MiB 之外的「限制」含义；
  - `src/index.js` 的模块注释仍写 `workspace-confined text read/write route` 与 `path confinement in host/workspace-path.js`，`lib/index.js` 原样带着这两句。
- **修复建议**：改第 12、142、188、68 行与 `src/index.js` 的模块注释（改完记得 `npm run build`，`lib/index.js` 会同步）。第 68 行的错误码表按 F6 一起拆行。

### [P3][F9] `bump-version` 只修了「读」的失败顺序：manifest 写成功、lock 写失败时仍留下不一致且当天的编号已被消耗

- **位置**：[bump-version.mjs:70-77](../../scripts/bump-version.mjs#L70-L77)。
- **触发条件**：`package.json` 可写、`package-lock.json` 不可写（只读属性、磁盘满、锁文件被占用）。
- **实际结果**：manifest 已被改成新版本，随后 lock 的 `writeFile` 抛错，进程非零退出；工作区里两处版本不一致，`npm ci` 会因此拒绝运行，而这次的 `-n` 已经被用掉。上一轮的修复建议原本就包含「先写 lock、后写 manifest，让 `package.json` 成为最后一步」，实现只做到了「先读两份」。
- **修复建议**：交换两次 `writeFile`（先 lock 后 manifest），或先写临时文件再一起 rename；前者的改动只有一行。

### [P3][F10] `verify.mjs` 的「爬出工作区」用例把文件写进 `%LOCALAPPDATA%`，不在临时目录内部

- **位置**：[verify.mjs:213-222](../../scripts/verify.mjs#L213-L222)。
- **实际结果**：`workspace` 在 `tmpdir()` 下，`dirname(dirname(workspace))` 是 `%LOCALAPPDATA%`；用例在那里创建 `dsh-sidebar-editor-climb.txt`，正常结束时删掉，进程被中断（Ctrl+C、断言抛错、CI 超时）时会留下它。在 `%LOCALAPPDATA%` 不可写的受限环境里，这条用例会假失败。
- **修复建议**：在 `tmpdir()` 下再开一层父目录（例如 `base = mkdtemp(...)`，workspace 取 `base/a/b`），让「上一级」仍在临时目录内；或在 `try/finally` 里清理。

## 四、待确认

以下无法只凭仓库代码与离线实验定论，列出供下一轮或真实实例复核：

1. **F1 的 UI 现象未在真实浏览器里观测**：版本格式不同源与 `TextPreview.changed` 的条件已由代码与探针证明，但「change feed 在保存后多久报告新版本」「状态栏跳变的可见程度」取决于真实实例的 watcher 与网络时序。
2. **子路径/反代部署**：`ROUTE` 改为绝对路径后，若部署在 `https://host/gui/` 且反代不把 `/api` 转发到 DSH，请求会 404。当前环境是根路径，无法验证。
3. **UNC 与 8.3 短名**：本机没有可用的网络共享；8.3 名字生成在部分卷上默认关闭。只验证了大小写归一与跨盘符的路径算术。
4. **`--minify` 产物在浏览器里的行为**：只核了体积，没有加载压缩产物。
5. **`npm ci` / 真实 registry 的 `npm publish`**：需要网络，未执行；只核对了 manifest 与 lock 的三处版本一致。
6. **`visibleSession` 的「唯一未隐藏」前提**：成立的前提是上游 `RightbarRoot` 的 `visible` 对所有视图相同、`SidebarSessionViews` 只有一个 `selected`（已核对源码）。若上游改成多面板/多侧边栏同时可见，这里需要重看。

## 五、构建与测试

全部在 `S:\local\repos\dsh-plugins\dsh-sidebar-editor` 下执行，Node `v26.13.1`、npm `12.0.2`、Windows 11。

| 命令 | 结果 |
|---|---|
| `npm run build` | `built lib/client.js (1547 KiB) and lib/index.js + lib/host/`；重建后 `git status --porcelain` 仍为空，`lib/` 与提交内容逐字节一致 |
| `npm run verify` | `98/98 checks passed` + `55/55 DOM checks passed`（共 153，与 README 一致），退出码 0 |
| `npm run build -- --minify` | `built lib/client.js (869 KiB, minified)`；随后 `git checkout -- lib` 还原，`git status` 干净 |
| gzip -9（默认产物） | 419 101 B = 409 KiB（`node:zlib`） |
| `npm pack --dry-run` | tarball 450.2 kB，10 个文件，`*.map` 不进包 |
| `node --check`（`src/**`、`scripts/**`，22 个文件） | 全部通过 |

评审用到的探针脚本（都在本目录 `scripts/` 下，只读仓库、只在系统临时目录里造文件并自行清理）：

| 脚本 | 用途 | 结论 |
|---|---|---|
| `scripts/probe-priority-default.mjs` | 用上游编译产物里的 `matchingDocumentPreviews` + 真实 `CODE_HIGHLIGHT_EXTENSIONS` 计算每个后缀的默认渲染器 | F2 |
| `scripts/probe-version-format.mjs` | 经 `lib/host/text-file.js` 写一次文件，比较插件版本与 `workspaceFiles` 版本，并按 `TextPreview` 的公式算 `changed` | F1 |
| `scripts/probe-host-workspace.mjs` | 用真实注册的路由跑绝对路径读写、`..` 爬出、工作区已删、写目录、persistence 抛错、大小写路径 | F3、F6、F7；第 1、2、6 组用于确认 `d643075` 的正向行为 |
| `scripts/probe-line-ending-tie.mjs` | `detectLineEnding` 在 CR/CRLF 打平与相近比例下的选择，以及保存会写出的字节 | F5 |
| `scripts/probe-scroll-session.mjs` | 用上游真实的两层 `[data-sidebar-right-session]` 结构（活动对话排在文档顺序第二位）验证上一轮 F2 的修复 | 无新问题（确认修复成立） |

## 六、未验证项

- 真实浏览器/真实 DSH 实例里的保存后重载（F1）与行号导航落点；前者需要观察 change feed，后者需要布局，jsdom 都做不到。
- F2 的修复需要在真实下拉菜单里再确认一遍「默认项」与「菜单项顺序」（本次只用上游编译产物计算，没有点开菜单）。
- UNC、8.3 短名、跨盘符的相对拼写（`D:foo`）只做了代码推演。
- `npm ci`、真实 registry 发布、`--minify` 产物在浏览器中的运行。
- `d643075` 之后旧评审目录里的 `probe-workspace-root.mjs` 因 `contains` 导出被删已不可运行；它是已冻结的历史记录，本轮没有改动它，也没有据此判断生产代码。