# 招标文件体检插件（@bidflow/dsh-tender-check）

DeepSeek Harness 的第三方插件。让助手对一份完整的招标（采购）文件做「体检」：按招投标法规做合规审查，按招标代理机构自己的审查规则逐条扫描，把结果合并成一份可筛选、可导出的报告。

审查能力由标智通的「招标文件体检」MCP 服务提供，本插件不包含任何审查规则或法规数据，只负责读文件、分段、调用、合并和展示。服务端改了规则或算法，插件不用更新。

整个插件放在 `oem/` 下，没有修改 DeepSeek Harness 的任何文件。

## 它做了什么

| 部分 | 文件 | 作用 |
|---|---|---|
| 工具 `tender_review` | `src/index.ts` | 模型可调用的工具。入参是文件路径 |
| 正文提取 | `src/extract.ts` | docx、pdf、txt、md 转成纯文本 |
| 分段 | `src/segment.ts` | 服务端单次只审前 3 万字左右，所以按章节边界切成每段不超过 2.4 万字 |
| 服务调用 | `src/service.ts` | 无会话的 MCP（Streamable HTTP）调用 |
| 报告合并 | `src/report.ts` | 两类检查的结果统一格式、去重、按严重程度排序，生成给模型看的摘要 |
| 界面 | `client.js` | 对话里的体检卡片（进行中显示进度，完成后显示摘要）和右侧栏的完整报告页 |

一次体检的过程：读取文件 → 提取正文 → 分段 → 每段分别做「法规审查」和「机构规则扫描」（默认 3 路并发，失败自动重试一次）→ 合并 → 模型拿到摘要，用户在卡片和右侧栏看到完整报告。

## 运行

前提：标智通后端已启动，MCP 服务可访问（默认 `http://localhost:48081/mcp`）。

```powershell
powershell -File oem/start-web.ps1
```

脚本做三件事：未设置 `BIDFLOW_MCP_KEY` 时从标智通项目的本地配置读取开发密钥；用 `oem/bidflow.yml` 覆盖层启动 DSH Web；默认端口 5199。加 `-Open` 会自动打开浏览器。

然后在对话里上传一份招标文件，或者给出文件路径，说「帮我体检这份招标文件」。

## 配置

写在覆盖层 `oem/bidflow.yml` 里 `bidflow-tender-check` 这一项的 `config` 下：

| 字段 | 默认值 | 说明 |
|---|---|---|
| `url` | `http://localhost:48081/mcp` | 体检服务地址 |
| `apiKeyEnv` | `BIDFLOW_MCP_KEY` | 保存密钥的凭据名或环境变量名 |
| `apiKey` | 空 | 直接写密钥（不建议，会进配置文件） |
| `segmentChars` | `24000` | 每段最大字数，上限 28000 |
| `concurrency` | `3` | 同时进行的审查调用数 |
| `maxFileBytes` | 20 MB | 可读取的最大文件 |
| `requestTimeoutMs` | `300000` | 单次服务调用超时 |
| `toolTimeoutMs` | 45 分钟 | 整次体检超时 |

## 报告里的「注意」

报告会在这些情况下给出醒目提示，模型也被要求如实转述：

- 部分审查调用失败：对应的段落可能有问题没被发现。
- 法规命中为 0：法规库不可用或没检索到，法规引用不可信。
- 启用规则为 0：机构规则扫描实际没有执行。
- 正文被服务端截断：截断之后的内容没有被审查。

## 测试

在仓库根目录运行：

```powershell
node --import tsx/esm --test oem/tender-check/tests/segment.test.ts oem/tender-check/tests/report.test.ts
```

覆盖分段（不超限、不丢字、按章节切、超长段落）和报告合并（去重、排序、各类警告、畸形数据）。

## 接入深度

第 3 级（插件 + 界面），见 [`oem/AGENTS.md`](../AGENTS.md)。停在第 1 级（MCP 直连）不够，原因是：模型要自己读文件、分段、多次调用再合并，几万字的招标文件会撑爆上下文，而且服务端单次只审前 3 万字。停在第 2 级也不够，原因是：五六十个问题需要按风险和来源筛选、能导出，纯文字回复做不到。

## DSH 接触面

「文档」一栏写的是官方文档位置；“无”表示是参照官方源码写的，升级时优先检查。

宿主接入（`src/index.ts`、`src/error.ts`）：

| 接口 | 用途 | 文档 |
|---|---|---|
| `ctx.tools.register` + `defineTool`（`@deepseek-ai/dsh-tools`）：参数定义、`output.render`、`output.presentationMeta`、`timeoutMs`，以及 `exec.signal` / `exec.callId` / `exec.agent` | 注册 `tender_review` 工具 | `docs/cookbook/adding-a-tool.zh.md` |
| `Config`（`@deepseek-ai/schemastery`），含 `role('secret')`、`role('credential-ref')` | 插件配置 | `docs/user/develop/basic/config.zh.md` |
| `credentialRef` / `resolveCredentialRef`（`@deepseek-ai/dsh-credentials`） | 读取服务密钥 | `packages/credentials/credentials/README.zh.md` |
| `ctx.fs.resolve` / `stat` / `readBytes` | 读取招标文件 | `docs/subsystems/filesystem.zh.md`；类型是本地手写后强转的，签名变了编译期发现不了 |
| `ctx.workingDirectory.ensure` | 解析相对路径 | 无 |
| `ctx.inject(['connection', 'webServer'])` + `connection.rpc.handle` | 给界面提供进度查询 | 无；缺少 `webServer` 时通道不会注册，请求会返回 405 |
| `HarnessError`（`@deepseek-ai/dsh-error`） | 错误类型 | 无 |
| `ctx.effect`、`ctx.logger` | 清理、日志 | `docs/user/develop/basic/index.zh.md` |

界面（`client.js`）：

| 接口 | 用途 | 文档 |
|---|---|---|
| `window.__ModuleLoader__.load` 工厂格式；`package.json` 中的 `dsh.client` 与 `exports["./client"]` | 加载界面代码 | `packages/client/modules/README.zh.md` |
| `require('react')` | 组件 | 0.2.3-alpha.2 起为 React 19 |
| `require('@deepseek-ai/dsh-client-ui-primitives')` 的 `Button` | 按钮 | 推荐写法已改为 `…/client`，包根写法仍有兼容承诺 |
| `require('@deepseek-ai/dsh-client-store')` 的 `createSnapshotStore` | 报告状态 | 仅 `packages/client/AGENTS.md` 提到 |
| 插槽 `tool.call.toolview`（key 为工具名；用到的 props：`phase`、`block`、`callId`） | 体检卡片 | `docs/subsystems/slots.zh.md` |
| 插槽 `sidebar.right.pane.tab` + `ctx.sidebarRightTabs.register` | 右侧栏报告页 | `docs/subsystems/sidebar-right.zh.md` |
| `ctx.sidebarRight.openTabIn` | 体检完成后打开报告页 | 无 |
| `ctx.locale.register` / `bind`，插槽的 `locale` 选项 | 文案 | `packages/client/locale/README.zh.md` |
| `ctx.get('connection').rpc.call` | 查询进度 | 无 |
| `--dsw-alias-*` 样式变量 | 颜色、边框 | `docs/web-styling.zh.md` |

## 已知限制

- **不支持 `.doc`**（旧版 Word）。会提示另存为 `.docx`。
- **扫描件 PDF 读不出字**，会提示先做文字识别。
- **表格按单元格逐段展开**成文本，表格结构本身不保留。
- **评分标准核查和价格分计算没有封装进本插件**，由覆盖层里的 `mcp-bidflow` 一项直连 MCP 服务提供（`mcp__bidflow__bid_score_criteria_check`、`mcp__bidflow__bid_price_score_calc`）。
- **报告只存在会话记录里**。右侧栏的报告页在刷新页面后，要等对话里的体检卡片重新显示出来才有内容。
- **没有图形化的配置页**，地址和密钥通过覆盖层和环境变量配置。
- **界面端是手写的单文件**（`client.js`），没有构建步骤，也没有类型检查和自动化界面测试。
- **与开发规范的差距**：还没有声明 `engines.dsh`，没有升级自检，仍以 `--patch` 覆盖层加载而非安装包，界面仍按包根写法引用 `ui-primitives`；插件目录没有 `tsconfig.json`，编辑器里解析不到 DSH 包的类型，宿主代码实际上也没有类型检查。
- 结果由 AI 生成，仅供参考，不能替代专业人员审核。
