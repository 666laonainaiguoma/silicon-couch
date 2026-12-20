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

test('abortSession ends an active session without a report', () => {
  const aborted = abortSession(createDemoSession());
  assert.equal(aborted.status, 'aborted');
  assert.equal(aborted.awaiting, 'done');
  assert.equal(aborted.report, null);
  assert.ok(aborted.abortedAt);
  assert.equal(decorateSession(aborted).results.length, 1);
});
