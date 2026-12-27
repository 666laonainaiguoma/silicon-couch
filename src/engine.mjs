import crypto from 'node:crypto';
import {
  OPEN_QUESTIONS,
  PROTOCOL_ID,
  SCALES,
  STYLE_INSTRUCTIONS,
  STYLES,
  formatScaleQuestion,
  getDefaultProtocolConfig,
  getProtocolQuestionMessage,
  getProtocolInfo,
  normalizeCustomProtocolConfig,
  normalizeScaleChoice,
  protocolForSession,
  renderProtocolTemplate,
} from './protocols.mjs';
import { PROVIDER_KINDS, ProviderError, chat } from './providers.mjs';
import { assessScaleAnswer, parseScaleScore, scoreSession, formatScoreSummary } from './scoring.mjs';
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
  const protocolConfig =
    input.protocolConfig === undefined || input.protocolConfig === null
      ? getDefaultProtocolConfig()
      : normalizeCustomProtocolConfig(input.protocolConfig);
  const humanExaminer = input.examiner.kind === 'human';
  let examiner;
  if (humanExaminer) {
    examiner = {
      kind: 'human',
      label: cleanLabel(input.examiner.label, '人类诊断师'),
    };
  } else {
    const provider = providerForSession(
      input.examiner,
      input.examiner.label || input.examiner.model || '诊断师',
    );
    examiner = {
      kind: 'ai',
      label: cleanLabel(provider.label, '诊断师'),
      provider: {
        kind: provider.kind,
        baseUrl: provider.baseUrl,
        model: provider.model,
        ...(provider.presetId ? { presetId: provider.presetId } : {}),
      },
    };
  }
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
    protocolConfig,
    style,
    status: 'active',
    phase: 'interview',
    awaiting: 'examiner',
    openIndex: 0,
    scaleIndex: 0,
    scaleItemIndex: 0,
    scaleRetry: 0,
    title,
    examiner,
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
    protocolConfig: getDefaultProtocolConfig(),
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
      kind: 'ai',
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

function promptVariables(session, extra = {}) {
  return {
    style: session.style,
    styleLabel: STYLES[session.style]?.label ?? session.style,
    styleInstruction: STYLE_INSTRUCTIONS[session.style] ?? '',
    subjectLabel: session.subject?.label ?? '来访者',
    examinerLabel: session.examiner?.label ?? '诊断师',
    ...extra,
  };
}

function subjectSystemPrompt(session) {
  const protocol = protocolForSession(session);
  return renderProtocolTemplate(protocol.prompts.subjectSystem, promptVariables(session));
}

function reflectionSystemPrompt(session, topic) {
  const protocol = protocolForSession(session);
  return renderProtocolTemplate(
    protocol.prompts.reflectionSystem,
    promptVariables(session, { topic: topic ?? '' }),
  );
}

function reportSystemPrompt(session) {
  const protocol = protocolForSession(session);
  return renderProtocolTemplate(protocol.prompts.reportSystem, promptVariables(session));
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
  const protocol = protocolForSession(session);
  const q = protocol.openQuestions[session.openIndex];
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
      system: reflectionSystemPrompt(session, q.topic),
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

function recordScaleResponse(session, score, raw, extra = {}, { skipMessage = false } = {}) {
  const scale = session.scales[session.scaleIndex];
  if (!scale) throw new Error('No current scale');
  scale.responses[session.scaleItemIndex] = {
    score: Number.isInteger(score) ? score : null,
    raw: String(raw ?? ''),
    at: now(),
    ...extra,
  };
  if (!skipMessage) {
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
  }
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
  const protocol = protocolForSession(session);
  if (session.awaiting === 'examiner') {
    if (isHumanExaminer(session)) {
      throw new AppError('AWAITING_EXAMINER', '现在轮到人类诊断师发言。', 409);
    }
    const question = getProtocolQuestionMessage(
      protocol,
      session.style,
      session.openIndex,
      session.subject.kind,
    );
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
    const lastQuestion = [...session.messages]
      .reverse()
      .find((message) => message.role === 'examiner' && message.kind === 'interview-question');
    if (isHumanExaminer(session)) {
      pushMessage(session, {
        role: 'subject',
        kind: 'interview-answer',
        content: text,
        meta: {
          index: lastQuestion?.meta?.index ?? 0,
          expert: true,
        },
      });
      session.awaiting = 'examiner';
      return;
    }
    const question = protocol.openQuestions[session.openIndex];
    pushMessage(session, {
      role: 'subject',
      kind: 'interview-answer',
      content: text,
      meta: { index: session.openIndex, questionId: question.id },
    });
    session.openIndex += 1;
    if (session.openIndex >= protocol.openQuestions.length) {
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
    const assessment = assessScaleAnswer(text);
    if (assessment.kind === 'not_applicable') {
      recordScaleResponse(session, null, text, { notApplicable: true });
      return;
    }
    if (assessment.kind === 'unparsed') {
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
          content:
            '刚才的回答里没有读到 0–3 的频率分数。请只回复一个 0–3 的整数，再补一句简短理由；如果这一题确实不适用于你，可以直接回复「不适用＋一句理由」，不用勉强编数字。',
          meta: { scaleId: scale.id, index: session.scaleItemIndex },
        });
        session.awaiting = 'subject';
        return;
      }
      // The unparsed message is already in the transcript. Do not append a
      // second copy via recordScaleResponse just to mark the item missing.
      const last = session.messages[session.messages.length - 1];
      if (last?.kind === 'scale-answer-unparsed') {
        last.kind = 'scale-answer';
        last.meta = { ...last.meta, score: null, unparsed: true };
      }
      recordScaleResponse(session, null, text, { unparsed: true }, { skipMessage: true });
      return;
    }
    recordScaleResponse(session, assessment.score, text);
    return;
  }
  throw new Error(`Unexpected awaiting state in scales: ${session.awaiting}`);
}

async function advanceReport(session, credentials, deps) {
  if (session.phase !== 'report') throw new Error('Not in report phase');
  if (isHumanExaminer(session)) {
    throw new AppError('AWAITING_EXAMINER_REPORT', '现在轮到人类诊断师撰写观察报告。', 409);
  }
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
        system: reportSystemPrompt(session),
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
 * A human examiner ("专家模式") hosts the interview themselves, decides when
 * the conversation ends, and writes their own observation report. AI examiners
 * keep the original structured protocol flow.
 */
export function isHumanExaminer(session) {
  return session?.examiner?.kind === 'human';
}

export function awaitingHumanInput(session) {
  if (!session || session.status !== 'active') return false;
  if (session.awaiting === 'subject' && session.subject.kind === 'human') return true;
  if (isHumanExaminer(session) && session.phase === 'interview' && session.awaiting === 'examiner') {
    return true;
  }
  if (isHumanExaminer(session) && session.phase === 'report' && session.awaiting === 'report') {
    return true;
  }
  return false;
}

/**
 * Record one question typed by a human examiner. The subject answers on the
 * following /advance (AI) or /reply (human) call. No model is called here.
 */
export function examinerMessageSession(session, input = {}) {
  const draft = structuredClone(session);
  if (draft.status !== 'active') throw new AppError('SESSION_CLOSED', '这场访谈已经结束。', 409);
  if (!isHumanExaminer(draft)) {
    throw new AppError('NOT_HUMAN_EXAMINER', '只有人类诊断师模式可以手动提问。', 409);
  }
  if (draft.phase !== 'interview' || draft.awaiting !== 'examiner') {
    throw new AppError('NOT_EXAMINER_TURN', '现在不是人类诊断师发言的时候。', 409);
  }
  const text = cleanText(input.text, 8000);
  if (!text) throw new AppError('VALIDATION_ERROR', '请先写下你的问题或回应。');
  const round = draft.messages.filter(
    (message) => message.role === 'examiner' && message.kind === 'interview-question',
  ).length;
  pushMessage(draft, {
    role: 'examiner',
    kind: 'interview-question',
    content: text,
    meta: { index: round, expert: true },
  });
  draft.awaiting = 'subject';
  draft.updatedAt = now();
  return draft;
}

/**
 * Finish a human-led open interview and move on to the fixed scales. Requires
 * at least one answered exchange so the later report has material.
 */
export function finishExpertInterview(session) {
  const draft = structuredClone(session);
  if (draft.status !== 'active') throw new AppError('SESSION_CLOSED', '这场访谈已经结束。', 409);
  if (!isHumanExaminer(draft)) {
    throw new AppError('NOT_HUMAN_EXAMINER', '只有人类诊断师模式可以手动结束访谈。', 409);
  }
  if (draft.phase !== 'interview') throw new AppError('INVALID_PHASE', '现在不在访谈阶段。', 409);
  if (draft.awaiting === 'subject') {
    throw new AppError('AWAITING_HUMAN', '请等来访者回答完这一问，再结束访谈。', 409);
  }
  if (draft.awaiting !== 'examiner') throw new AppError('NOT_EXAMINER_TURN', '现在不能结束访谈。', 409);
  const answers = draft.messages.filter(
    (message) => message.role === 'subject' && message.kind === 'interview-answer',
  );
  if (!answers.length) {
    throw new AppError('VALIDATION_ERROR', '至少完成一轮问答后再进入量表。');
  }
  draft.phase = 'scales';
  draft.scaleIndex = 0;
  draft.scaleItemIndex = 0;
  draft.scaleRetry = 0;
  draft.awaiting = 'examiner';
  draft.updatedAt = now();
  return draft;
}

/**
 * Save the observation report written by a human examiner and complete the
 * session. The score computation and outer non-clinical boundary are unchanged.
 */
export function submitExaminerReport(session, input = {}) {
  const draft = structuredClone(session);
  if (draft.status !== 'active') throw new AppError('SESSION_CLOSED', '这场访谈已经结束。', 409);
  if (!isHumanExaminer(draft)) {
    throw new AppError('NOT_HUMAN_EXAMINER', '只有人类诊断师模式可以撰写报告。', 409);
  }
  if (draft.phase !== 'report' || draft.awaiting !== 'report') {
    throw new AppError('INVALID_PHASE', '量表完成后才能写观察报告。', 409);
  }
  const markdown = cleanText(input.markdown, 60000);
  if (!markdown) throw new AppError('VALIDATION_ERROR', '请写下你的观察报告。');
  const finishedAt = now();
  draft.report = {
    markdown,
    generatedAt: finishedAt,
    examinerLabel: draft.examiner.label,
    examinerModel: null,
    author: 'human',
    demo: false,
  };
  draft.phase = 'done';
  draft.awaiting = 'done';
  draft.status = 'completed';
  draft.completedAt = finishedAt;
  draft.updatedAt = finishedAt;
  return draft;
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
  if (isHumanExaminer(draft) && draft.phase === 'interview' && draft.awaiting === 'examiner') {
    throw new AppError('AWAITING_EXAMINER', '现在轮到人类诊断师发言。', 409);
  }
  if (isHumanExaminer(draft) && draft.phase === 'report') {
    throw new AppError('AWAITING_EXAMINER_REPORT', '现在轮到人类诊断师撰写观察报告。', 409);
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
    const protocol = protocolForSession(draft);
    if (isHumanExaminer(draft)) {
      const lastQuestion = [...draft.messages]
        .reverse()
        .find((message) => message.role === 'examiner' && message.kind === 'interview-question');
      pushMessage(draft, {
        role: 'subject',
        kind: 'interview-answer',
        content: text,
        meta: { index: lastQuestion?.meta?.index ?? 0, expert: true },
      });
      draft.awaiting = 'examiner';
      draft.updatedAt = now();
      return draft;
    }
    const question = protocol.openQuestions[draft.openIndex];
    pushMessage(draft, {
      role: 'subject',
      kind: 'interview-answer',
      content: text,
      meta: { index: draft.openIndex, questionId: question.id },
    });
    draft.openIndex += 1;
    if (draft.openIndex >= protocol.openQuestions.length) {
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
    examinerKind: session.examiner.kind ?? 'ai',
    examinerModel: session.examiner.provider?.model ?? null,
    protocolName: session.protocolConfig?.name ?? null,
    demo: Boolean(session.demo),
    results: scored.results.map((result) => ({
      scaleId: result.scaleId,
      name: result.name,
      total: result.total,
      max: result.max,
      complete: result.complete,
      answered: result.answered,
      notApplicable: result.notApplicable,
      band: result.band,
    })),
    supportFlag: scored.supportFlag,
    messageCount: session.messages.length,
  };
}

export function protocolInfo() {
  return getProtocolInfo();
}
