# 修复记录（第二轮）

- **对应评审**：[REVIEW.md](./REVIEW.md)（被审提交 `03881abe4cb3a8feaa6c072265f5f0bfe8910c40`，评审开始于 2026-12-04T22-29-44+0800）
- **响应时间**：2026-12-04T23:07:53+0800
- **修复提交**：本文件与修复同一提交，提交信息引用本目录名。

## 逐项回应

### [P2][F1] 保存后回报的版本与预览观测的版本不同源，owner 必定重载渲染器

- **处理**：已修复。
- **位置**：[src/client/use-file-document.js:125-201](../../src/client/use-file-document.js#L125-L201)（`load`）、[:244-249](../../src/client/use-file-document.js#L244-L249)（`persist` 的注释）
- **做法**：不再让版本号承担「有没有变化」的判断，改由字节决定。`load` 先读，再把读回的内容与 `baselineRef`（磁盘上应有的一版）按 `Text` 比较：
  - 相等 → 这次刷新没有带来新内容（owner 因本编辑器自己的保存而重载），只更新 `versionRef`，不动光标、不动未保存的编辑、不动 `dirty`、不动保存时间；
  - 不等且 `dirty` → 真正的外部改动，走原来的冲突条；
  - 不等且不脏 → 正常重新载入。
  同时删掉了读之前的 `setPhase('loading')`：自刷新与冲突分支都不再让状态栏闪成「正在读取文件…」。「撤销改动 / 重新载入」（`discardEdits`）仍然无条件重载，丢弃编辑的语义不变。
- **验证**：[scripts/dom.mjs](../../scripts/dom.mjs) 新增 5 条：保存后状态栏是固定格式的时间戳；owner 以新 revision 刷新后不出现冲突条、时间戳仍在；保存后继续键入再刷新仍不弹冲突、键入内容留在文档里、状态栏仍是「未保存」。假 Host 的 `write` 现在把内容真的记到 `servedText`，否则「读回来的字节」无从谈起。
- **未验证**：真实实例里 change feed 的时序（评审待确认 1）。

### [P2][F2] `priority: 'builtin'` 只对「预览也声明了该后缀」的文件生效

- **处理**：部分处理——文档与测试改为如实描述实际行为；「任何文件都先开预览」需要用户决定，见下。
- **位置**：[README.md:27-35](../../README.md#L27-L35)、[README.md:149-156](../../README.md#L149-L156)、[scripts/verify.mjs:546-550](../../scripts/verify.mjs#L546-L550)
- **做法**：
  - README 用表格写清两类文件各自的默认渲染器：预览已声明该后缀的（`.md`、`.json`、`.py`、`.ts`、`.log`、`.csv`、图片、PDF、Office…）用预览自己的查看器；只有本插件声明的纯文本后缀（`.txt`、`.text`、`.lock`、`.gitignore` 等）默认进编辑器。并说明原因：纯文本查看器是预览追加在末位的兜底、不参与后缀匹配，插件侧无法让它排到编辑器前面。
  - `verify.mjs` 的断言从「`priority` 是 builtin」扩成两条并写清语义：同后缀竞争时预览的查看器在前（`priority === 'builtin'`），只有本插件声明的后缀仍默认进编辑器（`extensions` 含 `txt`）。后者在声明变化时会变红。
- **未处理的部分**：要让 `.txt` 也先开纯文本预览，插件侧只有一条路——不声明这些后缀，代价是它们从渲染器下拉里消失、用户无法再用编辑器打开。这是一个产品取舍，已请用户决定；2026-12-05 用户选择保持现状（`.txt` 等仍默认进编辑器），因此声明与文档都不再变动。若以后改为「先预览」，需要同时删掉这些后缀的声明并改写本节。

### [P2][F3] 绝对路径仍以「会话工作区可解析」为前提

- **处理**：已修复。
- **位置**：[src/host/workspace-path.js:103-135](../../src/host/workspace-path.js#L100-L135)
- **做法**：`isAbsolute(path)` 提到最前。绝对路径直接 `resolve` 后规范化，完全不碰 `workspaceRootOf` 与 `realpath(workspace)`；只有相对路径才解析工作区。工作区根目录的「不接受」判断只在工作区已知时生效，文件系统根始终拒绝。
- **验证**：[scripts/verify.mjs](../../scripts/verify.mjs) 新增 2 条：`session-3` 的工作区目录不存在时，绝对路径仍读到内容（200）；同一会话的相对路径仍是 `404 unknown-session`。

### [P2][F4] 围栏移除后没有替代边界，也没有风险说明

- **处理**：按评审建议 (a) 处理——记录为设计决定。
- **位置**：[README.md:336](../../README.md#L336)（已知边界）、[src/index.js:1-18](../../src/index.js#L1-L18)（模块注释）
- **做法**：README 的「已知边界」新增一条：该路由的边界只有认证、没有位置限制，任何能以 owner 身份访问 GUI 的客户端都能读写该用户有权访问的任意文件（含 `%USERPROFILE%\.dsh` 凭据、shell 启动脚本），且它直接用 `node:fs`，部署层面的文件系统策略拦不到；把 GUI 暴露到不可信网络前应先考虑这一点。`src/index.js` 的模块注释同步改写。
- **未处理的部分**：评审建议 (b) 的可选围栏（`workspaceOnly` 之类的配置开关）没有做。当前没有真实需求驱动它，而它会给路由增加一条与「编辑器能打开任意文件」相冲突的配置分支；按「抽象由实际需求驱动」，等有人真的需要收窄时再加。

### [P3][F5] CR 与 CRLF 打平时选 CR

- **处理**：已修复。
- **位置**：[src/client/line-endings.js:44-50](../../src/client/line-endings.js#L44-L50)
- **做法**：条件改为两个都必须是严格多数——`crlf > lf && crlf > cr` 选 CRLF，`cr > lf && cr > crlf` 选 CR，其余（含任何平局）保持 LF。与「CR 必须严格多数、平局偏 LF」的注释一致。
- **验证**：`verify.mjs` 新增「行尾识别」小节 6 条，纯模块从 `src/` 直接 import：CRLF / LF / CR 各一条、CRLF 多数一条、**CRLF 与 CR 打平落 LF** 一条、空文件一条。

### [P3][F6] 写目录返回 500 `io-error`，README 错误码表写 404

- **处理**：已修复。
- **位置**：[src/host/text-file.js:149-158](../../src/host/text-file.js#L149-L158)、[README.md:72-81](../../README.md#L72-L81)
- **做法**：`statRegular` 返回 `undefined` 后再 `stat` 一次判 `isDirectory()`，是目录就返回 `not-found`，与读一致；不再走到 rename 才报 I/O 错误。README 的错误码表拆成两行：目录/不存在的路径/指向目录的链接 → `404`；工作区根与文件系统根 → `400 bad-request`。
- **验证**：`verify.mjs` 新增「写目录报 not-found」一条。

### [P3][F7] `sessionPersistence.stat` 抛错时路由整体 reject

- **处理**：已修复。
- **位置**：[src/host/workspace-path.js:32-70](../../src/host/workspace-path.js#L32-L70)
- **做法**：`workspaceRootOf` 用 `try/catch` 包住 `persistence.stat`，失败返回 `{ code: 'io-error', message }`，路由因此始终以 JSON 失败体作答，客户端看到的是带原因的错误码而不是 `HTTP 400`。`workspaceRootOf` 同时从「返回路径或 undefined」改为「返回 `{ root }` 或 `{ code, message }`」，调用点少一层猜测。
- **验证**：`verify.mjs` 新增「persistence 失败答 io-error」一条（`session-5` 的 `stat` 注入 `EIO`）。

### [P3][F8] README 与源码注释里的残留

- **处理**：已修复。
- **位置**：README 第 9、12、27–35、78–81、151–156、200–201 行；[src/index.js:1-18](../../src/index.js#L1-L18)
- **做法**：流程图改为「点开文件 → 按预览的默认方式看 → 从下拉选编辑器」；「受限的写入通道」改为「供它读写的 Host 路由」；删除「只是排在后面」的说法，换成默认渲染器表格；「路径穿越/符号链接被拒」的段落改为「放行路径」的实测描述；`src/index.js` 的 `workspace-confined` / `path confinement` 改写为实际行为。`npm run build` 已重跑，`lib/index.js` 同步。

### [P3][F9] `bump-version` 的写顺序

- **处理**：已修复。
- **位置**：[scripts/bump-version.mjs:70-79](../../scripts/bump-version.mjs#L70-L79)
- **做法**：先写 `package-lock.json`，最后写 `package.json`。lock 不可写时 manifest 停在旧版本，不会出现「manifest 已进位、lock 没跟上」的状态。
- **验证**：现有的「缺 lock 时 manifest 不变」用例仍通过；「lock 写失败」这条路径没有构造（需要只读 lock 文件，在 Windows 上要额外改属性，收益不抵成本），代码顺序本身即保证。

### [P3][F10] `verify.mjs` 的「爬出工作区」用例写在 `%LOCALAPPDATA%`

- **处理**：已修复。
- **位置**：[scripts/verify.mjs:213-228](../../scripts/verify.mjs#L213-L228)
- **做法**：用例改用独立的 `session-4`，工作区建在 `mkdtemp()` 出的私有 base 下两层（`base/a/b`），目标文件在 `base/climbed.txt`，于是「上一级」仍在临时目录内；`finally` 删除整个 base 并从 `workspaces` 映射中移除该会话。

## 待确认项的处理

评审列出的 6 条待确认项均无新增代码改动：1（真实浏览器的保存后重载）与 2（子路径部署）、3（UNC/8.3）、4（`--minify` 产物）、5（`npm ci` / 真实 registry）属环境限制，6（`visibleSession` 的「唯一未隐藏」前提）已由本轮评审复核确认。

## 构建与测试

| 命令 | 结果 |
|---|---|
| `npm run build` | `built lib/client.js (1547 KiB) and lib/index.js + lib/host/` |
| `npm run verify` | `109/109 checks passed` + `61/61 DOM checks passed`，共 **170** 项（修复前 153），退出码 0 |
| `node --check`（`src/**`、`scripts/**`） | 全部通过 |
| `npm run build -- --minify` | 869 KiB；随后 `git checkout -- lib` 还原并重新构建默认产物 |
| `npm pack --dry-run` | 451.2 kB / 10 文件，`*.map` 不进包 |
| gzip -9（默认产物） | 409 KiB |

测试数量变化：

- `verify.mjs` 98 → 109：行尾识别 6 条、工作区已删除的绝对路径 2 条、写目录 1 条、persistence 失败 1 条、`priority` 断言拆成 2 条（净 +1）。
- `dom.mjs` 55 → 61：新增「保存后 owner 刷新」5 条、假 Host 的 `write` 落盘 0 条（改动既有辅助函数），加一条标签修正。

未自动验证：真实浏览器里的保存后重载与行号导航落点、真实下拉菜单的默认项、UNC/8.3、`npm ci`、真实 registry 发布、`--minify` 产物的运行行为。
