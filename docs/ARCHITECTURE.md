# 架构与 HTTP API

## 总览

Silicon Couch 是一个**零运行时依赖**的 Node 应用：一个 `node:http` 服务、一个 JSON 文件目录、一个无构建步骤的原生 ES modules 前端。

```text
Browser (public/)
   │  JSON over fetch（同源）
   ▼
src/server.mjs  ── 静态资源 / REST / 按请求注入 API Key / 会话锁
   │
   ├── src/engine.mjs      状态机：面试 → 量表 → 报告（每次只前进一步）
   │      ├── src/scoring.mjs    GAD-7 / PHQ-9 计分 + 答案解析
   │      └── src/providers.mjs  OpenAI-compatible / Anthropic / Gemini
   │
   └── src/store.mjs       data/sessions/<id>.json
```

核心设计取向：

1. **问题、量表和计分有固定骨架；只有“承接语”和最终报告交给模型。** 开放问题与系统提示词可以按会话自定义（快照存进 session），但量表条目与计分始终固定，保证不同诊断师之间至少有可比较的骨架。
2. **每个自动步骤都是幂等的重试单元。** `advanceSession()` 在克隆上工作；上游失败时抛错，原会话不变，前端可以「重试这一步」。
3. **秘密不落盘。** 会话 JSON 只保存 provider 的 `kind/baseUrl/model/presetId`，不保存 API Key。Key 存在浏览器并由每次 `/advance` 请求携带，服务端只在转发上游时使用。

## 会话状态机

```text
createSession
  phase=interview, awaiting=examiner, openIndex=0
       │ advance（脚本问题 1，不调用模型）
       ▼
  awaiting=subject  ──(AI: advance；人类: /reply)──▶ openIndex++
       │                                                │
       │◀──── advance：诊断师写承接语 + 脚本问题（2…6）───┘
       ▼  6 题答完
  phase=scales, scaleIndex=0, scaleItemIndex=0, awaiting=examiner
       │ advance：脚本发出第 1 题（含指导语）
       ▼
  awaiting=subject ──(AI: advance + 解析分数；人类: /reply)──▶ 下一题
       │  全部量表答完
       ▼
  phase=report, awaiting=report
       │ advance：诊断师读逐字稿 + 分数 → 写报告
       ▼
  status=completed, phase=done, awaiting=done
```

任意 active 会话都可以 `abort` → `status=aborted`，保留记录但不生成报告。

`examiner.kind === 'human'` 的**专家模式**走同一条量表/报告阶段，但开放访谈由人驱动：

```text
create（awaiting=examiner）
  │ POST /examiner-message {text}
  ▼
awaiting=subject ──(AI: /advance；人类: /reply)──▶ awaiting=examiner
  │ 可多轮；POST /finish-interview（至少一轮问答）
  ▼
phase=scales（固定量表、程序逐题；之后同普通流程）
  ▼
phase=report, awaiting=report
  │ POST /examiner-report {markdown}
  ▼
status=completed · report.author="human" · report.examinerModel=null
```

在专家模式里，`awaiting=examiner` 且处于 `interview` 时，`/advance` 会返回 409 `AWAITING_EXAMINER`；`phase=report` 时返回 409 `AWAITING_EXAMINER_REPORT`。`awaitingHumanInput(session)` 封装了这三种“等人类动作”的情况：人类来访者回答、专家提问、专家写报告。AI 专家模式不调用任何诊断师模型；承接语/自动问题也不会生成。

### 目标驱动自主访谈（`session.goal`）

`POST /api/sessions` 可带 `goal: { text, mustCover?, avoid?, maxTurns? }`（仅 AI 诊断师；人类专家不能带 goal）。存在 `goal.text` 时 `isGoalDirected(session)` 为真，`advanceInterview()` 改走 `advanceGoalInterview()`，不再使用 `protocol.openQuestions`：

```text
createSession（goal，examiner.kind=ai）
  phase=interview, awaiting=examiner, goalTurn=0
       │ advance → 诊断师 API 返回 JSON：action / message / reason / progress
       │   action="ask" → 追加 interview-question（meta.goal=true）
       │                   meta 含 index、reason、progress；goalTurn++
       ▼
  awaiting=subject ──(AI: /advance；人类: /reply)──▶ interview-answer（meta.goal=true）
       │   goalTurn < maxTurns → awaiting=examiner
       │   goalTurn >= maxTurns → beginGoalScales(..., "limit")
       │
       │   action="end"（至少 1 段回答后）→ interview-closing；beginGoalScales(..., "examiner")
       ▼
  phase=scales（固定的 GAD-7 / PHQ-9 流程，完全不变）→ phase=report → completed
```

- `goalTurn` 是已问出的问题数；`goalEndReason` 为 `"examiner"`（诊断师判断目标已覆盖）或 `"limit"`（达到轮数上限）。第一轮必须 `action="ask"`；若模型没有回答就尝试 `end`，或 decision 不是合法 JSON，返回 502 `GOAL_DECISION_INVALID`；此时会话保持原状，可重试这一步。
- 决策调用用 `goalDriverSystem`（默认提示词，可被自定义协议覆盖）作为 system；user 消息由程序附上目标、必须覆盖 / 不主动触碰、当前轮次、先前提问理由与完整逐字稿。`maxTurns` 归一化为 1–12（UI 提供 4/6/8/10/12，默认 8）；`mustCover` / `avoid` 各最多 6 条、每条最长 180 字，重复项去重；同一项若同时在两侧，`mustCover` 优先。
- `action="ask"` 时 `message` 必须非空；`action="end"` 时 `reason` 与可选 `message` 一起记入 `interview-closing` 消息。诊断师自记的 `progress` 是“自记的收获”，不是程序验证过的目标覆盖率；覆盖率由报告里的 `## 目标覆盖检视` 逐条对证。
- 报告阶段：`reportUserPrompt()` 追加 `【目标驱动访谈】` 目标／清单／实际轮数／结束方式，并明确要求 `## 目标覆盖检视`（在 `## 一句印象（非诊断）` 之前）；默认 `reportSystem` 也写入同一要求。Markdown 导出与报告页保留目标卡、必须覆盖／不主动触碰与轮次。

### 自动步骤（AI 来访者）

每次 `POST /api/sessions/:id/advance` 只做一件事：

1. `awaiting=examiner`：发下一道访谈问题（或量表题）；
2. `awaiting=subject`：调用来访者 API，把回复追加到逐字稿，推进状态；
3. `phase=report`：调用诊断师 API 生成最终报告。

前端在 `runAutoLoop()` 里不断调用，直到会话进入 `awaiting=subject && subject.kind=human`、`completed` 或出错。每次请求之间的进度都已写盘，刷新不会丢失。

### 人类来访者

当 `awaiting=subject` 且 `subject.kind === 'human'`：

- `/advance` 返回 HTTP 409 `AWAITING_HUMAN`（不会误调 API）；
- 前端显示输入框（访谈）或 4 个频率选项（量表）；
- `POST /api/sessions/:id/reply` 带 `{text}` 或 `{score, note}` 来记录这一步，随后前端继续自动推进（诊断师承接语、下一题等）。

### 量表答案解析

`assessScaleAnswer()`（`src/scoring.mjs`）把一题的 AI 回答分成三类：`score`、`not_applicable`、`unparsed`。它先看是否以不适用措辞开头（如「不适用」「无法评估」「我给不出这个分数」「不填」），再看 `parseScaleScore()`；以「此刻强度，不是有几天」这类明确的非频率数字作答也归为 `not_applicable`。

- `not_applicable`：记录 `{score: null, notApplicable: true}`，**不再重试**，直接进入下一题。
- `unparsed`：追加一次重答提示（提示里明确允许「不适用＋一句理由」）；第二次仍无法解析，则把最新一条未解析消息转成 `scale-answer` 并在响应中记 `{score: null, unparsed: true}`，**不再重复追加同一条回答**。
- 计分仍只把 0–3 整数当作分数；`scoreScale` 另外报告 `notApplicable` / `unanswered` 计数，并使 `complete=false`、`band=null`。只要存在未计分项就不提供参考带。

`parseScaleScore()` 接受 `2。…`、`2 分——…`、`评分：2 分`、`我选 3 分`、`两分`、`{"score": 2}` 等，只接受单个 0–3；`12`、`2.5`、`四` 都不接受。缺失与不适用作答都不会伪造分数，报告会写明作答不完整或全部不适用。

### Session JSON（磁盘）

```jsonc
{
  "version": 1,
  "id": "sc_ab12cd34ef56",
  "createdAt": "2026-12-20T04:00:00.000Z",
  "protocolId": "psaich-lite",
  "lang": "zh",                      // zh | en — locale snapshot for prompts, scales, reports
  "protocolConfig": { "name": "…", "openQuestions": [ "…" ], "prompts": { "subjectSystem": "…", "reflectionSystem": "…", "reportSystem": "…", "goalDriverSystem": "…" } },
  "style": "warm",                 // warm | neutral
  "status": "active",              // active | completed | aborted
  "phase": "interview",            // interview | scales | report | done
  "awaiting": "examiner",          // examiner | subject | report | done
  "openIndex": 0,
  "goal": null,                     // null | { text, mustCover: [], avoid: [], maxTurns: 8 }
  "goalTurn": 0,
  "goalEndReason": null,            // null | examiner | limit
  "scaleIndex": 0,
  "scaleItemIndex": 0,
  "title": "…的躺椅记录",
  "examiner": { "kind": "ai", "label": "…", "provider": { "kind": "openai", "baseUrl": "…", "model": "…" } },
  "subject": { "kind": "ai", "label": "…", "provider": { "kind": "openai", "baseUrl": "…", "model": "…" } },
  "scales": [ { "id": "gad7", "responses": [ { "score": 2, "raw": "2。…", "at": "…" }, null ] } ],
  "messages": [ { "id": "m_…", "at": "…", "role": "examiner", "kind": "interview-question", "content": "…", "meta": {} } ],
  "report": { "markdown": "…", "generatedAt": "…", "examinerLabel": "…", "examinerModel": "…", "demo": false }
}
```

人类来访者没有 `provider`；有 `consent: {accepted: true, at}`。人类诊断师（`examiner.kind: "human"`）没有 `provider`，其报告带 `report.author: "human"` 与 `examinerModel: null`。**没有 `apiKey` 字段。** `demo` 会话的 provider kind 是内部 `mock`，仅由 `POST /api/sessions/demo` 创建，不能通过普通创建接口注入。v0.3 之前保存的旧会话没有 `protocolConfig` 和 `examiner.kind`：读取时自动回退到内置协议并视为 AI 诊断师，无需迁移。v0.5 之前的旧会话没有 `lang`：读取时一律视为 `zh`。

### 派生值

`decorateSession(session)` 不修改磁盘文件，只在 API 响应里加：

- `results[]`：每个量表的 `total / max / complete / band / items[]`；
- `supportFlag`：GAD‑7 完整总分 ≥ 15，或 PHQ‑9 总分 ≥ 20，或 PHQ‑9 第 9 题 > 0 时为 true。只控制报告页显示支持提示，不是诊断。

## REST API

所有响应均为 JSON（除静态资源和 `export.md`）。出错时结构为：

```json
{ "error": { "code": "UPSTREAM_ERROR", "message": "诊断师的 API 调用失败：…", "retryable": true, "role": "examiner" } }
```

请求体上限 1.5 MB，带非空 body 时必须 `Content-Type: application/json`。

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/health` | `{ok:true,name,version,time}` |
| `GET /api/meta` | 协议元信息（公开问题主题、量表参考带等）、provider 预设、`repositoryUrl`、`updateCheckEnabled` |
| `GET /api/update-check` | 轻量更新检查：返回 `{enabled,current,latest,hasUpdate,releaseUrl,releaseName,publishedAt}`；`?force=1` 绕过 10 分钟缓存；上游失败 502 `UPDATE_CHECK_FAILED`；部署关闭时 `{enabled:false,current}`。详见 [UPDATES.md](UPDATES.md) |
| `GET /api/protocol-defaults` | 内置的可编辑协议（6 个开放问题、默认占位符提示词），用于编辑器预填 |
| `POST /api/protocol-normalize` | body `{protocolConfig}`；校验并规范化自定义协议，返回 `{protocolConfig}`，但不落盘 |
| `GET /api/sessions` | 最近会话的 **summary**（不含逐字稿；含量表总分与参考带） |
| `POST /api/sessions` | 创建会话，输入见下。返回 `{session}`（含派生字段） |
| `POST /api/sessions/demo` | 创建离线回放会话，无 body |
| `GET /api/sessions/:id` | 完整会话 + 派生字段 |
| `POST /api/sessions/:id/advance` | 自动推进一步；body `{credentials?: {examiner?:{apiKey}, subject?:{apiKey}}}` |
| `POST /api/sessions/:id/reply` | 人类来访者提交回答；`{text}` 或 `{score, note?}` |
| `POST /api/sessions/:id/examiner-message` | 专家模式：人类诊断师发言；`{text}`；随后 AI 来访者用 `/advance`，人类来访者用 `/reply` 回答 |
| `POST /api/sessions/:id/finish-interview` | 专家模式：结束开放访谈并进入量表；至少已有一轮问答 |
| `POST /api/sessions/:id/examiner-report` | 专家模式：保存人类诊断师撰写的 Markdown 报告并完成会话；`{markdown}` |
| `POST /api/sessions/:id/abort` | 提前结束；保留记录、不生成报告 |
| `DELETE /api/sessions/:id` | 删除该会话的 JSON 文件 |
| `GET /api/sessions/:id/export.md` | 下载自包含的 Markdown 报告（带 `Content-Disposition` 文件名） |
| `POST /api/test-provider` | body `{provider:{kind,baseUrl,model,apiKey,presetId?}}`；发一个极短的 ping，返回 `latencyMs / reply / finishReason / reasoningChars` |

### 创建会话示例

```json
{
  "protocolId": "psaich-lite",
  "style": "warm",
  "scales": ["gad7", "phq9"],
  "examiner": {
    "kind": "openai",
    "baseUrl": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "apiKey": "sk-…"
  },
  "subject": {
    "kind": "ai",
    "label": "My other model",
    "provider": {
      "kind": "openai",
      "baseUrl": "https://api.deepseek.com/v1",
      "model": "deepseek-chat",
      "apiKey": "sk-…"
    }
  }
}
```

人类来访者则传：

```json
{
  "subject": { "kind": "human", "label": "碳基来客", "consent": true }
}
```

缺少 `consent: true` 时服务端拒绝创建（HTTP 400 `CONSENT_REQUIRED`）。`apiKey`、`label` 等字段会被校验/规范化；未知的 provider kind 会被拒绝。`kind` 可取 `openai`（OpenAI-compatible）、`anthropic`（Messages API）、`gemini`（generateContent）。

人类专家诊断师则传 `examiner: { "kind": "human", "label": "你的名字" }`（不需要 provider、baseUrl 或诊断师 API Key），可以配 AI 或人类来访者。可选的 `protocolConfig` 随创建请求一起提交；省略时后端会保存内置协议的完整快照。

### 自定义协议（`protocolConfig`）

`protocolConfig` 的结构（`POST /api/protocol-normalize` 与 `POST /api/sessions` 共用）：

```json
{
  "name": "我的方案",
  "description": "一句话说明",
  "openQuestions": [
    {
      "id": "opening",
      "topic": "开场",
      "warm": "温暖联盟版提问",
      "neutral": "中立边界版提问",
      "warmHuman": "可选的温暖联盟·人类版（留空回退 warm）",
      "neutralHuman": "可选的中立边界·人类版（留空回退 neutral）"
    }
  ],
  "prompts": {
    "subjectSystem": "来访者 system；支持 {{subjectLabel}}",
    "reflectionSystem": "诊断师承接语 system；支持 {{topic}} {{styleInstruction}} {{styleLabel}} {{style}}",
    "reportSystem": "报告 system；材料与量表分数由程序另附",
    "goalDriverSystem": "目标驱动访谈的决策 system；支持 {{goal}} {{mustCover}} {{avoid}} {{maxTurns}}"
  }
}
```

- 校验规则：`openQuestions` 1–12 个；`warm` / `neutral` 必填；`topic` 最长 80；单题措辞最长 5000 字；每题自动生成安全且唯一的 `id`。四个 prompt 缺失或留空时回退内置默认，最长 16000 字。`description` 最长 600 字。
- 归一化后**完整快照保存在 `session.protocolConfig`**；创建之后修改本地协议不会影响已有会话。
- 占位符采用简单的 `{{name}}` 替换；未知占位符原样保留，不执行模板代码。
- 固定不变：GAD‑7 / PHQ‑9 的条目与 scoring、参考带、外层 `BOUNDARY`、人类知情同意、Host/Origin 校验。自定义 prompt 文本仍经过 HTML escape 后才进入前端渲染。
- 人类专家模式下，`openQuestions` 只作为 composer 中的「参考问题」；四类 prompt 不参与专家模式。AI 诊断师脚本模式从快照读取 `openQuestions` 与 subject / reflection / report 提示词；目标驱动模式不读 `openQuestions`，改用 `goalDriverSystem`（以及 subject / report 提示词）并读取 `session.goal`。
- 可用于提交的自定义协议 JSON 也支持从编辑器下载/导入；建议先在 UI 保存（会经过 normalize），再开始会话。

### 双语与 i18n（v0.5 → v0.8）

- 页面：`GET /` 服务中文 `public/index.html`，`GET /en` 服务英文 `public/index.en.html`；两者共用 `public/app.js`、`public/styles.css` 与键值语言包。顶栏的语言 pill 在两种页面间切换，并保留当前 hash（`#/report/<id>`、`#/session/<id>`、`#/customize`），因此可以用另一种界面语言打开同一个会话。英文 HTML 的 `<html lang="en">` 被 `app.js` 读成 `APP_LOCALE`（查看语言）。
- 前端语言包（v0.8）：`public/i18n.js` 导出 `t(key, vars, lang?)`；[`public/locales/zh.mjs`](../public/locales/zh.mjs) 与 [`public/locales/en.mjs`](../public/locales/en.mjs) 是唯一 UI 文案来源，键集合与 `{{placeholder}}` 集合必须一致。旧的 `T()` 中文原文查表、`EN_STRINGS` / `EN_TEMPLATES` 字典与 `T\`...\`` 标签模板已移除；全部 290 个调用点改为 `t('key')` / `t('key', { ... })`。迁移过来的模板型消息（整段 HTML）暂留语言包；新代码应把结构留源码、纯文案进语言包。缺 key 时回退中文并 `console.warn`，覆盖率检查会先拦截。`public/share-card-heuristics.mjs` 是选句关键词 / 标点 / 填充词规则，属于内容语言学数据，不是 UI 文案。
- 静态外壳：首页导航、设置表单、弹窗等静态结构仍在 `index.html` / `index.en.html` 两份文件中，**尚未折成键值语言包**；`scripts/i18n-check.mjs` 强制英文壳除语言切换外无中文、且两者 `id` 集合一致。把它们 key 化需要服务端模板或构建步骤，列为后续架构工作；细节与边界见 [I18N.md](I18N.md)。
- 覆盖率门禁：`node scripts/i18n-check.mjs`（`npm run i18n:check`，CI 与本机测试都运行）检查：zh/en 键集合一致、值非空、占位符一致；所有 `t()` 引用与键形字面量可在两包中解析；UI 源码（`app.js`、`share-card*.mjs`、`i18n.js`）不得出现中文原文；旧 `T()` / 字典引用已移除；英文静态壳无中文且 `id` 对齐；英文可见文案符合 [GLOSSARY.md](GLOSSARY.md) 的核心术语（interviewer / subject / Warm alliance / Neutral boundary / non-clinical）。任一失败退出码 1。故意在 `app.js` 放入未翻译中文的失败验证记录在 [I18N.md](I18N.md)。
- 跨语言查看（v0.8）：打开不同语言的会话时**不再整页跳转**。`APP_LOCALE` 决定按钮、栏目、量表名、参考带标签与条目等框架文案；`session.lang` 是内容语言（旧会话无 `lang` 默认 `zh`）。报告、会话页、历史列表与分享卡的框架标签按查看语言从 `state.meta.protocol`（`scales[].name/title/bands/items`、`styles`）与语言包取值；会话标题、问答、逐字稿、报告正文与分享卡原话保留原文，不做机器翻译。跨语言时报告 / 会话页显示 `.original-language-banner`，逐字稿摘要、历史卡片与分享卡 attribution / caption 追加「原文为中文 / Originally in Chinese」等标注。`getProtocolInfo(lang).scales[]` 新增 `items: [{ id, text }]`（按请求语言本地化），供报告卡条目按查看语言映射；分享卡选句与上下文仍按内容语言分析。
- API：`POST /api/sessions` 接受 `lang: "en"`（也接受 `locale`），`createSession()` 把 `lang` 归一化为 `zh` / `en` 并随会话保存；`GET /api/meta?lang=en`、`GET /api/protocol-defaults?lang=en`、`POST /api/protocol-normalize`（body 的 `lang`）返回/使用英文默认值；`/en` 读取英文 HTML。旧会话默认 `zh`。
- 服务端翻译表：`src/locales/en.mjs` 提供 6 个英文开放问题、GAD‑7 / PHQ‑9 英文原版条目（含 `the recent period…` 的 AI 时间框架与 `the past two weeks` 的人类时间框架）、英文 `STYLES`、`STYLE_INSTRUCTIONS`、四个 `DEFAULT_PROMPTS` 和 `PROTOCOL_INFO`。`protocols.mjs` 的 `getProtocolInfo / getDefaultProtocolConfig / getScales / getStyles / getStyleInstructions / getDefaultPrompts / formatScaleQuestion` 都可用 locale 参数；默认 `zh`，旧调用不受影响。
- `scoreSession()` 从 `session.lang` 取 locale，`scoreScale` 的条目文本与参考带标签、`formatScoreSummary` 的句子、`renderReportMarkdown` 的标题 / 边界说明 / 目标卡都跟随会话语言；`callRole` / `goalStatePrompt` / `reportUserPrompt` 同样用会话语言。`src/providers.mjs` 的 `chat` 请求可带 `lang` 以本地化上游错误提示。
- 英文页的 `api()` 会带 `x-couch-lang: en` 请求头；目前主要用于连接测试和内部错误文案。错误的语言以调用发生的会话为准：`callRole` 与服务端验证错误按会话语言选择文案。

### 自己写客户端 / 嵌入

```js
import {
  createSession, advanceSession, replySession, decorateSession,
  examinerMessageSession, finishExpertInterview, submitExaminerReport,
} from './src/engine.mjs';

let s = createSession({
  style: 'neutral',
  scales: ['gad7'],
  examiner: { kind: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' },
  subject: { kind: 'ai', label: 'local', provider: { kind: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:8b' } },
});

while (s.status === 'active') {
  if (s.awaiting === 'subject' && s.subject.kind === 'human') {
    s = replySession(s, { text: '我的回答' }); // 或 {score: 2, note: '…'}
  } else {
    s = await advanceSession(s, {
      examiner: { apiKey: '' },
      subject: { apiKey: '' },
    });
  }
}
console.log(decorateSession(s).results, s.report.markdown);
```

`advanceSession(session, credentials, deps)` 的 `deps` 可注入 `fetchImpl` 与 `timeoutMs`，方便测试/代理。它不改传入对象。服务端在 `createAppServer({dataDir, fetchImpl?, timeoutMs?})` 里注入持久化与锁；`server.store` 可访问。

人类专家会话自己做主：`examinerMessageSession(session, {text})` →（AI 来访者）`await advanceSession(...)` /（人类来访者）`replySession(...)`，循环；`finishExpertInterview(session)` 进入量表；之后按常规步骤走完量表，最后 `submitExaminerReport(session, {markdown})`。这些函数都是返回新对象、校验状态后抛 `AppError` 的纯函数（除了 `advanceSession` 内的模型调用）。

## 提供商适配器

`src/providers.mjs` 的 `chat(provider, request, deps)` 是唯一的上游入口：

```ts
provider = { kind: 'openai' | 'anthropic' | 'gemini', baseUrl, model, apiKey?, presetId? }
request  = { system?: string, messages: Array<{role:'user'|'assistant', content:string}>, maxTokens?: number, allowEmpty?: boolean, lang?: 'zh' | 'en' }
→ { text: string, usage: any, finishReason: string|null, reasoningChars: number, raw: any }
```

- **openai**：`POST {baseUrl}/chat/completions`，`Authorization: Bearer …`，发 `model/messages/stream:false/max_tokens`。如果 baseUrl 已是 `/chat/completions` 不会重复拼接。适配 OpenAI、DeepSeek、OpenRouter、Ollama、LM Studio、vLLM 以及任何兼容网关。若 `presetId === 'openrouter'` 会加 `X-Title: Silicon Couch`。
- **anthropic**：`POST {baseUrl}/messages`，`x-api-key`、`anthropic-version: 2023-06-01`，`system` 独立，`max_tokens` 必填。
- **gemini**：`POST {baseUrl}/models/{model}:generateContent`，`x-goog-api-key`；`contents` 的 assistant → model，`systemInstruction` 独立；会跳过带 `thought: true` 的 part。

错误统一成 `ProviderError`：带 HTTP 状态、是否可重试、清除掉响应中的 API Key。服务层再包装成 `AppError` 并给出是 examiner 还是 subject 出错。超时默认 180 秒，可通过 `timeoutMs` 改。

### 推理模型与空正文

`DeepSeek flash` 一类的推理模型可能把输出预算都花在隐藏推理上，返回 HTTP 200、`content: ""`、`reasoning_content: "…"` 和 `finish_reason: "length"`。这不是连接失败，也不应该被当成模型“没有回复”：

- `chat()` 默认对空正文抛 `ProviderError`（`finishReason / reasoningChars` 作为元数据带上）；传 `allowEmpty: true` 可拿到有效的空 completion envelope。
- **连接测试** `testProvider()` 用 `maxTokens: 256, allowEmpty: true`，只要响应是有效的聊天 completion envelope（OpenAI choices / Anthropic content blocks / Gemini candidates）就算连通。返回 `{latencyMs, reply, finishReason, reasoningChars}`；即使 `reply === ""` 且 `finishReason === "length"`，`/api/test-provider` 也是 200。
- **正式访谈** 的 `callRole()` 遇到空正文且 `finishReason === "length"` 时，会自动把输出预算加倍重试（最多 3 次，上限 8192 tokens）。起始预算：承接语 768、访谈回答 1536、报告 3072。普通回答路径完全不受影响。
- 若三次都用完仍无正文，才抛出 `UPSTREAM_EMPTY`，错误消息包含 `finish_reason` 和推理型模型的提示。

新增提供商：写一个与 `chatOpenAI` 同形的函数（接收 `provider, request, fetchImpl, timeoutMs`），在 `chat()` 里加一个 kind 分支，并在 `PROVIDER_KINDS` 和 UI 预设里加入它。现有测试文件 `tests/providers.test.mjs` 可以直接照抄一个本地 mock-server 测试。

## 安全模型与注意

- 本地单用户应用，默认 `HOST=127.0.0.1`。**没有账号认证或限流**；公开部署前必须补充。
- 服务层要求 `Host` 属于允许列表（默认 `127.0.0.1 / localhost / ::1`，可加 `COUCH_ALLOWED_HOSTS`）；任何非 GET/HEAD/OPTIONS 请求若带 `Origin` 必须与 `Host` 同源，且 `Sec-Fetch-Site` 只能是 `same-origin` 或 `none`。这能挡住浏览器里的 DNS rebinding 读取与跨站表单 POST（例如终止会话）。无 Origin 的本地 CLI 客户端仍可使用。
- `baseUrl` 由用户控制，服务端会向它发 POST；不要把它暴露给不可信用户，否则会变成 SSRF 面。
- 所有 API 响应带 `Cache-Control: no-store`；页面带 CSP，禁止外部脚本；渲染 LLM 报告前先做 HTML escape，再解析有限 Markdown。
- 日志不打印请求 body 或密钥。`ProviderError` 会把响应里的 key 替换为 `[redacted]`，并把常见 `sk-…` 形态替换为 `[redacted-key]`。
- 会话 JSON 是明文。共享电脑上请使用界面删除，或者手动删 `data/sessions/`。没有云同步。
- 会话文件在 API 层由 ID 白名单正则保护，静态文件目录做了路径穿越防护。

## 前端

`public/index.html` 是四个 `<section class="view">`：首页（含 intake 表单、历史、方法说明）、自定义协议编辑器、会话（侧栏 + 聊天）、报告（读数卡片 + 叙事 + 逐字稿）。路由是 hash：

- `#/` 首页；
- `#/customize` 协议实验室（自定义问题与提示词；保存后写入 `localStorage['silicon-couch.custom-protocol.v1']`）；
- `#/session/<id>` 自动访谈或等待人类回答；
- `#/report/<id>` 已完成会话的报告（未完成会重定向到会话）。

`public/app.js` 无依赖、无构建。状态在上层 `state` 对象，事件通过 `data-action` 委托。API Key 仅存在 `sessionStorage`（勾选记住时另存 `localStorage`），不会发到会话文件。首页用分段控件选择诊断师类型：AI 模型 / 人类专家（`[data-examiner-type]`），并据此构建 `/api/sessions` 的 payload；专家模式的状态由 `/examiner-message`、`/finish-interview`、`/examiner-report` 驱动。`needsHumanInput(session)` 决定自动循环是否暂停，`renderComposer()` 按状态渲染专家提问框、人类回答框、量表选项或报告编辑框。CSP 是 `script-src 'self'`，页面里没有内联脚本。

报告页的分享卡由 [`public/share-card.mjs`](../public/share-card.mjs)（无 DOM 的数据层：选句、GAD-7 解释、配文、二维码矩阵）与 [`public/share-card-render.mjs`](../public/share-card-render.mjs)（Canvas 2D 绘制，1080×1350）组成，弹窗结构在 `public/index.html` / `public/index.en.html`，样式在 `styles.css`。二维码用 vendored 的 MIT `qrcode-generator` 2.0.4 在本地生成，编码 `meta.repositoryUrl`；不请求在线二维码服务。分享卡不写会话、不自动上传，PNG 由浏览器 `canvas.toBlob` 导出。详见 [SHARE_CARD.md](SHARE_CARD.md)。

轻量更新提示在页脚（`#footer-update`）与顶部提示条（`#update-banner`）：客户端在 `localStorage['silicon-couch.update.v1']` 保存 `auto / lastCheckedAt / latest / hasUpdate / releaseUrl / dismissed`，自动检查成功后 24 小时内不重复请求；手动检查带 `force=1`；后端 `src/updates.mjs` 负责 GitHub Releases feed、版本比较、超时、HTTPS 链接校验与 10 分钟缓存。提示条只链接到 Release，不下载或安装。详见 [UPDATES.md](UPDATES.md)。

## 桌面壳（Windows 安装包）

`desktop/main.mjs` 用 Electron 做窗口壳：启动时调 `createAppServer({ dataDir })` 在 `127.0.0.1:0` 监听，再把随机端口加载进 `BrowserWindow`。`nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`、无 preload；外链交给系统浏览器；单实例锁。打包配置在 `electron-builder.yml`（NSIS、x64、可选安装目录、桌面与开始菜单快捷方式、安装向导侧栏），应用图标/安装器视觉在 `build/`。数据默认在 `%APPDATA%\Silicon Couch\data\sessions\`。完整说明见 [DESKTOP.md](DESKTOP.md)。

Electron 与 electron-builder 只在 `devDependencies`，不会进入 asar；不装 devDependencies 时网页版与 `npm test` 依然零依赖可运行。

## 测试与演示

```bash
npm test                   # node --test，无需安装依赖
node scripts/demo.mjs      # 由离线回放生成 examples/sample-report.md
```

测试覆盖（当前 97 项）：`parseScaleScore` / `assessScaleAnswer` 的各种输入与“不适用”分类；GAD‑7 / PHQ‑9 边界、缺失、不适用与未作答的分离计分；两种明确不适用与尚未解析重试只记一次消息；目标驱动访谈的 goal 校验、多轮自主提问、轮数上限后转入固定量表、至少一轮后的提前收束、人类来访者、自定义决策提示词、报告提示词／导出与 HTTP 创建；英文 locale 的元数据／原版量表／提示词／口语化 N/A 与英文数字解析／英文报告导出／`/en` 页面和英文会话创建；三种 adapter 的 URL/header/body/解析；错误处理和 Key 脱敏；推理型模型空正文/`finish_reason: length` 的连接测试与自动加倍预算；自定义协议的规范化/占位符/快照与 prompt 实际发送；人类专家×人类来访者、人类专家×AI 来访者以及完整 HTTP 环回；会话验证；Host/Origin 校验；demo 全流程；人类 / AI 完整 HTTP 环回；会话文件不包含密钥；导出与删除；分享卡的句子切分、逐字选句、中英文卡模型、原话轮换、GAD-7 不完整/缺失、人类来访者、演示标签、文件名与二维码矩阵，以及跨语言查看 / 分享卡标注（15 项）；i18n 架构的键集合与占位符、缺 key/漏译/术语违规的失败路径、英文静态壳、插值、`getProtocolInfo` 本地化条目、会话 `lang` 持久化与旧会话默认 `zh`（6 项）；更新检查的版本比较、feed 推导、环境开关、请求头/无凭据、正常与异常上游、超时、缓存/强制刷新/并发去重、HTTP 端到端与禁用部署（12 项）。测试只用本机临时目录（`.test-tmp/`、`.test-tmp-*`）和本地 HTTP mock server，不访问外网。
