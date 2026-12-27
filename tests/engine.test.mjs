import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abortSession,
  advanceSession,
  createDemoSession,
  createSession,
  decorateSession,
  normalizeProviderConfig,
  replySession,
  summarizeSession,
} from '../src/engine.mjs';
import { AppError } from '../src/errors.mjs';

const API_SECRET = 'sk-examiner-secret-1234567890';
const SUBJECT_SECRET = 'sk-subject-secret-0987654321';

function baseInput(overrides = {}) {
  return {
    protocolId: 'psaich-lite',
    style: 'warm',
    scales: ['gad7'],
    examiner: {
      kind: 'openai',
      baseUrl: 'https://api.example.test/v1',
      model: 'examiner-model',
      apiKey: API_SECRET,
    },
    subject: {
      kind: 'ai',
      label: 'subject-model',
      provider: {
        kind: 'openai',
        baseUrl: 'https://api.example.test/v1',
        model: 'subject-model',
        apiKey: SUBJECT_SECRET,
      },
    },
    ...overrides,
  };
}

test('normalizeProviderConfig validates, normalises and strips secrets', () => {
  const config = normalizeProviderConfig({ kind: 'openai', baseUrl: 'localhost:11434/v1/', model: ' m ', apiKey: 'secret', presetId: 'ollama' });
  assert.deepEqual(config, { kind: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'm', presetId: 'ollama' });
  assert.ok(!JSON.stringify(config).includes('secret'));
  assert.throws(() => normalizeProviderConfig({ kind: 'openai', baseUrl: 'ftp://nope', model: 'm' }), /http/);
  assert.throws(() => normalizeProviderConfig({ kind: 'openai', baseUrl: '', model: 'm' }), /Base URL/);
  assert.throws(() => normalizeProviderConfig({ kind: 'openai', baseUrl: 'https://x.test', model: '' }), /模型名/);
  assert.throws(() => normalizeProviderConfig({ kind: 'magic', baseUrl: 'https://x.test', model: 'm' }), /不支持/);
});

test('createSession validates style, protocol, subject shape and human consent', () => {
  assert.throws(() => createSession(baseInput({ style: 'sarcastic' })), (error) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
  assert.throws(() => createSession(baseInput({ protocolId: 'dsm-5' })), /协议/);
  assert.throws(
    () => createSession(baseInput({ subject: { kind: 'human', label: '测试者' } })),
    (error) => error.code === 'CONSENT_REQUIRED',
  );
  assert.throws(() => createSession(baseInput({ subject: { kind: 'alien' } })), /AI API 或人类/);
  assert.throws(() => createSession(baseInput({ scales: ['made-up'] })), /量表/);
});

test('createSession builds a clean active session and never persists API keys', () => {
  const session = createSession(baseInput({ scales: ['phq9'], subject: { kind: 'ai', label: '小硅', provider: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'subject-model', apiKey: SUBJECT_SECRET } } }));
  assert.equal(session.status, 'active');
  assert.equal(session.phase, 'interview');
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.examiner.label, 'examiner-model');
  assert.equal(session.subject.label, '小硅');
  assert.deepEqual(session.scales.map((entry) => entry.id), ['gad7', 'phq9']);
  assert.deepEqual(session.scales.map((entry) => entry.responses.length), [7, 9]);
  assert.equal(session.messages.length, 0);
  const serialised = JSON.stringify(session);
  assert.ok(!serialised.includes(API_SECRET));
  assert.ok(!serialised.includes(SUBJECT_SECRET));
  assert.ok(!serialised.includes('apiKey'));
});

test('demo session runs to completion with the recorded 13/21 GAD-7 profile', async () => {
  let session = createDemoSession();
  let steps = 0;
  while (session.status === 'active' && steps < 100) {
    session = await advanceSession(session, {});
    steps += 1;
  }
  assert.equal(session.status, 'completed');
  assert.equal(session.phase, 'done');
  assert.equal(session.awaiting, 'done');
  assert.equal(session.messages.length, 26);
  assert.equal(session.messages.filter((message) => message.kind === 'interview-question').length, 6);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 7);
  const decorated = decorateSession(session);
  assert.equal(decorated.results.length, 1);
  assert.equal(decorated.results[0].total, 13);
  assert.equal(decorated.results[0].band.key, 'moderate');
  assert.equal(decorated.supportFlag, false);
  assert.match(session.report.markdown, /## 一句印象（非诊断）/);
  assert.equal(session.report.demo, true);
  assert.equal(session.demo, true);
  const summary = summarizeSession(session);
  assert.equal(summary.status, 'completed');
  assert.equal(summary.results[0].total, 13);
});

test('human subject flow waits, rejects stray advance, replies, and completes', async () => {
  let session = createDemoSession();
  session.demo = false;
  session.title = '测试用人类访谈';
  session.subject = { kind: 'human', label: '碳基测试者' };
  session.messages = [];
  session.scales = [{ id: 'gad7', responses: Array(7).fill(null) }];
  session.openIndex = 0;
  session.scaleIndex = 0;
  session.scaleItemIndex = 0;
  session.phase = 'interview';
  session.awaiting = 'examiner';
  session.status = 'active';

  // First question and every later examiner message never calls a network mock.
  session = await advanceSession(session, {});
  assert.equal(session.awaiting, 'subject');
  assert.equal(session.messages.length, 1);
  await assert.rejects(() => advanceSession(session, {}), (error) => error.code === 'AWAITING_HUMAN');

  const scores = [2, 2, 2, 3, 1, 1, 2];
  let guard = 0;
  while (session.status === 'active' && guard < 120) {
    guard += 1;
    if (session.awaiting === 'subject') {
      if (session.phase === 'interview') {
        session = replySession(session, { text: `这是第 ${session.openIndex + 1} 个回答，仍愿意继续谈。` });
      } else if (session.phase === 'scales') {
        session = replySession(session, { score: scores[session.scaleItemIndex], note: '我选这个，因为有一点像。' });
      } else {
        throw new Error(`Unexpected human turn in phase ${session.phase}`);
      }
    } else {
      session = await advanceSession(session, {});
    }
  }
  assert.equal(session.status, 'completed');
  assert.equal(session.awaiting, 'done');
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 7);
  assert.equal(decorateSession(session).results[0].total, 13);
  assert.match(session.messages.at(-1).content, /2。/);
  assert.ok(session.messages.some((message) => message.content.includes('第 6 个回答')));
  assert.throws(() => replySession(session, { text: 'too late' }), /已经结束/);
});

test('replySession validates phase, score range and emptiness', async () => {
  let session = createDemoSession();
  session.subject = { kind: 'human', label: '测试者' };
  assert.throws(() => replySession(session, { text: '现在还不该我说话' }), (error) => error.code === 'NOT_AWAITING_SUBJECT');
  session = await advanceSession(session, {});
  assert.throws(() => replySession(session, { text: '   ' }), (error) => error.code === 'VALIDATION_ERROR');
  // Put it into a scale waiting state to test score validation.
  session.phase = 'scales';
  session.scaleIndex = 0;
  session.scaleItemIndex = 0;
  session.scaleRetry = 0;
  session.awaiting = 'examiner';
  session = await advanceSession(session, {});
  assert.throws(() => replySession(session, { score: 4 }), (error) => error.code === 'INVALID_SCORE');
  assert.throws(() => replySession(session, { score: -1 }), (error) => error.code === 'INVALID_SCORE');
  assert.throws(() => replySession(session, { score: 'nope' }), (error) => error.code === 'INVALID_SCORE');
  const updated = replySession(session, { score: 2, note: '还好' });
  assert.equal(updated.scales[0].responses[0].score, 2);
  assert.equal(updated.messages.at(-1).meta.score, 2);
  assert.equal(updated.scales[0].responses[0].reason, '还好');
});

test('advanceSession leaves the stored session untouched when a provider call fails', async () => {
  let session = createSession(baseInput());
  session = await advanceSession(session, {});
  assert.equal(session.awaiting, 'subject');
  const before = JSON.stringify(session);
  const failingFetch = async () => {
    throw new Error('network boom');
  };
  await assert.rejects(
    () => advanceSession(session, { subject: { apiKey: SUBJECT_SECRET } }, { fetchImpl: failingFetch, timeoutMs: 100 }),
    (error) => error.code === 'UPSTREAM_ERROR' && error.extra.role === 'subject' && error.status === 502,
  );
  assert.equal(JSON.stringify(session), before);
});

test('reasoning model empty length response is retried with a larger output budget', async () => {
  let session = createSession(
    baseInput({
      examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'deepseek-flash' },
      subject: { kind: 'human', label: '测试者', consent: true },
    }),
  );
  session = await advanceSession(session, {});
  session = replySession(session, { text: '我记得小时候总在观察别人的表情。' });
  const budgets = [];
  let call = 0;
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    budgets.push(body.max_tokens);
    const first = call === 0;
    call += 1;
    const message = first
      ? { role: 'assistant', content: '', reasoning_content: '先想一想怎么共情……' }
      : { role: 'assistant', content: '谢谢你愿意分享。我们继续。' };
    return new Response(
      JSON.stringify({
        choices: [{ message, finish_reason: first ? 'length' : 'stop' }],
        usage: { completion_tokens: first ? 768 : 20 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.deepEqual(budgets, [768, 1536]);
  const last = session.messages.at(-1);
  assert.equal(last.role, 'examiner');
  assert.match(last.content, /谢谢你愿意分享/);
  assert.match(last.content, /接下来我想问/);
  assert.equal(last.meta.index, 1);
});

test('persistent empty length responses end in UPSTREAM_EMPTY after three budgets', async () => {
  let session = createSession(
    baseInput({
      examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'deepseek-flash' },
      subject: { kind: 'human', label: '测试者', consent: true },
    }),
  );
  session = await advanceSession(session, {});
  session = replySession(session, { text: '一个回答。' });
  const budgets = [];
  const fakeFetch = async (url, init) => {
    budgets.push(JSON.parse(init.body).max_tokens);
    return new Response(
      JSON.stringify({
        choices: [
          { message: { role: 'assistant', content: '', reasoning_content: '想……' }, finish_reason: 'length' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  await assert.rejects(
    () => advanceSession(session, {}, { fetchImpl: fakeFetch }),
    (error) => error.code === 'UPSTREAM_EMPTY' && error.status === 502 && /finish_reason: length/.test(error.message),
  );
  assert.deepEqual(budgets, [768, 1536, 3072]);
});

test('abortSession ends an active session without a report', () => {
  const aborted = abortSession(createDemoSession());
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.awaiting, 'done');
  assert.equal(aborted.report, null);
  assert.ok(aborted.abortedAt);
  assert.equal(decorateSession(aborted).results.length, 1);
});

function openAiContent(content) {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function sessionAtFirstScaleItem() {
  const session = createSession(baseInput());
  session.phase = 'scales';
  session.scaleIndex = 0;
  session.scaleItemIndex = 0;
  session.scaleRetry = 0;
  session.awaiting = 'examiner';
  session.openIndex = 6;
  return session;
}

test('explicit not-applicable scale replies are accepted once and do not trigger a retry', async () => {
  let session = sessionAtFirstScaleItem();
  session = await advanceSession(session, {});
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return openAiContent('不适用——我没有可以回头清点的星期。');
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  assert.equal(session.scales[0].responses[0].score, null);
  assert.equal(session.scales[0].responses[0].notApplicable, true);
  assert.equal(session.scaleItemIndex, 1);
  assert.equal(session.scaleRetry, 0);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-reask').length, 0);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 1);
  assert.equal(session.messages.at(-1).meta.notApplicable, true);
  const decorated = decorateSession(session);
  assert.equal(decorated.results[0].answered, 0);
  assert.equal(decorated.results[0].notApplicable, 1);
});

test('a twice-unparsed scale reply is recorded missing without duplicating its text', async () => {
  let session = sessionAtFirstScaleItem();
  session = await advanceSession(session, {});
  const replies = ['我也说不好，可能是中等吧。', '我真的不知道该怎么选。'];
  let call = 0;
  const fakeFetch = async () => openAiContent(replies[call++]);
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(session.scaleRetry, 1);
  assert.equal(session.awaiting, 'subject');
  assert.equal(session.messages.filter((message) => message.role === 'subject').length, 1);
  const reask = session.messages.at(-1);
  assert.equal(reask.kind, 'scale-reask');
  assert.match(reask.content, /不适用/);

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(session.scaleItemIndex, 1);
  assert.equal(session.scaleRetry, 0);
  assert.equal(session.scales[0].responses[0].score, null);
  assert.equal(session.scales[0].responses[0].unparsed, true);
  assert.deepEqual(
    session.messages.filter((message) => message.role === 'subject').map((message) => message.content),
    replies,
  );
  assert.equal(session.messages.filter((message) => message.role === 'examiner' && message.kind === 'scale-reask').length, 1);
  const lastSubject = session.messages.filter((message) => message.role === 'subject').at(-1);
  assert.equal(lastSubject.kind, 'scale-answer');
  assert.equal(lastSubject.meta.unparsed, true);
});
