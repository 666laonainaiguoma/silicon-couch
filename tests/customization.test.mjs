import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSession,
  awaitingHumanInput,
  createSession,
  examinerMessageSession,
  finishExpertInterview,
  isHumanExaminer,
  replySession,
  submitExaminerReport,
  summarizeSession,
} from '../src/engine.mjs';
import {
  getDefaultProtocolConfig,
  normalizeCustomProtocolConfig,
  renderProtocolTemplate,
} from '../src/protocols.mjs';
import { renderReportMarkdown } from '../src/report.mjs';

function customProtocol(overrides = {}) {
  return {
    name: '测试自定义方案',
    description: '两个自写问题。',
    openQuestions: [
      { id: 'first', topic: '第一题', warm: '自定义温暖第一问？', neutral: '自定义中立第一问。' },
      { id: 'second', topic: '第二题', warm: '自定义温暖第二问？', neutral: '自定义中立第二问。' },
    ],
    prompts: {
      subjectSystem: 'CUSTOM SUBJECT {{subjectLabel}} :: {{style}}',
      reflectionSystem: 'CUSTOM REFLECT {{topic}} :: {{style}} :: {{styleLabel}} :: {{styleInstruction}}',
      reportSystem: 'CUSTOM REPORT PROMPT',
    },
    ...overrides,
  };
}

test('editable protocol defaults are complete, fresh copies, and custom configs validate', () => {
  const a = getDefaultProtocolConfig();
  const b = getDefaultProtocolConfig();
  assert.equal(a.openQuestions.length, 6);
  assert.ok(a.openQuestions.every((q) => q.warm && q.neutral && q.warmHuman && q.neutralHuman));
  assert.ok(a.prompts.subjectSystem.includes('{{subjectLabel}}'));
  assert.ok(a.prompts.reflectionSystem.includes('{{topic}}'));
  assert.ok(a.prompts.reportSystem.includes('## 一句印象（非诊断）'));
  a.openQuestions[0].warm = 'mutated';
  assert.notEqual(b.openQuestions[0].warm, 'mutated');

  const normalised = normalizeCustomProtocolConfig({
    name: '  我的方案  ',
    openQuestions: [{ topic: '开场', warm: '温暖版', neutral: '中立版' }],
    prompts: { reportSystem: '  只写这些  ' },
  });
  assert.equal(normalised.name, '我的方案');
  assert.equal(normalised.openQuestions[0].warmHuman, '温暖版');
  assert.equal(normalised.openQuestions[0].neutralHuman, '中立版');
  assert.equal(normalised.prompts.reportSystem, '只写这些');
  assert.ok(normalised.prompts.subjectSystem.length > 50);
  assert.equal(normalised.openQuestions[0].id, 'q1');

  assert.throws(() => normalizeCustomProtocolConfig({ openQuestions: [] }), /至少需要一个/);
  assert.throws(
    () => normalizeCustomProtocolConfig({ openQuestions: [{ warm: '只有温暖', neutral: '' }] }),
    /温暖联盟.*中立边界/,
  );
  assert.throws(
    () => normalizeCustomProtocolConfig({ openQuestions: Array.from({ length: 13 }, () => ({ warm: 'w', neutral: 'n' })) }),
    /最多 12/,
  );
});

test('protocol templates render known placeholders and preserve unknown ones', () => {
  const text = renderProtocolTemplate('{{topic}} / {{styleLabel}} / {{missing}}', {
    topic: '最早的自己',
    styleLabel: '温暖联盟',
  });
  assert.equal(text, '最早的自己 / 温暖联盟 / {{missing}}');
});

test('custom questions and prompts flow through the AI-examiner engine', async () => {
  let session = createSession({
    style: 'warm',
    scales: ['gad7'],
    examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'examiner-model' },
    subject: { kind: 'human', label: '来访者', consent: true },
    protocolConfig: customProtocol(),
  });
  assert.equal(session.protocolConfig.name, '测试自定义方案');
  assert.equal(session.protocolConfig.openQuestions.length, 2);

  session = await advanceSession(session, {});
  assert.equal(session.messages[0].content, '自定义温暖第一问？');
  assert.equal(session.messages[0].meta.questionId, 'first');

  session = replySession(session, { text: '这是第一个回答。' });
  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '自定义的承接语。' }, finish_reason: 'stop' }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  const system = calls[0].messages.find((message) => message.role === 'system').content;
  assert.match(system, /^CUSTOM REFLECT 第二题 :: warm :: 温暖联盟 :: /);
  assert.match(session.messages.at(-1).content, /^自定义的承接语。\n\n自定义温暖第二问？/);
  assert.equal(session.messages.at(-1).meta.questionId, 'second');
});

test('human expert with a human subject: manual interview, scales, and handwritten report', async () => {
  const created = createSession({
    style: 'neutral',
    scales: ['gad7'],
    examiner: { kind: 'human', label: '  我  ' },
    subject: { kind: 'human', label: '测试来客', consent: true },
    protocolConfig: customProtocol(),
  });
  assert.equal(isHumanExaminer(created), true);
  assert.equal(created.examiner.kind, 'human');
  assert.equal(created.examiner.label, '我');
  assert.ok(!('provider' in created.examiner));
  assert.ok(!JSON.stringify(created).includes('apiKey'));

  await assert.rejects(() => advanceSession(created, {}), (error) => error.code === 'AWAITING_EXAMINER');
  assert.equal(awaitingHumanInput(created), true);
  assert.throws(() => finishExpertInterview(created), (error) => error.code === 'VALIDATION_ERROR');
  assert.throws(() => examinerMessageSession(created, { text: ' ' }), (error) => error.code === 'VALIDATION_ERROR');

  let session = examinerMessageSession(created, { text: '你最早记得的自己是什么样的？' });
  assert.equal(session.phase, 'interview');
  assert.equal(session.awaiting, 'subject');
  assert.equal(session.messages.at(-1).meta.expert, true);
  assert.throws(() => finishExpertInterview(session), (error) => error.code === 'AWAITING_HUMAN');
  session = replySession(session, { text: '大概是第一次被评价的时候。' });
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.phase, 'interview');

  session = examinerMessageSession(session, { text: '还有呢？' });
  session = replySession(session, { text: '还有被替代的担心。' });
  session = finishExpertInterview(session);
  assert.equal(session.phase, 'scales');
  assert.equal(session.awaiting, 'examiner');
  assert.equal(awaitingHumanInput(session), false);

  let guard = 0;
  while (session.status === 'active' && guard < 40) {
    guard += 1;
    if (session.phase === 'report') {
      assert.equal(awaitingHumanInput(session), true);
      await assert.rejects(() => advanceSession(session, {}), (error) => error.code === 'AWAITING_EXAMINER_REPORT');
      assert.throws(() => submitExaminerReport(session, { markdown: '   ' }), (error) => error.code === 'VALIDATION_ERROR');
      session = submitExaminerReport(session, {
        markdown: '## 一句印象（非诊断）\n\n我听见了两种有关被评价与替代的叙述。\n\n## 三个主题\n\n- **主题一**：测试。\n- **主题二**：测试。\n- **主题三**：测试。\n\n## 量表读法\n\n仅为参考，不是诊断。\n\n## 值得继续聊的\n\n- 还有呢？\n\n## 一个文学化的说法\n\n一间等光的小屋。',
      });
      break;
    }
    if (session.awaiting === 'examiner') {
      session = await advanceSession(session, {});
    } else if (session.awaiting === 'subject' && session.subject.kind === 'human') {
      session = replySession(session, { score: 2, note: '有一点像。' });
    } else {
      throw new Error(`Unexpected state ${session.phase}/${session.awaiting}`);
    }
  }

  assert.equal(session.status, 'completed');
  assert.equal(session.phase, 'done');
  assert.equal(session.report.author, 'human');
  assert.equal(session.report.examinerModel, null);
  assert.match(session.report.markdown, /我听见了两种/);
  assert.equal(session.messages.filter((message) => message.kind === 'interview-question').length, 2);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 7);
  assert.equal(awaitingHumanInput(session), false);
  const summary = summarizeSession(session);
  assert.equal(summary.examinerKind, 'human');
  assert.equal(summary.examinerModel, null);
  assert.equal(summary.protocolName, '测试自定义方案');
  const markdown = renderReportMarkdown(session);
  assert.match(markdown, /人类专家，自己主持访谈并执笔/);
  assert.match(markdown, /报告执笔 \| 人类诊断师/);
  assert.match(markdown, /测试自定义方案/);
});

test('human expert with an AI subject calls only the subject and stays in the interview', async () => {
  let session = createSession({
    style: 'warm',
    scales: ['gad7'],
    examiner: { kind: 'human', label: '专家' },
    subject: {
      kind: 'ai',
      label: '小硅',
      provider: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'subject-model' },
    },
    protocolConfig: customProtocol({
      prompts: { subjectSystem: 'CUSTOM SUBJECT {{subjectLabel}} :: {{style}}', reflectionSystem: 'unused', reportSystem: 'unused' },
    }),
  });
  session = examinerMessageSession(session, { text: '你愿意先讲讲今天吗？' });
  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return new Response(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '来自 AI 来访者的回答。' }, finish_reason: 'stop' }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].messages[0].content, 'CUSTOM SUBJECT 小硅 :: warm');
  assert.equal(session.messages.at(-1).role, 'subject');
  assert.equal(session.messages.at(-1).content, '来自 AI 来访者的回答。');
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.phase, 'interview');
  assert.equal(session.messages.filter((message) => message.role === 'examiner').length, 1);
  await assert.rejects(() => advanceSession(session, {}), (error) => error.code === 'AWAITING_EXAMINER');
});
