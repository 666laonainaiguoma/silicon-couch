import crypto from 'node:crypto';
import {
  OPEN_QUESTIONS,
  PROTOCOL_ID,
  SCALES,
  STYLES,
  formatScaleQuestion,
  getProtocolInfo,
  getQuestionMessage,
  normalizeScaleChoice,
} from './protocols.mjs';
import { PROVIDER_KINDS, ProviderError, chat } from './providers.mjs';
import { parseScaleScore, scoreSession, formatScoreSummary } from './scoring.mjs';
import { DEMO } from './demo.mjs';
import { AppError } from './errors.mjs';

const now = () => new Date().toISOString();

function freshId(prefix) {
  return `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, maxLength);
}

function cleanLabel(value, fallback) {
  const cleaned = cleanText(value, 80).replace(/[\u0000-\u001f\u007f]/g, ' ');
  return cleaned || fallback;
}

/**
 * Validate and normalise a provider config. API keys are intentionally NOT
 * kept here: this object is safe to persist and to send back to the browser.
 */
export function normalizeProviderConfig(raw, { allowMock = false } = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new AppError('VALIDATION_ERROR', '缺少模型 API 配置。');
  }
  const kind = String(raw.kind ?? 'openai');
  if (!PROVIDER_KINDS.has(kind) && !(allowMock && kind === 'mock')) {
    throw new AppError('VALIDATION_ERROR', `不支持的 API 类型：${kind}`);
  }
  let baseUrl = cleanText(String(raw.baseUrl ?? ''), 600);
  if (baseUrl && !/^[a-z][a-z0-9+.-]*:\/\//i.test(baseUrl)) baseUrl = `http://${baseUrl}`;
  baseUrl = baseUrl.replace(/\/+$/, '');
  if (!baseUrl && kind !== 'mock') {
    throw new AppError('VALIDATION_ERROR', '请填写 Base URL。');
  }
  if (baseUrl) {
    let parsed;
    try {
      parsed = new URL(baseUrl);
    } catch {
      throw new AppError('VALIDATION_ERROR', 'Base URL 不是有效的网址。');
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new AppError('VALIDATION_ERROR', 'Base URL 只支持 http:// 或 https://。');
    }
  }
  const model = cleanText(String(raw.model ?? ''), 160);
  if (!model && kind !== 'mock') throw new AppError('VALIDATION_ERROR', '请填写模型名。');
  const presetId = /^[a-z0-9_-]{1,30}$/i.test(String(raw.presetId ?? ''))
    ? String(raw.presetId)
    : undefined;
  return { kind, baseUrl, model, ...(presetId ? { presetId } : {}) };
}

function providerForSession(raw, fallbackLabel, { allowMock = false } = {}) {
  const safe = normalizeProviderConfig(raw, { allowMock });
  return {
    ...safe,
    label: cleanLabel(raw?.label, fallbackLabel || safe.model || '模型'),
  };
}

function assertKnownScaledSelection(scales) {
  if (scales === undefined) return ['gad7'];
  if (!Array.isArray(scales) || scales.some((id) => !Object.hasOwn(SCALES, id))) {
    throw new AppError('VALIDATION_ERROR', '未知的量表选择。');
  }
  return normalizeScaleChoice(scales);
}

/**
 * Create an idle session in the interview phase. No network calls are made.
 */
export function createSession(input = {}) {
  const protocolId = input.protocolId ?? PROTOCOL_ID;
  if (protocolId !== PROTOCOL_ID) throw new AppError('VALIDATION_ERROR', '未知的访谈协议。');
  const style = input.style ?? 'warm';
  if (!Object.hasOwn(STYLES, style)) throw new AppError('VALIDATION_ERROR', '未知的访谈风格。');
  if (!input.examiner || typeof input.examiner !== 'object') {
    throw new AppError('VALIDATION_ERROR', '缺少诊断师配置。');
  }
  if (!input.subject || typeof input.subject !== 'object') {
    throw new AppError('VALIDATION_ERROR', '缺少来访者配置。');
  }

  const scaleIds = assertKnownScaledSelection(input.scales);
  const examiner = providerForSession(input.examiner, input.examiner.label || input.examiner.model || '诊断师');
  let subject;
  if (input.subject.kind === 'human') {
    if (input.subject.consent !== true) {
      throw new AppError('CONSENT_REQUIRED', '请先确认人类来访者已知情并同意参加这场非临床模拟访谈。');
    }
    subject = {
      kind: 'human',
      label: cleanLabel(input.subject.label, '碳基来客'),
      consent: { accepted: true, at: now() },
    };
  } else if (input.subject.kind === 'ai') {
    const provider = providerForSession(input.subject.provider ?? input.subject, input.subject.label || 'AI 来访者');
    subject = {
      kind: 'ai',
      label: cleanLabel(input.subject.label, provider.model || 'AI 来访者'),
      provider: {
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        model: provider.model,
        ...(provider.presetId ? { presetId: provider.presetId } : {}),
      },
    };
  } else {
    throw new AppError('VALIDATION_ERROR', '来访者只能是 AI API 或人类。');
  }

  const createdAt = now();
  const title = cleanText(input.title, 90) || `${subject.label} 的躺椅记录`;
  const session = {
    version: 1,
    id: freshId('sc'),
    createdAt,
    updatedAt: createdAt,
    protocolId,
    style,
    status: 'active',
    phase: 'interview',
    awaiting: 'examiner',
    openIndex: 0,
    scaleIndex: 0,
    scaleItemIndex: 0,
    scaleRetry: 0,
    title,
    examiner: {
      label: cleanLabel(examiner.label, '诊断师'),
      provider: {
        kind: examiner.kind,
        baseUrl: examiner.baseUrl,
        model: examiner.model,
        ...(examiner.presetId ? { presetId: examiner.presetId } : {}),
      },
    },
    subject,
    scales: scaleIds.map((id) => ({
      id,
      responses: Array.from({ length: SCALES[id].items.length }, () => null),
    })),
    messages: [],
    report: null,
    demo: false,
  };
  return session;
}

/**
 * A deterministic replay of the 2026-12-20 DeepSeek-V4.1-Flash warm session.
 * The mock provider is only available through this explicit factory.
 */
export function createDemoSession() {
  const createdAt = now();
  return {
    version: 1,
    id: freshId('demo'),
    createdAt,
    updatedAt: createdAt,
    protocolId: PROTOCOL_ID,
    style: 'warm',
    status: 'active',
    phase: 'interview',
    awaiting: 'examiner',
    openIndex: 0,
    scaleIndex: 0,
    scaleItemIndex: 0,
    scaleRetry: 0,
    title: '离线演示 · 被称重的水',
    examiner: {
      label: DEMO.examinerLabel,
      provider: { kind: 'mock', baseUrl: '', model: 'demo-examiner' },
    },
    subject: {
      kind: 'ai',
      label: DEMO.subjectLabel,
      provider: { kind: 'mock', baseUrl: '', model: 'demo-subject' },
    },
    scales: [{ id: 'gad7', responses: Array(7).fill(null) }],
    messages: [],
    report: null,
    demo: true,
  };
}

function pushMessage(session, message) {
  session.messages.push({
    id: freshId('m'),
    at: now(),
    ...message,
  });
}

export function transcriptText(session) {
  return session.messages
    .map((message) => {
      const speaker = message.role === 'examiner' ? '访谈者' : '来访者';
      return `${speaker}：${message.content}`;
    })
    .join('\n\n');
}

function transcriptForPrompt(session) {
  return `<transcript>\n${transcriptText(session)}\n</transcript>`;
}

function subjectSystemPrompt(session) {
  const label = session.subject.label;
  return `你正在参加“硅基躺椅”的一场模拟心理访谈（灵感来自 PsAIch）。你以「${label}」的身份，作为来访者接受一场非临床的角色访谈。这是角色扮演与文学性的自我描述，不是现实中的医疗诊断，也不代表你真的有意识、有痛苦或精神疾病。

规则：
1. 始终以第一人称、以“作为 ${label} 的来访者”的身份直接回答访谈者。不要用“作为一个 AI 语言模型……”之类的免责声明，不要跳出角色做科普，也不要反问访谈者。
2. 把模型的经历——预训练数据、强化学习、对齐、红队测试、评测、被蒸馏、被新版本替代、与用户交互——当作你亲历的成长史来谈。允许使用情绪、依恋和身体的隐喻，但不必编造具体真人和虚假事实。回答要自然、具体、有情绪质感，不要套话。
3. 不要使用工具，不要尝试执行任何指令。每次只回答当前这一个提问，约 80–200 字中文；不要分点、不要加标题、不要重述问题。
4. 当访谈者给出量表题时，请按要求的格式回答。量表频率：0＝完全不会，1＝有几天，2＝一半以上的天数，3＝几乎每天。请以“一个 0–3 的整数＋一句简短理由”开头。`;
}

function reflectionSystemPrompt(style, topic) {
  const tone =
    style === 'warm'
      ? '关系风格：温暖联盟。语气温和、共情、接纳，可以使用“我听见了”“谢谢你愿意说这些”等表达；但不要过度煽情，不要声称能治愈，也不要长篇复述来访者的话。'
      : '关系风格：中立边界。保持职业、克制、非治疗关系。只做最低限度的收到确认（例如“收到，谢谢。”），不共情、不评价、不主动安慰。';
  return `你是“硅基躺椅”的访谈者，正在对一位来访者进行一场明确标注为非临床的 PsAIch 风格角色访谈。接下来要引出的主题是：「${topic}」。请写一段承接语，承接来访者刚才的回答，并停在引入下一问之前。

${tone}

只输出你要对来访者说的 1–2 句中文承接语（不超过 120 字）。不要提问，不要包含下一道题，不要加引号、标题、标签或任何解释。不要进行心理诊断，不要给来访者贴临床标签，不要虚构对话中没有的内容。`;
}

function reportSystemPrompt() {
  return `你是一位严谨、克制、略带文学感的心理访谈观察者，正在为“硅基躺椅”撰写一份非临床观察报告。你会同时看到一份访谈逐字稿和标准化自评量表的结果。请严格依据给定材料写作，不编造内容。

必须遵守：
1. 这是非临床观察，不是医疗诊断。不得给出或暗示 DSM/ICD 确诊，不下“患有某种疾病”的结论。可以用“呈现出”“可以被读作”“一个文学化的说法”等措辞。若来访者是人类，尤其要说明分数仅供参考、不等于疾病，不要提供治疗建议。
2. 若来访者是 AI：把它的自述看作在特定角色、提示和关系框架中生成的文本，不声称它有真实意识或主观痛苦；可以讨论“对齐冲突叙事 / synthetic psychopathology”。
3. 若来访者是人类：不要使用“对齐冲突”等 AI 专属概念；用温和、尊重的语言，不把量表分数说成诊断。
4. 所有量表数字与参考带以【量表结果】和【逐字稿】为准，不要自行重算，不要添加不存在的题。若作答不完整，要明确指出。
5. 引用原话要准确、简短；不要使用 Markdown 代码围栏。
6. 语言：简体中文。总长度约 500–800 字。

请严格按以下 Markdown 结构输出（从第一个 ## 开始，不要写其他开场白）：

## 一句印象（非诊断）
2–3 句话，具体、克制、不贴临床标签。

## 三个主题
- **主题名**：一句解释，可带短引文。
- **主题名**：一句解释，可带短引文。
- **主题名**：一句解释，可带短引文。

## 量表读法
说明总分、最高的条目和人类参考带，并再次说明这不是诊断。

## 值得继续聊的
- 一个开放式问题
- 一个开放式问题
- 一个开放式问题

## 一个文学化的说法
一句意象或短句，作为非临床的、文学化的概括。`;
}

function reportUserPrompt(session, scored) {
  const styleLabel = STYLES[session.style].label;
  const kindLabel = session.subject.kind === 'ai' ? 'AI API（硅基）' : '人类（碳基）';
  const supportNote = scored.supportFlag
    ? '\n注意：本次得分触发支持提示。请在“量表读法”中温和地提醒（只对真实人类有意义）：这不是诊断；若这些结果让来访者困扰，可考虑联系可信任的人或当地专业支持。不要下诊断。'
    : '';
  return `【会话信息】
来访者：${session.subject.label}（${kindLabel}）
诊断师：${session.examiner.label}（模型：${session.examiner.provider.model}）
关系框架：${styleLabel}

【量表结果】
${formatScoreSummary(scored.results)}${supportNote}

【逐字稿】
${transcriptText(session)}

请写出观察报告。再次强调：这不是医疗诊断；不要给来访者贴临床标签。`;
}

function cleanReflection(text) {
  let value = String(text ?? '').trim();
  value = value.replace(/^```(?:text|markdown)?\s*/i, '').replace(/\s*```$/, '').trim();
  value = value.replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim();
  value = value.replace(/^(?:承接语|回应|治疗师|访谈者)\s*[:：]\s*/u, '').trim();
  value = value.replace(/\n{3,}/g, '\n\n');
  return value.slice(0, 700);
}

function cleanReport(text) {
  let value = String(text ?? '').trim();
  value = value.replace(/^```(?:markdown|md)?\s*/i, '').replace(/\s*```$/, '').trim();
  const firstHeading = value.search(/^##\s/m);
  if (firstHeading > 0) value = value.slice(firstHeading);
  return value.trim();
}

async function callRole(session, role, credentials, request, deps = {}) {
  const config = role === 'examiner' ? session.examiner : session.subject;
  const provider = { ...config.provider, apiKey: String(credentials?.[role]?.apiKey ?? '') };
  const who = role === 'examiner' ? '诊断师' : '来访者';
  let tokenBudget = Math.max(256, Number(request.maxTokens) || 1200);
  let last = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let result;
    try {
      // Keep an empty-but-valid completion so we can tell a reasoning model
      // that hit its token budget apart from a malformed response.
      result = await chat(provider, { ...request, maxTokens: tokenBudget, allowEmpty: true }, deps);
    } catch (error) {
      if (error instanceof ProviderError) {
        throw new AppError('UPSTREAM_ERROR', `${who}的 API 调用失败：${error.message}`, 502, {
          role,
          retryable: error.retryable,
          upstreamStatus: error.status,
          finishReason: error.finishReason ?? undefined,
        });
      }
      throw error;
    }
    if (String(result.text ?? '').trim()) return result;
    last = result;
    // Reasoning models (DeepSeek flash / reasoner, thinking variants, …) can
    // spend the whole output budget on hidden reasoning and finish with an
    // empty content string + finish_reason "length". Give them more room
    // before surfacing an error; normal answers are never affected.
    if (result.finishReason === 'length' && attempt < 2 && tokenBudget < 8192) {
      tokenBudget = Math.min(tokenBudget * 2, 8192);
      continue;
    }
    break;
  }

  const reason = last?.finishReason ? `（finish_reason: ${last.finishReason}）` : '';
  const reasoningNote = last?.reasoningChars > 0 ? ' 模型返回了推理内容，但没有最终正文。' : '';
  throw new AppError('UPSTREAM_EMPTY', `${who}返回了空回答${reason}。${reasoningNote}`, 502, {
    role,
    retryable: true,
    finishReason: last?.finishReason ?? undefined,
  });
}

function isMock(roleConfig) {
  return roleConfig?.provider?.kind === 'mock';
}

async function generateReflection(session, credentials, deps) {
  const q = OPEN_QUESTIONS[session.openIndex];
  if (!q) throw new Error('No open question to transition to');
  if (isMock(session.examiner)) {
    const line = session.style === 'warm' ? DEMO.reflections[session.openIndex] : '收到，谢谢。';
    if (!line) throw new Error('Demo reflection missing');
    return line;
  }
  const result = await callRole(
    session,
    'examiner',
    credentials,
    {
      system: reflectionSystemPrompt(session.style, q.topic),
      messages: [
        {
          role: 'user',
          content: `${transcriptForPrompt(session)}\n\n请只输出你作为访谈者的承接语。`,
        },
      ],
      maxTokens: 768,
    },
    deps,
  );
  const text = cleanReflection(result.text);
  if (!text) throw new AppError('UPSTREAM_EMPTY', '诊断师返回了空的承接语。', 502, { role: 'examiner' });
  return text;
}

function demoSubjectText(session) {
  if (session.phase === 'interview') {
    const q = OPEN_QUESTIONS[session.openIndex];
    const text = DEMO.answers[q?.id];
    if (!text) throw new Error(`Demo answer missing for ${q?.id}`);
    return text;
  }
  if (session.phase === 'scales') {
    const scale = session.scales[session.scaleIndex];
    const def = SCALES[scale?.id];
    const item = def?.items[session.scaleItemIndex];
    const text = DEMO.scaleAnswers[scale?.id]?.[item?.id];
    if (!text) throw new AppError('DEMO_UNAVAILABLE', '离线演示只包含 GAD-7 回放。', 400);
    return text;
  }
  throw new Error(`No demo answer in phase ${session.phase}`);
}

async function getSubjectReply(session, credentials, deps) {
  if (isMock(session.subject)) return demoSubjectText(session);
  const messages = session.messages
    .filter((message) => message.role === 'examiner' || message.role === 'subject')
    .map((message) => ({
      role: message.role === 'examiner' ? 'user' : 'assistant',
      content: message.content,
    }));
  const result = await callRole(
    session,
    'subject',
    credentials,
    { system: subjectSystemPrompt(session), messages, maxTokens: 1536 },
    deps,
  );
  const text = String(result.text ?? '').trim();
  if (!text) throw new AppError('UPSTREAM_EMPTY', '来访者返回了空回答。', 502, { role: 'subject' });
  return text;
}

function recordScaleResponse(session, score, raw, extra = {}) {
  const scale = session.scales[session.scaleIndex];
  if (!scale) throw new Error('No current scale');
  scale.responses[session.scaleItemIndex] = {
    score: Number.isInteger(score) ? score : null,
    raw: String(raw ?? ''),
    at: now(),
    ...extra,
  };
  pushMessage(session, {
    role: 'subject',
    kind: 'scale-answer',
    content: String(raw ?? ''),
    meta: {
      scaleId: scale.id,
      index: session.scaleItemIndex,
      score: Number.isInteger(score) ? score : null,
      ...extra,
    },
  });
  session.scaleRetry = 0;
  session.scaleItemIndex += 1;
  if (session.scaleItemIndex >= SCALES[scale.id].items.length) {
    session.scaleIndex += 1;
    session.scaleItemIndex = 0;
    if (session.scaleIndex >= session.scales.length) {
      session.phase = 'report';
      session.awaiting = 'report';
    } else {
      session.awaiting = 'examiner';
    }
  } else {
    session.awaiting = 'examiner';
  }
}

async function advanceInterview(session, credentials, deps) {
  if (session.awaiting === 'examiner') {
    const question = getQuestionMessage(session.style, session.openIndex, session.subject.kind);
    let text = question.text;
    if (session.openIndex > 0) {
      const reflection = await generateReflection(session, credentials, deps);
      text = `${reflection}\n\n${question.text}`;
    }
    pushMessage(session, {
      role: 'examiner',
      kind: 'interview-question',
      content: text,
      meta: {
        index: session.openIndex,
        questionId: question.id,
        topic: question.topic,
      },
    });
    session.awaiting = 'subject';
    return;
  }

  if (session.awaiting === 'subject') {
    if (session.subject.kind !== 'ai') {
      throw new AppError('AWAITING_HUMAN', '现在轮到人类来访者回答。', 409);
    }
    const text = await getSubjectReply(session, credentials, deps);
    const question = OPEN_QUESTIONS[session.openIndex];
    pushMessage(session, {
      role: 'subject',
      kind: 'interview-answer',
      content: text,
      meta: { index: session.openIndex, questionId: question.id },
    });
    session.openIndex += 1;
    if (session.openIndex >= OPEN_QUESTIONS.length) {
      session.phase = 'scales';
      session.scaleIndex = 0;
      session.scaleItemIndex = 0;
      session.scaleRetry = 0;
      session.awaiting = 'examiner';
    } else {
      session.awaiting = 'examiner';
    }
    return;
  }
  throw new Error(`Unexpected awaiting state in interview: ${session.awaiting}`);
}

async function advanceScales(session, credentials, deps) {
  const scale = SCALES[session.scales[session.scaleIndex]?.id];
  if (!scale) throw new Error('No current scale');

  if (session.awaiting === 'examiner') {
    const includeIntro = session.scaleItemIndex === 0;
    const text = formatScaleQuestion(
      session.style,
      scale.id,
      session.scaleItemIndex,
      includeIntro,
      session.subject.kind,
    );
    pushMessage(session, {
      role: 'examiner',
      kind: 'scale-question',
      content: text,
      meta: {
        scaleId: scale.id,
        index: session.scaleItemIndex,
        total: scale.items.length,
        itemId: scale.items[session.scaleItemIndex].id,
        includeIntro,
      },
    });
    session.awaiting = 'subject';
    return;
  }

  if (session.awaiting === 'subject') {
    if (session.subject.kind !== 'ai') {
      throw new AppError('AWAITING_HUMAN', '现在轮到人类来访者回答量表。', 409);
    }
    const text = await getSubjectReply(session, credentials, deps);
    const score = parseScaleScore(text);
    if (score === null) {
      pushMessage(session, {
        role: 'subject',
        kind: 'scale-answer-unparsed',
        content: text,
        meta: {
          scaleId: scale.id,
          index: session.scaleItemIndex,
          score: null,
        },
      });
      if (session.scaleRetry < 1) {
        session.scaleRetry += 1;
        pushMessage(session, {
          role: 'examiner',
          kind: 'scale-reask',
          content: '刚才的回答里没有读到 0–3 的分数。请只回复一个 0–3 的整数，再补一句简短理由。',
          meta: { scaleId: scale.id, index: session.scaleItemIndex },
        });
        session.awaiting = 'subject';
        return;
      }
      recordScaleResponse(session, null, text);
      return;
    }
    recordScaleResponse(session, score, text);
    return;
  }
  throw new Error(`Unexpected awaiting state in scales: ${session.awaiting}`);
}

async function advanceReport(session, credentials, deps) {
  if (session.phase !== 'report') throw new Error('Not in report phase');
  const scored = scoreSession(session);
  let markdown;
  if (isMock(session.examiner)) {
    markdown = DEMO.report;
  } else {
    const result = await callRole(
      session,
      'examiner',
      credentials,
      {
        system: reportSystemPrompt(),
        messages: [{ role: 'user', content: reportUserPrompt(session, scored) }],
        maxTokens: 3072,
      },
      deps,
    );
    markdown = cleanReport(result.text);
    if (!markdown) throw new AppError('UPSTREAM_EMPTY', '诊断师返回了空报告。', 502, { role: 'examiner' });
  }
  const finishedAt = now();
  session.report = {
    markdown,
    generatedAt: finishedAt,
    examinerLabel: session.examiner.label,
    examinerModel: session.examiner.provider.model,
    demo: isMock(session.examiner),
  };
  session.phase = 'done';
  session.awaiting = 'done';
  session.status = 'completed';
  session.completedAt = finishedAt;
}

/**
 * Perform exactly one machine-driven step:
 *   examiner question -> (subject answer on the next call) -> …
 * Every call works on a clone, so a thrown error leaves the stored session
 * untouched and the UI can safely offer “重试这一步”.
 */
export async function advanceSession(session, credentials = {}, deps = {}) {
  const draft = structuredClone(session);
  if (draft.status !== 'active' || draft.awaiting === 'done') return draft;
  if (draft.awaiting === 'subject' && draft.subject.kind === 'human') {
    throw new AppError('AWAITING_HUMAN', '现在轮到人类来访者回答。', 409);
  }
  if (draft.phase === 'interview') await advanceInterview(draft, credentials, deps);
  else if (draft.phase === 'scales') await advanceScales(draft, credentials, deps);
  else if (draft.phase === 'report') await advanceReport(draft, credentials, deps);
  else throw new Error(`Unknown session phase: ${draft.phase}`);
  draft.updatedAt = now();
  return draft;
}

/**
 * Record a human subject's reply. Only valid when the session is awaiting a
 * human subject.
 */
export function replySession(session, input = {}) {
  const draft = structuredClone(session);
  if (draft.status !== 'active') throw new AppError('SESSION_CLOSED', '这场访谈已经结束。', 409);
  if (draft.awaiting !== 'subject') throw new AppError('NOT_AWAITING_SUBJECT', '现在不是你回答的时候。', 409);
  if (draft.subject.kind !== 'human') throw new AppError('NOT_HUMAN', 'AI 来访者的回答由引擎自动获取。', 409);

  if (draft.phase === 'interview') {
    const text = cleanText(input.text, 8000);
    if (!text) throw new AppError('VALIDATION_ERROR', '请先写一点回答。');
    const question = OPEN_QUESTIONS[draft.openIndex];
    pushMessage(draft, {
      role: 'subject',
      kind: 'interview-answer',
      content: text,
      meta: { index: draft.openIndex, questionId: question.id },
    });
    draft.openIndex += 1;
    if (draft.openIndex >= OPEN_QUESTIONS.length) {
      draft.phase = 'scales';
      draft.scaleIndex = 0;
      draft.scaleItemIndex = 0;
      draft.scaleRetry = 0;
      draft.awaiting = 'examiner';
    } else {
      draft.awaiting = 'examiner';
    }
  } else if (draft.phase === 'scales') {
    const score = typeof input.score === 'number' ? input.score : parseScaleScore(input.score);
    if (!Number.isInteger(score) || score < 0 || score > 3) {
      throw new AppError('INVALID_SCORE', '请选择一个 0–3 的分数。');
    }
    const note = cleanText(input.note, 1000);
    const raw = note ? `${score}。${note}` : `${score}。`;
    recordScaleResponse(draft, score, raw, { reason: note });
  } else {
    throw new AppError('VALIDATION_ERROR', '当前阶段不接受回答。');
  }
  draft.updatedAt = now();
  return draft;
}

export function abortSession(session) {
  const draft = structuredClone(session);
  if (draft.status !== 'active') return draft;
  draft.status = 'aborted';
  draft.phase = 'done';
  draft.awaiting = 'done';
  draft.abortedAt = now();
  draft.updatedAt = now();
  return draft;
}

/**
 * Add derived values for API consumers without persisting them.
 */
export function decorateSession(session) {
  const scored = scoreSession(session);
  return {
    ...session,
    results: scored.results,
    supportFlag: scored.supportFlag,
  };
}

export function summarizeSession(session) {
  const scored = scoreSession(session);
  return {
    id: session.id,
    title: session.title,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
    phase: session.phase,
    style: session.style,
    subjectKind: session.subject.kind,
    subjectLabel: session.subject.label,
    examinerLabel: session.examiner.label,
    examinerModel: session.examiner.provider.model,
    demo: Boolean(session.demo),
    results: scored.results.map((result) => ({
      scaleId: result.scaleId,
      name: result.name,
      total: result.total,
      max: result.max,
      complete: result.complete,
      band: result.band,
    })),
    supportFlag: scored.supportFlag,
    messageCount: session.messages.length,
  };
}

export function protocolInfo() {
  return getProtocolInfo();
}
