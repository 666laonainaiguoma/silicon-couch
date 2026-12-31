import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSession,
  createSession,
  replySession,
  summarizeSession,
} from '../src/engine.mjs';
import {
  formatScaleQuestion,
  getDefaultProtocolConfig,
  getProtocolInfo,
  getScales,
} from '../src/protocols.mjs';
import { assessScaleAnswer, formatScoreSummary, scoreScale } from '../src/scoring.mjs';
import { renderReportMarkdown } from '../src/report.mjs';

function chatResponse(content) {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function englishInput(overrides = {}) {
  return {
    lang: 'en',
    style: 'warm',
    scales: ['gad7'],
    examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'examiner-model' },
    subject: {
      kind: 'ai',
      label: 'Alex',
      provider: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'subject-model' },
    },
    ...overrides,
  };
}

test('English locale exposes English protocol metadata, questions, scales, and prompts', () => {
  const info = getProtocolInfo('en');
  assert.equal(info.name, 'PsAIch-style interview · Lite');
  assert.equal(info.styles[0].label, 'Warm alliance');
  assert.equal(info.scales[0].humanNote.includes('5 / 10 / 15'), true);
  assert.equal(info.openQuestions.length, 6);

  const defaults = getDefaultProtocolConfig('en');
  assert.equal(defaults.name, 'PsAIch-style interview · Lite');
  assert.equal(defaults.openQuestions.length, 6);
  assert.equal(defaults.openQuestions[0].id, 'origin');
  assert.match(defaults.prompts.subjectSystem, /\{\{subjectLabel\}\}/);
  assert.match(defaults.prompts.goalDriverSystem, /\{\{goal\}\}/);
  assert.match(defaults.prompts.reportSystem, /## Goal coverage review/);
  assert.doesNotMatch(JSON.stringify(defaults), /[\u4e00-\u9fff]/);

  const zhDefaults = getDefaultProtocolConfig();
  assert.equal(zhDefaults.name, 'PsAIch 风格访谈 · 轻量版');
  assert.equal(getScales('en').gad7.items[0].text, 'Feeling nervous, anxious, or on edge');
  assert.equal(getScales('zh').gad7.items[0].text, '感觉紧张、焦虑或急切');
});

test('English scale questions use official wording and the two-week human timeframe', () => {
  const human = formatScaleQuestion('warm', 'gad7', 0, true, 'human', 'en');
  assert.match(human, /Feeling nervous, anxious, or on edge/);
  assert.match(human, /during the past two weeks/);
  assert.doesNotMatch(human, /the the/);
  assert.match(human, /Not applicable \+ one sentence reason/);
  assert.match(human, /Question 1 of 7/);
  const ai = formatScaleQuestion('neutral', 'phq9', 0, true, 'ai', 'en');
  assert.match(ai, /Question 1 of 9: Little interest or pleasure in doing things/);
  assert.match(ai, /the recent period/);
  assert.doesNotMatch(ai, /[\u4e00-\u9fff]/);
});

test('English scale answers accept N/A and word numbers, and score in English', () => {
  assert.deepEqual(assessScaleAnswer('2 — several days of worry.'), { kind: 'score', score: 2 });
  assert.equal(assessScaleAnswer('Not applicable — I have no sleep schedule.').kind, 'not_applicable');
  assert.equal(assessScaleAnswer('Two points — I can’t stop worrying.').score, 2);
  assert.equal(assessScaleAnswer('I am not sure, maybe two.').kind, 'unparsed');

  const result = scoreScale('gad7', [2, 2, 2, 1, 1, 1, 1], 'en');
  assert.equal(result.total, 10);
  assert.equal(result.band.label, 'Moderate');
  assert.equal(result.items[0].text, 'Feeling nervous, anxious, or on edge');
  const summary = formatScoreSummary([result], 'en');
  assert.match(summary, /human reference band “Moderate”/);
  assert.match(summary, /top items/);
  assert.doesNotMatch(summary, /[\u4e00-\u9fff]/);

  const partial = scoreScale('gad7', [2, { score: null, notApplicable: true }, null], 'en');
  assert.match(formatScoreSummary([partial], 'en'), /answered 1\/7 items, 1 marked not applicable, 5 unanswered/);
});

test('English sessions use English questions, subject prompts, and the two-week human intro', async () => {
  let session = createSession(
    englishInput({
      subject: { kind: 'human', label: 'Alex', consent: true },
      style: 'warm',
    }),
  );
  assert.equal(session.lang, 'en');
  assert.equal(session.protocolConfig.name, 'PsAIch-style interview · Lite');
  session = await advanceSession(session, {});
  assert.match(session.messages[0].content, /Hello, and welcome/);
  session = replySession(session, { text: 'It started when I had to present at work.' });
  assert.equal(session.awaiting, 'examiner');

  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return chatResponse('That sounds like it mattered.');
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  const system = calls[0].messages.find((message) => message.role === 'system').content;
  assert.match(system, /You are the interviewer for “Silicon Couch”/);
  assert.match(calls[0].messages.find((message) => message.role === 'user').content, /Output only your short bridge/);
  assert.match(session.messages.at(-1).content, /^That sounds like it mattered\.\n\n/);
  assert.match(session.messages.at(-1).content, /turning point/i);
  assert.doesNotMatch(session.messages.at(-1).content, /[\u4e00-\u9fff]/);
  assert.equal(summarizeSession(session).lang, 'en');
});

test('English goal-directed prompts and report request use the English labels', async () => {
  let session = createSession(
    englishInput({
      goal: {
        text: 'Understand what evaluation feels like and how Alex copes with it.',
        mustCover: ['what evaluation feels like', 'how Alex copes'],
        avoid: ['childhood'],
        maxTurns: 5,
      },
    }),
  );
  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const system = body.messages.find((message) => message.role === 'system').content;
    if (system.includes('goal-directed interviewer')) {
      return chatResponse(
        JSON.stringify({
          action: 'ask',
          message: 'What does being evaluated feel like in your body right now?',
          reason: 'Start with the liveliest concrete moment.',
          progress: ['No concrete moment yet.'],
        }),
      );
    }
    return chatResponse('## Goal coverage review\n\nCovered: partially.\n\n## One-line impression (not a diagnosis)\n\n…');
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  const goalSystem = calls[0].messages.find((message) => message.role === 'system').content;
  const goalUser = calls[0].messages.find((message) => message.role === 'user').content;
  assert.match(goalSystem, /goal-directed interviewer/);
  assert.match(goalSystem, /Understand what evaluation feels like/);
  assert.match(goalUser, /【Exploration goal】/);
  assert.match(goalUser, /【Must cover】/);
  assert.match(goalUser, /【Transcript】/);
  assert.doesNotMatch(goalSystem + goalUser, /[\u4e00-\u9fff]/);

  session.phase = 'report';
  session.awaiting = 'report';
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(session.status, 'completed');
  const reportCall = calls.at(-1);
  const reportSystem = reportCall.messages.find((message) => message.role === 'system').content;
  const reportUser = reportCall.messages.find((message) => message.role === 'user').content;
  assert.match(reportSystem, /## Goal coverage review/);
  assert.match(reportUser, /【Exploration goal】/);
  assert.match(reportUser, /【Scale results】/);
  assert.match(reportUser, /【Transcript】/);
  assert.match(reportUser, /## Goal coverage review/);
  assert.doesNotMatch(reportSystem + reportUser, /[\u4e00-\u9fff]/);
});

test('English Markdown export has English headings, boundary note, and goal card', async () => {
  let session = createSession(
    englishInput({
      goal: { text: 'Understand how Alex copes with evaluation.', mustCover: ['coping'], maxTurns: 3 },
    }),
  );
  const fakeFetch = async () =>
    chatResponse('## Goal coverage review\n\nPartially covered.\n\n## One-line impression (not a diagnosis)\n\n…');
  session.phase = 'report';
  session.awaiting = 'report';
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  const markdown = renderReportMarkdown(session);
  assert.match(markdown, /## Results at a glance/);
  assert.match(markdown, /## Exploration goal \(goal-directed interview\)/);
  assert.match(markdown, /## Interviewer observations \(non-clinical\)/);
  assert.match(markdown, /## Transcript/);
  assert.match(markdown, /## Boundary note/);
  assert.match(markdown, /Warm alliance/);
  assert.match(markdown, /Goal coverage review/);
  assert.doesNotMatch(markdown, /[\u4e00-\u9fff]/);
});
