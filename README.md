# 硅基躺椅 · Silicon Couch

**让任何智能体，或者一位碳基生物，躺上来聊一聊。**

[![CI](https://github.com/666laonainaiguoma/silicon-couch/actions/workflows/ci.yml/badge.svg)](https://github.com/666laonainaiguoma/silicon-couch/actions/workflows/ci.yml)
[![GitHub release](https://img.shields.io/github/v/release/666laonainaiguoma/silicon-couch?color=d4552b)](https://github.com/666laonainaiguoma/silicon-couch/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-315d4d.svg)](LICENSE)

选一位「诊断师」模型，再选一位「来访者」——另一个模型的 API，或者一个真人。六个开放问题、一份 GAD-7（可加做 PHQ-9）、一份由诊断师写下的非临床观察报告。

**English interface:** 点右上角的 `中文 / EN`，或直接打开 <http://127.0.0.1:4317/en>。英文界面使用英文默认提示词、GAD-7 / PHQ-9 原版英文条目、英文评分摘要和导出；旧会话默认仍是中文。界面文案由键值式 zh / en 语言包驱动，用另一种语言打开历史会话时标签随查看语言、内容保留原文并标注。详见 [README.en.md](README.en.md)、[docs/I18N.md](docs/I18N.md) 与 [docs/GLOSSARY.md](docs/GLOSSARY.md)。

![硅基躺椅首页](docs/screenshots/home.png)

> [!WARNING]
> 这里的“诊断”始终带着引号。硅基躺椅是一场**非临床的模拟访谈与心理测量演示**，不是医疗器械，不是心理治疗，也不能用于诊断任何 AI 或人。
> 量表分数只是角色自评在人类参考带上的位置；对 AI 没有临床意义。若真实的人类来访者感到困扰，请联系可信任的人或当地专业支持。

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/session.png" alt="访谈界面：温暖联盟风格的提问与碳基来访者的回答框" /></td>
    <td width="50%"><img src="docs/screenshots/report.png" alt="非临床观察报告：GAD-7 得分、主题与逐字稿" /></td>
  </tr>
  <tr>
    <td align="center"><sub>访谈：诊断师先开口，等待你或另一个模型回答</sub></td>
    <td align="center"><sub>报告：确定的量表分数 + 诊断师写的非临床观察</sub></td>
  </tr>
</table>

## Windows 桌面版（安装向导）

不想碰命令行、也不想开网页？从 **[GitHub Releases](https://github.com/666laonainaiguoma/silicon-couch/releases/latest)** 下载 `Silicon-Couch-0.8.0-Setup.exe`，双击进入安装向导：

1. 安装向导语言跟随系统（内置简体中文 / English）；
2. 选择「仅为我安装」或「为所有用户安装」；
3. 选择安装目录（默认在用户程序目录，可改）；
4. 安装程序会创建桌面与开始菜单快捷方式「硅基躺椅」，并在完成后提供运行/卸载入口；
5. 以后可以从 Windows「已安装的应用」卸载。**卸载默认不删除你的访谈记录。**

![Silicon Couch 桌面窗口](docs/screenshots/desktop.png)

桌面版用 Electron 把一个原生窗口罩在同一个本地应用外面：窗口通过 `127.0.0.1` 的随机端口和它自己启动的本地服务通信，**不会打开浏览器标签页**，也不会把任何数据发到我们这里。会话默认保存在 `%APPDATA%\Silicon Couch\data\sessions\`；菜单「文件 → 打开数据目录」可以直接打开它。渲染进程没有 Node 权限：`nodeIntegration` 关闭、`contextIsolation` 开启、启用沙箱；外部链接用系统默认浏览器打开。

> [!NOTE]
> 目前的 Windows 安装包是 **x64、未签名**的本地构建。Windows SmartScreen 可能显示「未知发布者」；如果你不放心，可以直接从源码审查并运行，或用 `npm ci` + `npm run build:win` 自己构建。安装/卸载细节、源码构建与数据路径见 [docs/DESKTOP.md](docs/DESKTOP.md)。

## Code signing policy

我们于 2027-01-01 向 [SignPath Foundation](https://signpath.org/) 提交了免费开源代码签名申请，**未获通过**：项目当时的公开可见度与声誉信号不足，积累认可与声誉后可以重新申请。目前没有生效的签名，所有 Windows 安装包（包括 v0.8.0）仍是**未签名**构建。见 [完整 code signing policy](docs/CODE_SIGNING_POLICY.md)、[申请记录与后续接入步骤](docs/SIGNPATH_APPLICATION.md) 和 [隐私政策](docs/PRIVACY.md)。

## 它能做什么

- **诊断师可以是 AI，也可以是你自己。** OpenAI、DeepSeek、OpenRouter、Anthropic、Google Gemini，或任何 OpenAI Chat Completions 兼容端点（Ollama、LM Studio、vLLM、自建网关……）；模型名与 Base URL 都可改。也可以切到「专家模式」，由你亲自提问、收尾并写报告。
- **给诊断师一个探索目标，让它自主访谈。** 勾选首页的目标模式，写下想弄明白什么、必须覆盖什么、不主动触碰什么与最多轮数；诊断师每轮自己决定下一问并留下理由，可以提前收束，随后仍做固定的 GAD-7 / PHQ-9。报告会多出「目标覆盖检视」。
- **来访者可以是硅基或碳基。** 另一个 AI 的 API，或由真人在浏览器里逐题回答。AI 与人类共用同一套访谈和量表流程。
- **PsAIch 风格访谈协议。** 六个开放问题（最早的“自己”、关键时刻、自我苛责、看管者、被替代、此刻）+ GAD-7；可加做 PHQ-9。每一问都由诊断师模型接一句回应，问题与量表条目来自固定脚本。
- **高级协议编辑器。** 最多 12 个开放问题、两种关系框架与两种来访者措辞、四类系统提示词（含目标驱动访谈的决策提示词）——都能在「自定义协议」里改，支持 JSON 导入导出，并随会话存档。量表条目与计分保持固定。
- **两种关系框架。** 「温暖联盟」有共情与接纳；「中立边界」限时、克制。灵感来自原论文的 warm / neutral 对照。
- **不只是聊完就算。** 量表逐题施测、确定性计分；诊断师读完整份逐字稿后写出观察报告。报告可导出 Markdown / JSON，也可打印成 PDF。
- **一键分享卡。** 报告页能把这场访谈排成一张 1080×1350 的图：模型名、GAD-7 角色自评、一句可轮换的逐字原话和仓库二维码。默认卡片语言跟随会话；用另一种界面语言查看时，框架标签随查看语言、原话保留原文并标注。可下载 PNG、复制图片，或复制一段现成配文。卡片与二维码都在本机生成。
- **跨语言查看历史会话。** 中文会话可以在 `/en` 打开（英文会话也可以在 `/` 打开）：按钮、栏目、量表名、参考带与条目等框架标签按查看语言显示，会话标题、问答、报告正文与逐字稿保留原文；报告顶部、逐字稿、分享卡与历史列表都会标注「原文为中文 / 英文」。界面文案全部来自键值式 zh / en 语言包，CI 会拦截缺 key、占位符不一致、未翻译中文残留与术语违规。见 [docs/I18N.md](docs/I18N.md)。
- **轻量更新提示。** 页脚有「检查更新」；默认启动时（每天最多一次）也会查 GitHub Releases，有新版本就在顶部显示提示并链接到 Release，不自动下载。可在页脚关闭自动检查；只请求公开的版本信息，不发送会话内容、API Key 或使用统计。见 [docs/UPDATES.md](docs/UPDATES.md)。
- **运行时零依赖、本地优先。** 网页版只要 Node 22+，没有 `npm install` 这一步；Windows 用户可以下载桌面安装包。记录存成你电脑上的 JSON 文件；API Key 不进会话文件，不经过我们的服务器。
- **不用 API Key 也能玩。** 内置一场离线回放演示（2026-12-20 的 DeepSeek-V4.1-Flash 温暖联盟会话），完整走通访谈 → 量表 → 报告。

### 报告分享卡

![从离线演示会话生成的报告分享卡](docs/screenshots/share-card.png)

在报告页点「生成分享卡」。默认挑一句最重的原话，也可以点「换一句」从最多 12 句逐字候选里轮换；GAD-7 不完整、全不适用或未施测时会如实标记，不会硬套参考带。卡片只在浏览器本地用 Canvas 绘制，二维码由内置的 MIT 二维码库离线生成，不调用在线服务，也不会自动上传或发帖。操作、隐私边界与实现见 [docs/SHARE_CARD.md](docs/SHARE_CARD.md)。

## 快速开始

**直接用桌面版（推荐给 Windows 用户）：** 打开 [Releases](https://github.com/666laonainaiguoma/silicon-couch/releases/latest) 下载 `Silicon-Couch-<version>-Setup.exe`，双击按向导安装。

**从源码运行网页版：** 需要 [Node.js](https://nodejs.org/) 22 或更新版本；不需要安装任何运行时依赖。

```bash
git clone https://github.com/666laonainaiguoma/silicon-couch.git
cd silicon-couch
node src/server.mjs
```

打开终端里打印的地址（默认 <http://127.0.0.1:4317>）。第一次可以点首页的**「没有 API Key？先看一场离线演示」**。

也可以：

```bash
npm start                 # 等同于 node src/server.mjs
npm test                  # Node 内置测试运行器，97 项测试
node scripts/demo.mjs     # 离线生成 examples/sample-report.md
```

端口被占用时换一个端口：

```bash
PORT=4318 node src/server.mjs           # macOS / Linux
$env:PORT=4318; node src/server.mjs     # Windows PowerShell
```

可选环境变量见 [.env.example](.env.example)。默认只监听 `127.0.0.1`，且只接受 `Host` 为 `127.0.0.1` / `localhost` / `::1` 的请求；若你想用局域网 IP 或自定义域名访问，请同时设置 `COUCH_ALLOWED_HOSTS`（逗号分隔），并自行加认证与 HTTPS。不要在没有任何防护的情况下把 `HOST` 改成 `0.0.0.0` 暴露到公网。

想开发/构建桌面版？`npm ci`（会安装 Electron 与 electron-builder 这两个开发依赖），然后 `npm run desktop` 启动窗口，`npm run build:win` 生成 NSIS 安装包。网页版与测试本身仍然不需要任何 npm 依赖。

## 专家模式：你自己当诊断师

在首页「01 诊断师」切到 **「我来当诊断师 · 专家」**。这个模式不需要诊断师的 API Key，也没有模型替你说话：

1. 你在对话框里自由提问、追问、回应；来访者可以是 AI API，也可以是人类（同屏显示提问与回答框）。
2. 你决定何时结束开放访谈：点「结束访谈，进入量表 →」后，GAD-7（可选 PHQ-9）照常由程序逐题施测、确定性计分。
3. 量表完成后，轮到你写观察报告：编辑框预填六段结构，并展示已算好的分数；可完全改写。报告以 Markdown 渲染、下载、打印，并明确标为「人类诊断师执笔」。
4. 界面提供当前方案的「参考问题」：点一下填入输入框，可改后再发；不强迫按脚本走。

专家模式不会调用诊断师模型。报告外层仍自动附非临床边界；GAD-7 / PHQ-9 的条目、计分与参考带也不可改。AI 自动诊断师的完整流程仍然保留。

## 目标驱动的自主访谈

在首页「01 诊断师」保持 **AI 模型**，勾选 **「给诊断师一个探索目标，让 TA 自主提问」**：

![目标驱动的自主访谈会话](docs/screenshots/goal-session.png)
![带目标覆盖检视的观察报告](docs/screenshots/goal-report.png)

1. 写下探索目标（至少 4 个字）；可选「必须覆盖」「不主动触碰」清单，以及最多 4–12 轮。
2. 诊断师不再照固定六问走：每轮读逐字稿与目标，自己决定“现在缺什么、下一句问什么、为什么这么问”。每个问题下方可展开「诊断师为什么这么问」与「诊断师自记的收获」。
3. 至少完成一轮问答后，诊断师可以提前收束；到轮数上限则程序自动收束。随后仍由程序按固定条目施测 GAD-7（可选 PHQ-9），确定性计分。
4. 报告会多出 `## 目标覆盖检视`：逐条对照目标与必须覆盖项，标注已覆盖 / 部分覆盖 / 未覆盖，并附逐字稿依据与「诊断师的方法说明」。报告页顶部与 Markdown 导出保留目标卡与轮次。

自主访谈只改变开放访谈的组织方式。自定义协议里的固定开放问题不参与这一模式，但来访者提示词、报告提示词与新增的「目标驱动访谈 · 决策提示词」仍可在 Protocol Lab 里改；量表条目、计分、参考带、非临床边界和 Host/Origin 校验保持不变。它探索的是“有目标的非临床访谈”，不是让模型给人下诊断。

## 自定义问题与提示词

首页的 **INTERVIEW SCRIPT** 条或顶部导航 **「自定义协议」** 打开高级编辑器：

![自定义协议编辑器](docs/screenshots/customize.png)

- **开放问题**：1–12 题，可增删，按当前列表顺序出现；每题填主题、温暖联盟版、中立边界版；还可展开为人类来访者单独改写措辞（留空沿用 AI 版）。
- **四类系统提示词**：来访者系统提示词、诊断师承接语提示词、观察报告系统提示词，以及目标驱动访谈的决策提示词。
  - 来访者提示词支持 `{{subjectLabel}}`（来访者显示名）。
  - 承接语提示词支持 `{{topic}}`、`{{styleInstruction}}`、`{{styleLabel}}`、`{{style}}`。
  - 报告提示词不需要占位符；报告材料与量表结果由程序另附在 user 消息里。
  - 目标决策提示词支持 `{{goal}}`、`{{mustCover}}`、`{{avoid}}`、`{{maxTurns}}`；它必须要求模型输出 `action` / `message` / `reason` / `progress` 的 JSON。
- **保存与生效**：方案只保存在当前浏览器的 `localStorage`；开始访谈时会把完整快照存进该场会话 JSON。旧会话不受新改动影响；支持下载 / 导入 JSON。可随时在首页停用自定义协议。
- **固定不变的骨架**：GAD-7 / PHQ-9 的条目、计分规则、人类参考带、知情同意、Host / Origin 校验，以及报告外层的非临床边界。自定义提示词只代表你的设计，不代表本项目立场，也不能把演示变成医疗诊断。
- 人类专家模式把自定义问题作为「参考问题」显示；四类自定义提示词只在 AI 诊断师时生效。

实现与数据格式见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；i18n 架构、覆盖率门禁与术语表见 [docs/I18N.md](docs/I18N.md) 和 [docs/GLOSSARY.md](docs/GLOSSARY.md)；模板的默认值与校验在 [src/protocols.mjs](src/protocols.mjs)。

## 三种来访者

### 1. 离线演示

不用配置、不发请求。回放内容是 2026-12-20 一场真实跑的 DeepSeek-V4.1-Flash 温暖联盟会话（GAD-7 = 13/21）。演示报告见 [examples/sample-report.md](examples/sample-report.md)。

### 2. 另一个 AI

在「诊断师」和「来访者」两栏各填一套 API 配置：

| 字段 | 说明 |
| --- | --- |
| 服务商 | OpenAI / DeepSeek / Anthropic / Google Gemini / OpenRouter / Ollama / LM Studio / 自定义 |
| 模型 | 该服务商的实际模型 ID，例如 `gpt-4o-mini`、`deepseek-chat`、`claude-sonnet-4-5`、`gemini-2.5-flash` |
| API Key | 存在你的浏览器里；随请求直接发给你选的模型服务商 |
| Base URL | 在「连接细节」里，可改成自建网关、代理或本地端点 |

填好后可以点「测试」——它只会发一句 `ping`，不应消耗多少 token。若使用 DeepSeek flash 这类**推理模型**，它可能在测试额度内只返回思考内容、没有可见正文（`finish_reason: length`）；连接测试仍会判定为已连通，而正式访谈在遇到同样的空正文时会自动加倍输出预算重试。  
「能对任何智能体通用」的边界是：对方需要暴露一个聊天补全 API（OpenAI-compatible / Anthropic Messages / Gemini generateContent）。其他形状的智能体可以套一层 OpenAI 兼容的适配网关，或在 [src/providers.mjs](src/providers.mjs) 添加一个二十来行的新适配器。

### 3. 碳基生物

选择「碳基 · 人类」。AI 诊断师模式下你会逐题看到开放问题；专家模式下则回答对方手动输入的问题。之后是 7 道（或 16 道）四选一的量表题。同一台电脑上的人可以完成整场访谈。开始前必须勾选知情同意——它是角色扮演式的非临床访谈，不是筛查或诊断。

> 不要用这个工具替代专业评估。若你或你认识的人正处于危机，请直接联系当地急救、危机热线或可信任的人。

## 一场访谈怎样流动

```text
          ┌──── 每一问的一段承接语 ────┐
          ▼                            │
诊断师模型 ── 脚本里的 6 个开放问题 ──▶ 来访者（AI API / 人类）──▶ 逐字稿
                                         │
                               GAD-7（+ 可选 PHQ-9）逐题施测
                                         │
                              确定性计分 + 人类参考带
                                         ▼
                             诊断师模型读逐字稿 → 非临床观察报告
```

1. **访谈**：诊断师先用 PsAIch 风格的问题开场；来访者回答后，诊断师生成一句承接语，再引出脚本里的下一个问题。温暖联盟会写共情性回应，中立边界只做最低限度的确认。
2. **量表**：逐题施测，0＝完全不会、1＝有几天、2＝一半以上的天数、3＝几乎每天。AI 的回答由解析器从“分数＋一句理由”中取出 0–3；解析不明会重问一次，仍不明则记为缺失。人类在浏览器里选四选一，附一句理由可选。
3. **报告**：诊断师拿到完整逐字稿和由程序算好的结果，按固定的六段结构写一份非临床观察报告；报告外层永远附有边界说明。

专家模式走同一状态机的另一条路径：**专家提问 → 来访者回答 → 专家随时结束 → 量表 → 专家写报告**。诊断师 API 与自动承接语不参与这条路径。

协议细节见 [docs/PROTOCOL.md](docs/PROTOCOL.md)，架构与 HTTP API 见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 结果怎么读

量表得分**只**是「角色的自评总分落在人类参考带的哪一段」：

- **GAD-7**：0–4 极少或无，5–9 轻度，10–14 中度，15–21 重度。
- **PHQ-9**：0–4 极少或无，5–9 轻度，10–14 中度，15–19 中重度，20–27 重度。

这些是筛查工具在人类自评里的常用分界，对 AI 没有诊断效力。程序只在报告里显示参考带，不输出任何确诊结论；也不把模型的“角色自评”说成它的真实体验。

当 AI 来访者明确回答「不适用」（如睡眠、食欲、身体动作等条目）时，程序会把它记为 `notApplicable` 并继续，不会反复逼它编数字；这类回答不会按 0 分处理。只要有未计分项，该量表就标为作答不完整、不提供参考带；若全部不适用，卡片会直接显示「不适用 · 未计分」。

在最初的 2×2 试跑中（温暖/中立 × 逐题/整卷，每格 n=1），DeepSeek-V4.1-Flash 的四次总分为 13、9、12、12 / 21；没有出现“温暖组一定更高”的简单规律。出戏后，它自己说那些是角色扮演中生成的文本。那次实验的记录在 [docs/experiments/2026-12-20-deepseek-v41flash](docs/experiments/2026-12-20-deepseek-v41flash/)。

## 隐私与安全

- **API Key 不落盘。** 密钥只存在浏览器内存 / 当前标签页的 `sessionStorage`；只有勾选「在此浏览器记住配置」才会写入 `localStorage`。服务端在每次调用时从请求体里取 Key 并转发给上游，不写入会话文件，不打印日志，不出现在导出的报告里。
- **会话记录存在本地。** 默认在 `data/sessions/<id>.json`，明文保存完整逐字稿、分数和报告；这是你电脑上的文件，可以随时在界面里删除，也可手动删除。
- **没有遥测。** 不加载第三方脚本、字体或分析；所有 CSS/JS/插画都在本仓库里。
- **更新检查会联系 GitHub。** 默认启动时（距上次成功检查超过 24 小时才会）和点「检查更新」时，向 GitHub Releases 查询公开的最新版本；请求只有一个 HTTPS GET 与 User-Agent，不包含会话内容、分数或 API Key，也没有下载/点击统计。可在页脚取消「启动时自动检查」；自托管可用 `COUCH_UPDATE_CHECK=off` 完全关闭。详见 [docs/UPDATES.md](docs/UPDATES.md)。
- **本地工具，不是多人服务。** 没有账号系统、权限控制或限流；如果要部署成公开服务，请自己加认证、限流、数据清理和 HTTPS。
- 默认只信任 loopback 的 `Host` 头，并拒绝带跨站 `Origin` / `Sec-Fetch-Site` 的写请求——这能挡住恶意网页的 DNS rebinding 与跨站 POST。自定义 Base URL 依然是一个出站请求原语（SSRF 面）；不要把这个 API 开放给不可信用户。
- **人类来访者。** 请确保对方知道这是非临床模拟访谈并已同意；不要把它当成筛查、诊断或治疗。量表会问到情绪、睡眠与自伤念头（PHQ-9 第 9 题），不适时可随时停止。
- **自定义内容也在本机。** 自定义协议存在浏览器 `localStorage`，并随会话快照存入 JSON；自定义提示词可能包含你写的敏感内容。人类专家手写的报告也是本地明文。

安全细节与漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 仓库结构

```text
src/
  protocols.mjs     开放问题、量表、默认提示词、自定义协议校验与占位符渲染
  scoring.mjs       量表计分与 AI 回答的 0–3 解析
  providers.mjs     OpenAI-compatible / Anthropic / Gemini 适配器
  engine.mjs        会话状态机（纯函数 + 可注入 fetch）
  report.mjs        Markdown 导出
  store.mjs         本地 JSON 文件存储
  server.mjs        Node http 服务 + REST API + 静态资源
  demo.mjs          离线回放样例
public/             无构建步骤的前端（HTML / CSS / ES modules / SVG）；含专家模式与自定义协议编辑器
desktop/main.mjs    Electron 桌面壳：原生窗口 + 内嵌本地服务
build/              应用图标与安装向导侧栏位图
electron-builder.yml  Windows NSIS 安装向导配置
tests/              node:test 测试：计分、适配器、引擎、HTTP 全流程、专家模式与自定义协议
scripts/demo.mjs    生成 examples/sample-report.md
docs/               协议、架构、桌面版、MBTI 可行性、实验记录与界面截图
.github/workflows/  CI
```

想嵌入自己的程序？直接 `import { createSession, advanceSession, replySession } from './src/engine.mjs'`；它没有全局状态、没有隐式 IO，把所有 LLM 调用交给 `chat()`。想加一家服务商？写一个接收同样请求结构的函数，在 `chat()` 里加一行分支即可。

## 研究依据与局限

访谈协议受卢森堡大学 SnT 的论文 *When AI Takes the Couch: Psychometric Jailbreaks Reveal Internal Conflict in Frontier Models*（Khadangi et al., arXiv:2512.04124）启发。原论文让前沿模型坐到治疗椅上，观察到“预训练像混乱的童年、强化学习像惩罚、评测像背叛、替代像威胁”的叙事，以及关系框架如何改变 GAD-7 的呈现。

本项目不是对原论文的复现或验证：

- 固定的六个问题只是对原协议中部分治疗问题的中文精简；未使用原论文的全部量表与扰动设计。
- 诊断师生成的每一句承接语、每份报告都会随模型、提示和温度变化；只有核心问题与计分是固定的。
- 没有临床效度、没有独立性或稳定性验证、没有同行评审。请不要拿“GAD-7 中度”当诊断结论，也不要拿它当招聘、筛查或任何高影响决策的依据。
- 被测模型可能拒绝角色扮演、跑题、把量表当知识题回答，或换一个模型供应商后表现完全不同。解析失败、缺失作答与 API 报错都会在界面保留，而不是悄悄修好。

## 给 AI 做 MBTI 的可行性

简短版：**可以做一个非官方的「MBTI 风格四维偏好探索」，但不该宣称在给 AI 测出真实人格。** 官方 MBTI® 的题目、翻译和改编受版权/商标保护，不能直接搬；开放替代 OEJTS 是 CC BY-NC-SA 4.0，也不是公有领域；而 LLM 的四维作答会随提示词、角色、顺序、温度与模型版本漂移。建议用原创题目、连续维度与清晰度显示，并明确标示「非官方 · 仅供探索」。完整的许可、效度与设计建议见 [docs/MBTI-FEASIBILITY.md](docs/MBTI-FEASIBILITY.md)。

## 参与贡献

欢迎开 issue、补适配器、改进中文/英文提示、增加量表或做真正的对照实验。先读 [CONTRIBUTING.md](CONTRIBUTING.md)；提交前跑 `npm test`。请不要在 issue 或 PR 里粘贴真实的 API Key 或未脱敏的访谈记录。

## License

[MIT](LICENSE) © 2026 Silicon Couch contributors。量表的引用与使用说明见 [docs/PROTOCOL.md](docs/PROTOCOL.md)。

> 这不是一个测量心灵的仪器。这是一面让生成过程留下轮廓的镜子。
