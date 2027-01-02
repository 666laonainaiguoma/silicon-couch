# 术语表（English copy glossary）

Silicon Couch 的英文界面、分享卡、英文静态页和英文提示词共用这一套术语。中文是源语言；
英文译文按这里的对应关系校对。**可见英文文案**必须遵守下表；代码标识符（schema、API 字段、
DOM id/class、文件名）不在此约束内，保留既有命名。

## 核心术语

| 中文 | English (use) | 不要使用 / 说明 |
| --- | --- | --- |
| 诊断师 | **interviewer** | 可见文案不要用 examiner；"examiner" 只保留在内部代码标识中：`session.examiner`、`/examiner-message`、`data-examiner-type`、`examinerModel` 等 |
| 人类诊断师 / 专家 | **human interviewer** / **human expert** | 不要用 human examiner |
| AI 诊断师 | **AI interviewer** | 不要用 AI examiner |
| 自主诊断师 | **autonomous interviewer** | 例如 "Goal-directed · Autonomous interviewer" |
| 来访者 | **subject** | 不要用 visitor、client、patient；"subject" 同时用于 AI 与人类来访者 |
| 碳基人类 / 硅基 AI | **carbon-based human** / **silicon AI** | 保持 "Silicon AI" 与 "Carbon-based human" 的大小写风格 |
| 温暖联盟 | **Warm alliance** | 第二个词小写 |
| 中立边界 | **Neutral boundary** | 第二个词小写 |
| 非临床观察 | **non-clinical observation** | 连字符保留；报告眉题使用 "NON-CLINICAL OBSERVATION" |
| 非临床 | **non-clinical** | 不要写 nonclinical |
| 非诊断 / 不是诊断 | **not a diagnosis** | 边界句里可用 "not a diagnosis or therapy" |
| 角色自评 | **role-play self-report** | 量表说明里固定使用 |
| 人类参考带 | **human reference band** | 简称 **reference band** |
| 量表 | **scale** | GAD-7 / PHQ-9 保留原名 |
| 条目 | **item** | 量表题目；"question" 留给开放问题 |
| 开放问题 | **open question** | 六个固定问题 |
| 逐字稿 | **transcript** | 不要用 verbatim log |
| 观察报告 | **observation report** | 报告页眉的 "SESSION REPORT" 保留 |
| 会话 | **session** | 一场访谈记录 |
| 边界说明 | **Boundary note** | 报告与导出里的标题 |
| 离线回放 / 回放 | **offline replay** / **replay** | 演示会话标为 "Offline replay sample" |
| 专家模式 | **Expert mode** | 人类诊断师主持的流程 |
| 目标驱动访谈 | **goal-directed interview** | 不要用 goal mode（可作 JSON 字段名） |
| 不适用 | **not applicable** | 量表作答明确标 N/A |
| 作答不完整 | **incomplete** | 量表结果未答完 |
| 未计分 / 未施测 | **not scored** / **not administered** | 区分全 N/A 与未施测 |
| 分享卡 | **share card** | 报告分享卡；"session report" 可作眉题 |
| 原文为中文 / 英文 | **Originally in Chinese / English** | 跨语言查看时标注会话原文；标题可用 **original language** |

## 内部标识符例外

以下名称是数据或路由的一部分，**不要**为了术语统一而重命名，也不出现在面向用户的英文句子里：

- `examiner`：会话 JSON / API 字段、`/examiner-message`、`/examiner-report`、`data-examiner-type`、CSS `.examiner-switch`、`examinerModel` 等。
- `subject` / `subjectAi`：会话 JSON / API 字段、`data-subject-type` 等；`subject` 与可见术语恰好一致。
- `protocolConfig`、`goalDriverSystem`、`examiner-report` JSON 等其余 schema 名称。

可见文案里的 `HUMAN EXAMINER` / `AI examiner` / `visitor` 都不应出现。`scripts/i18n-check.mjs`
会去掉 HTML 标签后扫描英文语言包与 `public/index.en.html`，发现这些词会让 CI 变红。

## 风格约定

- 英文按钮与动作优先用短句或动词开头：**Put them on the couch**、**Create share card**、**Check for updates**，避免逐字直译的长句。
- 标题用句首大写（sentence case），只有 **GAD-7**、**PHQ-9**、**Silicon Couch**、**GitHub**、**MIT** 等专有名词保留既定大小写；全大写的眉题 / 印章（如 `SESSION REPORT`、`NON CLINICAL`）是视觉组件，不在此列。
- 俏皮比喻只在语义清楚时保留；拿不准时换成直接的动作句。中文原意优先，其次英文自然度。
- 引用文案（原话、逐字稿、模型写的报告、自定义协议名）保留原文，**不翻译、不改写**；跨语言查看时通过界面标签和 "Originally in …" 标注说明。

## 校对范围

- `public/locales/zh.mjs` ↔ `public/locales/en.mjs`（键值语言包）
- `public/index.html` ↔ `public/index.en.html`（静态双语外壳；英文壳不得有中文，除语言切换）
- `src/locales/en.mjs`（英文提示词与量表说明）
- 文档 / README 的英文可见正文

自动检查：`node scripts/i18n-check.mjs`（也在 `npm test` 与 CI 中运行）。术语改动请同时更新本表。
